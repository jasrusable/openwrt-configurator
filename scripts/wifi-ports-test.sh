#!/bin/sh
# The fix of the Wi-Fi's bridge ports (src/intent/patches/wifi-ports.ts) on a
# real OpenWrt userland and kernel bridge, with no radio and a faked netifd:
# the flags for each combination of settings, and a port left in its old
# network taken out and set up again, once, no other touched.
#
# Usage: [ONC_RIG_VERSION=...] scripts/wifi-ports-test.sh

# Device-side snippets are single-quoted on purpose: they expand in the container.
# shellcheck disable=SC2016
set -eu

root=$(cd "$(dirname "$0")/.." && pwd)
. "$root/scripts/device-test.sh"

# netifd, as the port fix sees it: "main" is VLAN 20 of the bridge, "own" a
# bridge of its own, "down" has no device. What it is asked to do is noted.
cat >"$work/ubus" <<'SH'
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
chmod 755 "$work/ubus"
{
  cat "$root/scripts/wifi-bridge.sh"
  cat <<'SH'
flags() { for port in phy0-ap0 phy1-ap0; do for f in proxyarp_wifi hairpin_mode isolated; do printf %s "$(cat /sys/class/net/$port/brport/$f)"; done; printf ' '; done; }
SH
} >"$work/bridge.sh"

boot_device
# ucode-mod-rtnl comes with OpenWrt's Wi-Fi scripts, which this image lacks.
install_packages ucode-mod-rtnl ip-full ip-bridge
install_files 'require("./src/intent/patches/wifi-ports").wifiPorts.apply(intent).files'
on_device 'mkdir -p /root/fake'
docker cp "$work/ubus" "$dev:/root/fake/ubus" >/dev/null 2>&1
docker cp "$work/bridge.sh" "$dev:/root/bridge.sh" >/dev/null 2>&1
on_device '. /root/bridge.sh; make_device lan9 wired 3; make_device phy0-ap0 a 1; make_device phy1-ap0 b 2; make_bridge'

# As network.wireless status has them; the password is one a shell could trip on.
# The flags read: answers for its devices, hairpin mode, isolated.
set_flags() {
  on_device "cat > /tmp/status <<'J'
{\"radio0\":{\"interfaces\":[{\"ifname\":\"phy0-ap0\",\"config\":{\"mode\":\"ap\",\"key\":\"a\\\\n\\\"b \$(x) %s\"$1}},{\"config\":{\"mode\":\"ap\"}}]},\"radio1\":{\"interfaces\":[{\"ifname\":\"phy1-ap0\",\"config\":{\"mode\":\"ap\"}},{\"ifname\":\"lan9\",\"config\":{\"mode\":\"sta\",\"bridge_isolate\":true}}]}}
J
PATH=/root/fake:\$PATH /usr/libexec/onc/wifi-ports; . /root/bridge.sh; flags; cat /sys/class/net/lan9/brport/isolated"
}
same "proxy ARP on for one SSID" "110 000 0" "$(set_flags ',"proxy_arp":true')"
same "and off again" "000 000 0" "$(set_flags '')"
same "isolated" "001 000 0" "$(set_flags ',"isolate":true,"bridge_isolate":true')"
same "isolated, with proxy ARP" "101 000 0" "$(set_flags ',"proxy_arp":true,"isolate":true,"bridge_isolate":true')"
on_device 'echo 1 > /sys/class/net/phy0-ap0/brport/multicast_to_unicast'
same "hairpin mode kept where netifd wants it" "010 000 0" "$(set_flags '')"

asked() { on_device ": > /tmp/asked; $1 PATH=/root/fake:\$PATH /usr/libexec/onc/wifi-ports; tr '\n' ',' < /tmp/asked"; }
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
same "its VLANs not to be read: left alone" "" "$(asked 'rm -f /tmp/onc-wifi-ports.tried; printf "#!/bin/sh\nexit 1\n" > /root/fake/ucode; chmod 755 /root/fake/ucode;')"
on_device 'rm /root/fake/ucode'
in_network down
same "a network that is down: left alone" "" "$(asked 'rm -f /tmp/onc-wifi-ports.tried;')"

finish 'wifi-ports'
