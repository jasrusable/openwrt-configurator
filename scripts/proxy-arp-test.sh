#!/bin/sh
# The proxy ARP service (src/intent/wifi/proxyArp.ts) on a real OpenWrt
# userland and kernel, with no radio: an access point's Wi-Fi interface is a
# bridge port named like one, with the switches hostapd's proxy_arp sets, and
# a device leaving the Wi-Fi is a faked nl80211 event.
#   - a device's address is learnt from the first question it asks, and the
#     access point then answers for it: the device no longer hears it;
#   - only for its own Wi-Fi's devices, on their network's VLAN;
#   - corrected when another device takes the address over;
#   - never for the router's address, whoever claims it, nor another network's,
#     and only a few a device;
#   - forgotten when it leaves;
#   - back after a crash and a network restart.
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
  const { writeFileSync } = require("fs");
  const intent = intentSchema.parse(require("./sampleConfigs/intent.json"));
  const { files } = proxyArp({ ...intent, wifi: { ...intent.wifi, networks: intent.wifi.networks.map((ssid) => ({ ...ssid, proxy_arp: true })) } });
  // This bridge and its VLAN, for the sample networks'"'"' devices.
  for (const f of files) writeFileSync(process.argv[1] + "/" + f.path.split("/").pop(), f.content.replace(/^(\tprocd_set_param command \S+) .*/m, "$1 br-test.20=10.20.0.3"));
' "$work/t")
# ucode-mod-rtnl comes with OpenWrt's Wi-Fi scripts, which this image lacks.
docker run --rm ${platform:+--platform "$platform"} -v "$work/apk:/out" "$image" \
  sh -c 'mkdir -p /var/lock; apk update >/dev/null 2>&1; apk fetch -R ucode-mod-socket ucode-mod-rtnl ip-full ip-bridge tcpdump-mini iputils-arping -o /out >/dev/null 2>&1' >/dev/null 2>&1
ls "$work/apk"/ucode-mod-socket-*.apk >/dev/null

# The one event the service asks nl80211 for: a file's MAC has left.
cat >"$work/t/nl80211.uc" <<'UC'
import { readfile, unlink } from "fs";
import * as uloop from "uloop";
const c = { NL80211_CMD_DEL_STATION: 20 };
export { c as "const" };
export function listener(heard, commands) {
	return uloop.interval(200, () => {
		const mac = trim(readfile("/tmp/left") ?? "");
		if (mac == "" || commands[0] != 20) return;
		unlink("/tmp/left");
		heard({ cmd: 20, msg: { mac } });
	});
};
UC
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
on_device 'nx a ip addr del 10.20.0.1/24 dev eth0; nx b ip addr add 10.20.0.1/32 dev eth0; sleep 1; nx b arping -b -c 1 -w 1 -s 10.20.0.1 -I eth0 10.20.0.3 >/dev/null; sleep 1; true'
same "another device took the address: its own is given" "$b heard:0" "$(on_device 'ask wired a 10.20.0.1')"
# As hostapd leaves it: the kernel takes a claim it did not ask for.
on_device 'echo 1 > /proc/sys/net/ipv4/conf/br-test.20/arp_accept
  nx b ip addr add 10.20.0.3/32 dev eth0; nx b arping -U -c 2 -I eth0 10.20.0.3 >/dev/null; nx b ip addr del 10.20.0.3/32 dev eth0; sleep 1; nx a ip addr add 10.20.0.9/24 dev eth0'
same "the router's address claimed over Wi-Fi: not passed on" "$wired heard:some" "$(on_device 'ask a wired 10.20.0.3')"
claim='nx b ip addr add $n/32 dev eth0; nx b arping -b -c 1 -w 1 -s $n -I eth0 10.20.0.3 >/dev/null; nx b ip addr del $n/32 dev eth0'
on_device "n=10.99.0.5; $claim"
same "another network's address: not learnt" "" "$(on_device 'table | tr " " "\n" | grep "^10.99" || true')"
on_device "for i in 40 41 42 43 44 45 46 47 48 49; do n=10.20.0.\$i; $claim; done; sleep 1"
same "a device claiming many: a few learnt" 8 "$(on_device "table | tr ' ' '\\n' | grep -c $b")"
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

if [ "$failures" != 0 ]; then
  echo "$failures failed"
  on_device 'logread | grep -iE "ucode|proxy-arp" | tail -5' || true
  exit 1
fi
echo "all passed"
