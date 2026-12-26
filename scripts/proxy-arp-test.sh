#!/bin/sh
# The proxy ARP service (src/intent/wifi/proxyArp.ts) on a real OpenWrt
# userland and kernel, with no radio: an access point's Wi-Fi interface is a
# bridge port named like one, with the switches hostapd's proxy_arp sets, and
# a device leaving the Wi-Fi is a faked nl80211 event.
#   - a device's address is learnt from the first question it asks, and the
#     access point then answers for it: the device no longer hears it;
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
# And the fix of the Wi-Fi's bridge ports (src/intent/patches/wifi-ports.ts),
# with a faked netifd: the flags for each combination of settings, and a port
# left in its old network taken out and set up again, once, no other touched.
#
# Needs docker (privileged containers) and `npm ci` done.
# Usage: [ONC_RIG_VERSION=...] scripts/proxy-arp-test.sh

# Device-side snippets are single-quoted on purpose: they expand in the container.
# shellcheck disable=SC2016
set -eu

root=$(cd "$(dirname "$0")/.." && pwd)
. "$root/scripts/openwrt-image.sh"
echo "OpenWrt $version ($image)"
dev=onc-proxy-arp-$$
work=$(mktemp -d)
failures=0
pass() { printf '  ok    %s\n' "$*"; }
fail() { printf '  FAIL  %s\n' "$*"; failures=$((failures + 1)); }
same() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1: expected [$2], got [$3]"; fi; }
cleanup() { docker rm -f "$dev" >/dev/null 2>&1 || true; rm -rf "$work"; }
trap cleanup EXIT INT TERM
on_device() { docker exec "$dev" sh -c ". /root/t/lib.sh; $1"; }

mkdir -p "$work/t" "$work/apk"
(cd "$root" && npx ts-node --transpile-only -e '
  const { proxyArp } = require("./src/intent/wifi/proxyArp");
  const { intentSchema } = require("./src/intent/schema");
  const { wifiPortsScript } = require("./src/intent/patches/wifi-ports");
  const { writeFileSync } = require("fs");
  writeFileSync(process.argv[1] + "/wifi-ports", wifiPortsScript);
  const intent = intentSchema.parse(require("./sampleConfigs/intent.json"));
  const { files } = proxyArp({ ...intent, wifi: { ...intent.wifi, networks: intent.wifi.networks.map((ssid) => ({ ...ssid, proxy_arp: true })) } });
  // This bridge and its VLAN, for the sample networks'"'"' devices.
  for (const f of files) writeFileSync(process.argv[1] + "/" + f.path.split("/").pop(), f.content.replace(/^(\tprocd_set_param command \S+) .*/m, "$1 br-test.20=10.20.0.3"));
' "$work/t")
# ucode-mod-rtnl comes with OpenWrt's Wi-Fi scripts, which this image lacks.
docker run --rm ${platform:+--platform "$platform"} -v "$work/apk:/out" "$image" \
  sh -c 'mkdir -p /var/lock; apk update >/dev/null 2>&1; apk fetch -R ucode-mod-socket ucode-mod-rtnl ip-full ip-bridge tcpdump-mini iputils-arping -o /out >/dev/null 2>&1' >/dev/null 2>&1
ls "$work/apk"/ucode-mod-socket-*.apk >/dev/null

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
# netifd, as the port fix sees it: "main" is VLAN 20 of the bridge, "own" a
# bridge of its own, "down" has no device. What it is asked to do is noted.
cat >"$work/t/fake-ubus" <<'SH'
#!/bin/sh
case "$*" in
	"call network.wireless status") cat /tmp/status;;
	"call network.interface.main status") echo '{"device":"br-test.20"}';;
	"call network.interface.own status") echo '{"device":"br-own"}';;
	"call network.interface."*" status") echo '{}';;
	"list network.interface.*") printf 'network.interface.main\nnetwork.interface.own\n';;
	*" remove_device "*) echo "$2 $(printf %s "$4" | jsonfilter -e '@.name')" >> /tmp/asked;;
	"call network.wireless reconf {}") echo reconf >> /tmp/asked;;
esac
SH
cat >"$work/t/lib.sh" <<'SH'
nx() { ip netns exec "$@"; }
table() { ip -4 neigh show dev br-test.20 | sed -n 's/^\([0-9.]*\) lladdr \([0-9a-f:]*\) .*/\1=\2/p' | sort | tr '\n' ' ' | sed 's/ $//'; }
service_pid() { ubus call service list '{"name":"onc-proxy-arp"}' | jsonfilter -e '@.*.instances.*.pid'; }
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
flags() { for port in phy0-ap0 phy1-ap0; do for f in proxyarp_wifi hairpin_mode isolated; do printf %s "$(cat /sys/class/net/$port/brport/$f)"; done; printf ' '; done; }
make_bridge() {
	ip link add br-test type bridge vlan_filtering 1 vlan_default_pvid 0
	ip link add link br-test name br-test.20 type vlan id 20
	for port in phy0-ap0 phy1-ap0 lan9; do
		ip link set "$port" master br-test up
		# Untagged on VLAN 20, as an SSID's port is.
		bridge vlan add dev "$port" vid 20 pvid untagged
	done
	for port in phy0-ap0 phy1-ap0; do echo 1 > /sys/class/net/$port/brport/proxyarp_wifi; done
	bridge vlan add dev br-test vid 20 self
	ip link set br-test up; ip link set br-test.20 up
}
SH

docker run -d ${platform:+--platform "$platform"} --name "$dev" --privileged "$image" /sbin/init >/dev/null 2>&1
docker exec "$dev" sh -c 'n=0; until ubus list >/dev/null 2>&1 || [ $n -ge 60 ]; do sleep 1; n=$((n+1)); done; ubus list >/dev/null'
quiet_kmsg "$dev"
docker cp "$work/t" "$dev:/root/t" >/dev/null 2>&1
docker cp "$work/apk" "$dev:/root/apk" >/dev/null 2>&1
on_device 'apk add --allow-untrusted --repositories-file /dev/null /root/apk/*.apk >/dev/null 2>&1
  mkdir -p /usr/libexec/onc /usr/share/ucode; cp /root/t/proxy-arp /usr/libexec/onc/; cp /root/t/onc-proxy-arp /etc/init.d/; chmod 755 /usr/libexec/onc/proxy-arp /etc/init.d/onc-proxy-arp
  cp /root/t/nl80211.uc /usr/share/ucode/
  n=1; for x in "a phy0-ap0" "b phy1-ap0" "wired lan9"; do set -- $x
    ip netns add $1; ip link add $2 type veth peer name eth0 netns $1 address 02:00:00:00:00:0$n
    nx $1 ip link set eth0 up; nx $1 ip addr add 10.20.0.$n/24 dev eth0; n=$((n+1))
  done; make_bridge'
a=02:00:00:00:00:01 b=02:00:00:00:00:02 wired=02:00:00:00:00:03

echo "without the service"
same "a device answers for itself, so it is asked" "$a heard:some" "$(on_device 'ask wired a 10.20.0.1')"

echo "with it"
on_device 'ip neigh flush dev br-test.20; /etc/init.d/onc-proxy-arp start; sleep 2'
on_device 'nx a ip neigh flush all; nx a ping -c 1 -W 1 10.20.0.3 >/dev/null; nx b arping -c 1 -w 1 -I eth0 10.20.0.3 >/dev/null; nx wired arping -b -c 1 -w 1 -I eth0 10.20.0.99 >/dev/null; sleep 1; true'
same "learnt from their first question, the wired one not" "10.20.0.1=$a 10.20.0.2=$b" "$(on_device table)"
same "answered from the cable, the device not asked" "$a heard:0" "$(on_device 'ask wired a 10.20.0.1')"
same "answered from the other band, the device not asked" "$b heard:0" "$(on_device 'ask a b 10.20.0.2')"
same "a wired device is still asked" "$wired heard:some" "$(on_device 'ask a wired 10.20.0.3')"
same "an address nobody has still goes out" "nobody heard:some" "$(on_device 'ask wired a 10.20.0.77')"
on_device "echo '$a phy1-ap0' > /tmp/left; sleep 1"
same "gone from one band, as it is on the other: still known" "$a heard:0" "$(on_device 'ask wired a 10.20.0.1')"
on_device 'say b 10.20.0.1'
same "another device claims its address: answered with neither" "" "$(on_device 'at 10.20.0.1')"
on_device 'say a 10.20.0.1'
same "nor once its own speaks again: the question goes out" "$a heard:some" "$(on_device 'ask wired a 10.20.0.1')"
on_device "echo $b > /tmp/left; sleep 1; say a 10.20.0.1"
same "the other left: its own is given again" "$a heard:0" "$(on_device 'ask wired a 10.20.0.1')"
on_device "echo $a > /tmp/left; sleep 1; say b 10.20.0.1"
same "it left: the new holder's is given" "$b heard:0" "$(on_device 'nx a ip addr del 10.20.0.1/24 dev eth0; nx b ip addr add 10.20.0.1/32 dev eth0; ask wired a 10.20.0.1')"
on_device 'nx b ip addr del 10.20.0.1/32 dev eth0'
# As hostapd leaves it: the kernel takes a claim it did not ask for.
on_device 'echo 1 > /proc/sys/net/ipv4/conf/br-test.20/arp_accept
  nx b ip addr add 10.20.0.3/32 dev eth0; nx b arping -U -c 2 -I eth0 10.20.0.3 >/dev/null; nx b ip addr del 10.20.0.3/32 dev eth0; sleep 1; nx a ip addr add 10.20.0.9/24 dev eth0'
same "the router's address claimed over Wi-Fi: not passed on" "$wired heard:some" "$(on_device 'ask a wired 10.20.0.3')"
on_device 'say wired 10.20.0.60; say b 10.20.0.60'
same "a wired device's address claimed over Wi-Fi: not passed on" "" "$(on_device 'at 10.20.0.60 | grep -v 02:00:00:00:00:03')"
on_device "say b 10.20.0.61 $a; say b 10.20.0.62 02:00:00:00:00:77"
same "a claim naming another device: not passed on" " " "$(on_device 'echo "$(at 10.20.0.61) $(at 10.20.0.62)"')"
on_device "ip neigh replace 10.20.0.3 lladdr 02:00:00:00:00:78 nud stale dev br-test.20; echo 02:00:00:00:00:78 > /tmp/joined; sleep 1"
same "the router's address left by a device yet to join: dropped as it joins" "" "$(on_device 'at 10.20.0.3 | grep 78')"
claim='nx b ip addr add $n/32 dev eth0; nx b arping -b -c 1 -w 1 -s $n -I eth0 10.20.0.3 >/dev/null; nx b ip addr del $n/32 dev eth0'
on_device "n=10.99.0.5; $claim"
same "another network's address: not learnt" "" "$(on_device 'table | tr " " "\n" | grep "^10.99" || true')"
on_device "for i in 40 41 42 43; do say b 10.20.0.\$i; done"
same "a device naming many: the last only, the kernel's own dropped" "10.20.0.43=$b" "$(on_device "table | tr ' ' '\\n' | grep $b")"
same "its old address is free for the next, asking first as DHCP clients do" free "$(on_device 'nx wired arping -D -c 2 -w 2 -I eth0 10.20.0.42 >/dev/null && echo free || echo taken')"
# As fast as it can, from one device; meanwhile another leaves.
on_device 'say a 10.20.0.9; cat > /tmp/flood.uc <<"UC"
import * as socket from "socket";
const s = socket.create(socket.AF_PACKET, socket.SOCK_RAW), me = "\x02\x00\x00\x00\x00\x02";
s.bind({ family: socket.AF_PACKET, protocol: 0x0806, interface: "eth0", address: "00:00:00:00:00:00" });
const end = time() + 8;
for (let n = 0; time() < end; n++) {
	const ip = "\x0a\x14\x00" + chr(100 + n % 100);
	s.send("\xff\xff\xff\xff\xff\xff" + me + "\x08\x06\x00\x01\x08\x00\x06\x04\x00\x01" + me + ip + "\x00\x00\x00\x00\x00\x00" + ip);
}
UC'
same "in a flood of ARP, another leaving is noticed" noticed "$(on_device "nx b ucode /tmp/flood.uc & sleep 2; echo $a > /tmp/left; sleep 3; [ -e /tmp/left ] && echo missed || echo noticed; wait")"
on_device "echo $b > /tmp/left; sleep 1; nx a ip addr del 10.20.0.9/24 dev eth0; ip neigh flush dev br-test.20 lladdr $a 2>/dev/null; for n in \$(table); do case \$n in *$a) ip neigh del \${n%%=*} dev br-test.20 ;; esac; done"
same "forgotten once it left" "" "$(on_device table)"

echo "kept running"
before=$(on_device service_pid)
on_device 'kill -9 $(service_pid); sleep 7; nx b arping -b -c 1 -w 1 -I eth0 10.20.0.3 >/dev/null; sleep 1; true'
after=$(on_device service_pid)
if [ -n "$after" ] && [ "$after" != "$before" ]; then pass "back after a crash"; else fail "back after a crash: pid [$before], then [$after]"; fi
same "and learning" "10.20.0.2=$b" "$(on_device table)"
on_device 'ip link del br-test; sleep 1; make_bridge; sleep 7; nx b arping -b -c 1 -w 1 -I eth0 10.20.0.3 >/dev/null; sleep 1; true'
same "and after its network was made anew" "10.20.0.2=$b" "$(on_device table)"

on_device '/etc/init.d/onc-proxy-arp start; sleep 1'
same "an apply that changes nothing here: kept as it was" "10.20.0.2=$b" "$(on_device table)"
before=$(on_device service_pid)
on_device 'echo "// changed" >> /usr/libexec/onc/proxy-arp; /etc/init.d/onc-proxy-arp start; sleep 2'
if [ "$(on_device service_pid)" != "$before" ]; then pass "a changed script: started again"; else fail "a changed script: still the old one"; fi

same "told to stop while still starting: stops" "stopped" "$(on_device 'touch /tmp/stop-early
  ucode /usr/libexec/onc/proxy-arp br-test.20=10.20.0.3 & p=$!
  sleep 2; rm /tmp/stop-early; if kill -9 $p 2>/dev/null; then echo "still there"; else echo stopped; fi')"

echo "the Wi-Fi's bridge ports"
# As network.wireless status has them; the password is one a shell could trip on.
# The flags read: answers for its devices, hairpin mode, isolated.
on_device 'cp /root/t/wifi-ports /tmp/; chmod 755 /tmp/wifi-ports; mkdir -p /tmp/fake; cp /root/t/fake-ubus /tmp/fake/ubus; chmod 755 /tmp/fake/ubus'
set_flags() {
  on_device "cat > /tmp/status <<'J'
{\"radio0\":{\"interfaces\":[{\"ifname\":\"phy0-ap0\",\"config\":{\"mode\":\"ap\",\"key\":\"a\\\\n\\\"b \$(x) %s\"$1}},{\"config\":{\"mode\":\"ap\"}}]},\"radio1\":{\"interfaces\":[{\"ifname\":\"phy1-ap0\",\"config\":{\"mode\":\"ap\"}},{\"ifname\":\"lan9\",\"config\":{\"mode\":\"sta\",\"bridge_isolate\":true}}]}}
J
PATH=/tmp/fake:\$PATH /tmp/wifi-ports; flags; cat /sys/class/net/lan9/brport/isolated"
}
same "proxy ARP on for one SSID" "110 000 0" "$(set_flags ',"proxy_arp":true')"
same "and off again" "000 000 0" "$(set_flags '')"
same "isolated" "001 000 0" "$(set_flags ',"isolate":true,"bridge_isolate":true')"
same "isolated, with proxy ARP" "101 000 0" "$(set_flags ',"proxy_arp":true,"isolate":true,"bridge_isolate":true')"
on_device 'echo 1 > /sys/class/net/phy0-ap0/brport/multicast_to_unicast'
same "hairpin mode kept where netifd wants it" "010 000 0" "$(set_flags '')"

asked() { on_device ": > /tmp/asked; $1 PATH=/tmp/fake:\$PATH /tmp/wifi-ports; tr '\n' ',' < /tmp/asked"; }
in_network() { on_device "echo '{\"radio0\":{\"interfaces\":[{\"ifname\":\"phy0-ap0\",\"config\":{\"mode\":\"ap\",\"network\":[\"$1\"]}},{\"ifname\":\"phy1-ap0\",\"config\":{\"mode\":\"ap\",\"network\":[\"main\"]}}]}}' > /tmp/status"; }
moved="network.interface.main phy0-ap0,network.interface.own phy0-ap0,reconf,"
in_network main
same "a port in its own network only: left alone" "" "$(asked '')"
same "one still in its old VLAN: taken out, and set up again" "$moved" "$(asked 'bridge vlan add dev phy0-ap0 vid 30 untagged;')"
same "still there after that: not again and again" "" "$(asked '')"
same "put right" "" "$(asked 'bridge vlan del dev phy0-ap0 vid 30;')"
same "and the next time: taken out again" "$moved" "$(asked 'bridge vlan add dev phy0-ap0 vid 30 untagged;')"
on_device 'ip link add br-own type bridge'
in_network own
same "moved again while still wrong: tried for that network too" "$moved" "$(asked '')"
in_network main
same "in the old VLAN alone: taken out" "$moved" "$(asked 'bridge vlan del dev phy0-ap0 vid 30; bridge vlan del dev phy0-ap0 vid 20; bridge vlan add dev phy0-ap0 vid 30 pvid untagged;')"
same "its VLANs not to be read: left alone" "" "$(asked 'rm -f /tmp/onc-wifi-ports.tried; printf "#!/bin/sh\nexit 1\n" > /tmp/fake/ucode; chmod 755 /tmp/fake/ucode;')"
on_device 'rm /tmp/fake/ucode'
in_network down
same "a network that is down: left alone" "" "$(asked 'rm -f /tmp/onc-wifi-ports.tried;')"

if [ "$failures" != 0 ]; then
  echo "$failures failed"
  on_device 'logread | grep -iE "ucode|proxy-arp" | tail -5' || true
  exit 1
fi
echo "all passed"
