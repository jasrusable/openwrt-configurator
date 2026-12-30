#!/bin/sh
# The proxy ARP service (src/intent/wifi/proxyArp.ts) on a real OpenWrt
# userland and kernel, with no radio: an access point's Wi-Fi interface is a
# bridge port named like one, with the switches hostapd's proxy_arp sets, and
# a device leaving the Wi-Fi is a faked nl80211 event.
#   - a device's address is learnt from the first question it asks, and the
#     access point then answers for it: the device no longer hears it;
#   - whatever the bridge has of it on another network;
#   - only for its own Wi-Fi's devices, on their network's VLAN;
#   - an address two devices claim, wired or not: with neither, until one
#     leaves; nor with a claim naming a device other than its sender;
#   - never for the router's address, whoever claims it, nor another network's;
#   - only the last address a device named, so its old one is free for the next;
#   - forgotten when it leaves, not when it only changes band;
#   - a flood of ARP holds nothing else up;
#   - stopped when told to, also while still starting;
#   - back after a crash and a network restart, and kept over an apply that
#     changes nothing here.
#
# Usage: [ONC_RIG_VERSION=...] scripts/proxy-arp-test.sh

# Device-side snippets are single-quoted on purpose: they expand in the container.
# shellcheck disable=SC2016
set -eu

root=$(cd "$(dirname "$0")/.." && pwd)
. "$root/scripts/device-test.sh"
in_lib() { on_device ". /root/t/lib.sh; $1"; }

mkdir -p "$work/t"
# The two events the service asks nl80211 for: a file's MAC has joined or left
# (the interface after it, or the one its MAC is on).
cat >"$work/t/nl80211.uc" <<'UC'
import { access, readfile, unlink } from "fs";
import * as uloop from "uloop";
const c = { NL80211_CMD_NEW_STATION: 19, NL80211_CMD_DEL_STATION: 20 };
export { c as "const" };
export function listener(heard, commands) {
	// Asked to stop while it is still starting.
	if (access("/tmp/stop-early")) system("kill -TERM $PPID");
	return uloop.interval(200, () => {
		for (let cmd, path in { "19": "/tmp/joined", "20": "/tmp/left" }) {
			const said = split(trim(readfile(path) ?? ""), " "), mac = said[0], dev = said[1];
			if (!length(mac) || index(commands, +cmd) < 0) continue;
			unlink(path);
			heard({ cmd: +cmd, msg: { mac, dev: dev ?? (substr(mac, -1) == "1" ? "phy0-ap0" : "phy1-ap0") } });
		}
	});
};
UC
cp "$root/scripts/wifi-bridge.sh" "$work/t/"
cat >"$work/t/lib.sh" <<'SH'
. /root/t/wifi-bridge.sh
table() { ip -4 neigh show dev br-test.20 | sed -n 's/^\([0-9.]*\) lladdr \([0-9a-f:]*\) .*/\1=\2/p' | sort | tr '\n' ' ' | sed 's/ $//'; }
# Asks for an address as device $1; how many of the questions device $2 heard, and who answered.
ask() {
	nx "$2" tcpdump -p -lni eth0 arp and ether broadcast >/tmp/heard 2>/dev/null &
	sleep 1
	who=$(nx "$1" arping -b -c 2 -w 2 -I eth0 "$3" 2>/dev/null | sed -n 's/.*reply from.*\[\(.*\)\].*/\1/p' | tr 'A-F' 'a-f' | sort -u | tr '\n' ' ' | sed 's/ $//')
	killall tcpdump; sleep 1
	heard=$(grep -c "who-has $3" /tmp/heard)
	[ "$heard" = 0 ] || heard=some
	echo "${who:-nobody} heard:$heard"
}
# Device $1 says $2 is at $3 (itself, unless named), in a frame from itself.
cat > /tmp/say.uc <<'UC'
import * as socket from "socket";
const mac = (m) => join("", map(split(m, ":"), (b) => chr(hex(b)))), ip = join("", map(split(ARGV[1], "."), (b) => chr(+b)));
const s = socket.create(socket.AF_PACKET, socket.SOCK_RAW), all = mac("ff:ff:ff:ff:ff:ff");
s.bind({ family: socket.AF_PACKET, protocol: 0x0806, interface: "eth0", address: "00:00:00:00:00:00" });
s.send(all + mac(ARGV[0]) + mac("08:06") + mac("00:01:08:00:06:04:00:01") + mac(ARGV[2]) + ip + mac("00:00:00:00:00:00") + ip);
UC
say() { m=$(nx "$1" cat /sys/class/net/eth0/address); nx "$1" ucode /tmp/say.uc "$m" "$2" "${3:-$m}"; sleep 1; }
at() { ip -4 neigh show dev br-test.20 | sed -n "s/^$1 lladdr \([0-9a-f:]*\) .*/\1/p"; }
# The service's own entry, which the kernel keeps; not one of the kernel's.
learnt() { ip -4 neigh show dev br-test.20 | sed -n "s/^$1 lladdr \([0-9a-f:]*\) .*extern_learn.*/\1/p"; }
# As hostapd's proxy_arp sets the ports; and the cable carries another network.
make_network() {
	make_bridge
	for port in phy0-ap0 phy1-ap0; do echo 1 > /sys/class/net/$port/brport/proxyarp_wifi; done
	for port in lan9 phy0-ap0; do bridge vlan add dev $port vid 10; done
}
SH

boot_device
# ucode-mod-rtnl comes with OpenWrt's Wi-Fi scripts, which this image lacks.
install_packages ucode-mod-socket ucode-mod-rtnl ip-full ip-bridge tcpdump-mini iputils-arping
install_files 'require("./src/intent/wifi/proxyArp").proxyArp({ ...intent, wifi: { ...intent.wifi, networks: intent.wifi.networks.map((ssid) => ({ ...ssid, proxy_arp: true })) } }).files'
docker cp "$work/t" "$dev:/root/t" >/dev/null 2>&1
# This bridge and its VLAN, for the sample networks' devices. The cable's port
# first: the kernel lists what each port knows in that order.
in_lib 'sed -i "s/^\(\tprocd_set_param command [^ ]*\) .*/\1 br-test.20=10.20.0.3/" /etc/init.d/onc-proxy-arp
  mkdir -p /usr/share/ucode; cp /root/t/nl80211.uc /usr/share/ucode/
  make_device lan9 wired 3; make_device phy0-ap0 a 1; make_device phy1-ap0 b 2; make_network
  nx a ip addr add 10.20.0.1/24 dev eth0; nx b ip addr add 10.20.0.2/24 dev eth0; nx wired ip addr add 10.20.0.3/24 dev eth0'
a=02:00:00:00:00:01 b=02:00:00:00:00:02 wired=02:00:00:00:00:03

echo "without the service"
same "a device answers for itself, so it is asked" "$a heard:some" "$(in_lib 'ask wired a 10.20.0.1')"

echo "with it"
in_lib 'ip neigh flush dev br-test.20; /etc/init.d/onc-proxy-arp start; sleep 2'
in_lib 'nx a ip neigh flush all; nx a ping -c 1 -W 1 10.20.0.3 >/dev/null; nx b arping -c 1 -w 1 -I eth0 10.20.0.3 >/dev/null; nx wired arping -b -c 1 -w 1 -I eth0 10.20.0.99 >/dev/null; sleep 1; true'
same "learnt from their first question, the wired one not" "10.20.0.1=$a 10.20.0.2=$b" "$(in_lib table)"
same "answered from the cable, the device not asked" "$a heard:0" "$(in_lib 'ask wired a 10.20.0.1')"
same "answered from the other band, the device not asked" "$b heard:0" "$(in_lib 'ask a b 10.20.0.2')"
same "a wired device is still asked" "$wired heard:some" "$(in_lib 'ask a wired 10.20.0.3')"
same "an address nobody has still goes out" "nobody heard:some" "$(in_lib 'ask wired a 10.20.0.77')"
in_lib "echo '$a phy1-ap0' > /tmp/left; sleep 1"
same "gone from one band, as it is on the other: still known" "$a heard:0" "$(in_lib 'ask wired a 10.20.0.1')"
in_lib 'say b 10.20.0.1'
same "another device claims its address: answered with neither" "" "$(in_lib 'at 10.20.0.1')"
in_lib 'say a 10.20.0.1'
same "nor once its own speaks again: the question goes out" "$a heard:some" "$(in_lib 'ask wired a 10.20.0.1')"
in_lib "echo $b > /tmp/left; sleep 1; say a 10.20.0.1"
same "the other left: its own is given again" "$a heard:0" "$(in_lib 'ask wired a 10.20.0.1')"
in_lib "echo $a > /tmp/left; sleep 1; say b 10.20.0.1"
same "it left: the new holder's is given" "$b heard:0" "$(in_lib 'nx a ip addr del 10.20.0.1/24 dev eth0; nx b ip addr add 10.20.0.1/32 dev eth0; ask wired a 10.20.0.1')"
in_lib 'nx b ip addr del 10.20.0.1/32 dev eth0'
# As hostapd leaves it: the kernel takes a claim it did not ask for.
in_lib 'echo 1 > /proc/sys/net/ipv4/conf/br-test.20/arp_accept
  nx b ip addr add 10.20.0.3/32 dev eth0; nx b arping -U -c 2 -I eth0 10.20.0.3 >/dev/null; nx b ip addr del 10.20.0.3/32 dev eth0; sleep 1; nx a ip addr add 10.20.0.9/24 dev eth0'
same "the router's address claimed over Wi-Fi: not passed on" "$wired heard:some" "$(in_lib 'ask a wired 10.20.0.3')"
# Its bridge port not yet the new one: taken as having left.
in_lib "echo '$b phy1-ap0' > /tmp/left; sleep 1; ip neigh del 10.20.0.3 dev br-test.20 2>/dev/null; say b 10.20.0.3"
same "nor claimed just as a device changes band" "" "$(in_lib "at 10.20.0.3 | grep $b")"
in_lib 'say wired 10.20.0.60; say b 10.20.0.60'
same "a wired device's address claimed over Wi-Fi: not passed on" "" "$(in_lib 'at 10.20.0.60 | grep -v 02:00:00:00:00:03')"
in_lib "say b 10.20.0.61 $a; say b 10.20.0.62 02:00:00:00:00:77"
same "a claim naming another device: not passed on" " " "$(in_lib 'echo "$(at 10.20.0.61) $(at 10.20.0.62)"')"
in_lib "ip neigh replace 10.20.0.3 lladdr 02:00:00:00:00:78 nud stale dev br-test.20; echo 02:00:00:00:00:78 > /tmp/joined; sleep 1"
same "the router's address left by a device yet to join: dropped as it joins" "" "$(in_lib 'at 10.20.0.3 | grep 78')"
claim='nx b ip addr add $n/32 dev eth0; nx b arping -b -c 1 -w 1 -s $n -I eth0 10.20.0.3 >/dev/null; nx b ip addr del $n/32 dev eth0'
in_lib "n=10.99.0.5; $claim"
same "another network's address: not learnt" "" "$(in_lib 'table | tr " " "\n" | grep "^10.99" || true')"
in_lib "for i in 40 41 42 43; do say b 10.20.0.\$i; done"
same "a device naming many: the last only, the kernel's own dropped" "10.20.0.43=$b" "$(in_lib "table | tr ' ' '\\n' | grep $b")"
same "its old address is free for the next, asking first as DHCP clients do" free "$(in_lib 'nx wired arping -D -c 2 -w 2 -I eth0 10.20.0.42 >/dev/null && echo free || echo taken')"
# As fast as it can, from one device; meanwhile another leaves.
in_lib 'say a 10.20.0.9; cat > /tmp/flood.uc <<"UC"
import * as socket from "socket";
const s = socket.create(socket.AF_PACKET, socket.SOCK_RAW), me = "\x02\x00\x00\x00\x00\x02";
s.bind({ family: socket.AF_PACKET, protocol: 0x0806, interface: "eth0", address: "00:00:00:00:00:00" });
const end = time() + 8;
for (let n = 0; time() < end; n++) {
	const ip = "\x0a\x14\x00" + chr(100 + n % 100);
	s.send("\xff\xff\xff\xff\xff\xff" + me + "\x08\x06\x00\x01\x08\x00\x06\x04\x00\x01" + me + ip + "\x00\x00\x00\x00\x00\x00" + ip);
}
UC'
same "in a flood of ARP, another leaving is noticed" noticed "$(in_lib "nx b ucode /tmp/flood.uc & sleep 2; echo $a > /tmp/left; sleep 3; [ -e /tmp/left ] && echo missed || echo noticed; wait; echo $b > /tmp/left; sleep 1")"
# It left as its flood ended, much of it still to be read.
in_lib "nx a ip addr del 10.20.0.9/24 dev eth0; ip neigh flush dev br-test.20 lladdr $a 2>/dev/null; for n in \$(table); do case \$n in *$a) ip neigh del \${n%%=*} dev br-test.20 ;; esac; done"
same "forgotten once it left" "" "$(in_lib table)"

# The bridge knows it on another network too: from the cable, as one that came
# from another access point's guests, or by the other band.
in_lib "bridge fdb add $a dev lan9 vlan 10 master dynamic; echo '$a phy0-ap0' > /tmp/joined; sleep 1; say a 10.20.0.1"
same "last on another network by cable: learnt here" "$a" "$(in_lib 'learnt 10.20.0.1')"
in_lib "bridge fdb add $b dev phy0-ap0 vlan 10 master dynamic; say b 10.20.0.2; echo $b > /tmp/left; sleep 1"
same "last on another network by the other band: forgotten once it left" "" "$(in_lib 'at 10.20.0.2')"
in_lib "bridge fdb del $a dev lan9 vlan 10 master; bridge fdb del $b dev phy0-ap0 vlan 10 master; echo $a > /tmp/left; sleep 1"

echo "kept running"
before=$(service_pid onc-proxy-arp)
in_lib "kill -9 $before"; in_lib 'sleep 7; nx b arping -b -c 1 -w 1 -I eth0 10.20.0.3 >/dev/null; sleep 1; true'
after=$(service_pid onc-proxy-arp)
if [ -n "$after" ] && [ "$after" != "$before" ]; then pass "back after a crash"; else fail "back after a crash: pid [$before], then [$after]"; fi
same "and learning" "10.20.0.2=$b" "$(in_lib table)"
in_lib 'ip link del br-test; sleep 1; make_network; sleep 7; nx b arping -b -c 1 -w 1 -I eth0 10.20.0.3 >/dev/null; sleep 1; true'
same "and after its network was made anew" "10.20.0.2=$b" "$(in_lib table)"

in_lib '/etc/init.d/onc-proxy-arp start; sleep 1'
same "an apply that changes nothing here: kept as it was" "10.20.0.2=$b" "$(in_lib table)"
before=$(service_pid onc-proxy-arp)
in_lib 'echo "// changed" >> /usr/libexec/onc/proxy-arp; /etc/init.d/onc-proxy-arp start; sleep 2'
if [ "$(service_pid onc-proxy-arp)" != "$before" ]; then pass "a changed script: started again"; else fail "a changed script: still the old one"; fi

same "told to stop while still starting: stops" "stopped" "$(in_lib 'touch /tmp/stop-early
  ucode /usr/libexec/onc/proxy-arp br-test.20=10.20.0.3 & p=$!
  sleep 2; rm /tmp/stop-early; if kill -9 $p 2>/dev/null; then echo "still there"; else echo stopped; fi')"

finish 'ucode|proxy-arp'
