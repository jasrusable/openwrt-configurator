#!/bin/sh
# What access points tell each other stays off the SSIDs
# (src/intent/patches/usteer-off-ssids.ts): two OpenWrt containers with the real
# usteer, on one network. Each must hear the other, and none of it go out on the
# ports named as SSIDs are, while the mesh's port has it all.
#
# Usage: [ONC_RIG_VERSION=...] scripts/usteer-test.sh

# Device-side snippets are single-quoted on purpose: they expand in the container.
# shellcheck disable=SC2016
set -eu

root=$(cd "$(dirname "$0")/.." && pwd)
. "$root/scripts/device-test.sh"

boot_device & on_peer boot_device & wait
fetch_packages usteer tcpdump-mini ip-full
add_packages & on_peer add_packages & wait
install_files 'require("./src/intent/patches/usteer-off-ssids").usteerOffSsids.apply(intent).files'

# In the main network's bridge: an SSID, one of a chip with several radios, the mesh.
on_device 'for port in phy0-ap0 phy1.0-ap0 bat0; do
  ip link add "$port" type veth peer name "at-$port"
  ip link set "$port" master br-lan up; ip link set "at-$port" up
done'

# The patch's half of the settings. Each says its name, and enough else that
# an update is several packets, as it is with devices connected.
start_usteer() {
  on_device "uci -q batch <<'U'
set usteer.@usteer[0].ipv6=1
set usteer.@usteer[0].link_measurement_interval=0
commit usteer
U
/etc/init.d/usteer enable; /etc/init.d/usteer restart"
  wait_for 'ubus list usteer' 20
  on_device "ubus call usteer set_node_data \"{\\\"node\\\":\\\"*\\\",\\\"data\\\":{\\\"name\\\":\\\"$1\\\",\\\"more\\\":\\\"\$(head -c 3000 /dev/zero | tr '\\0' x)\\\"}}\""
}
start_usteer one & on_peer start_usteer two & wait

heard() { on_device "ubus call usteer remote_hosts | jsonfilter -e '@[*].host_info.name'" || true; }
wait_for 'ubus call usteer remote_hosts | jsonfilter -e "@[*].host_info.name" | grep -q .' 20 || true
same "it hears the other access point" two "$(heard)"
same "and the other hears it" one "$(on_peer heard)"
same "never asking devices to measure" 0 "$(on_device 'ubus call usteer get_config | jsonfilter -e "@.link_measurement_interval"')"

# Seconds of each port at once: "some" or "none" of usteer's packets (an
# update's later pieces too), from either access point, and of anyone's mDNS group.
on_the_air() {
  on_peer on_device '(for n in 1 2 3; do ping -6 -c 1 -W 1 ff02::fb%br-lan; done) >/dev/null 2>&1 &'
  on_device 'cd /tmp; for port in phy0-ap0 phy1.0-ap0 bat0; do
    tcpdump -nni "at-$port" "udp port 16720 or ip6 dst ff02::4150 or ip6 dst ff02::fb" > "$port.cap" 2>/dev/null &
  done
  sleep 5; killall tcpdump; sleep 1
  some() { if grep -q "$2" "$1.cap"; then echo some; else echo none; fi; }
  for port in phy0-ap0 phy1.0-ap0 bat0; do echo "$port $(some $port ff02::4150) $(some $port ff02::fb)"; done' | tr '\n' ','
}
same "without the rule, it is on every SSID" "phy0-ap0 some some,phy1.0-ap0 some some,bat0 some some," "$(on_the_air)"
quiet="phy0-ap0 none some,phy1.0-ap0 none some,bat0 some some,"
rules() { on_device 'nft list tables | grep -c onc_usteer' || true; }
on_device '/etc/init.d/onc-usteer-off-ssids start'
same "with it, on none: the mesh's port has it, and mDNS is everywhere" "$quiet" "$(on_the_air)"
on_device '/etc/init.d/onc-usteer-off-ssids start'
same "loaded again: still one rule" 1 "$(on_device 'nft list table bridge onc_usteer | grep -c drop')"

# As the patch compiles it for a router.
on_device "uci -q batch <<'U'
set firewall.onc_usteer=include
set firewall.onc_usteer.type=script
set firewall.onc_usteer.path=/usr/libexec/onc/usteer-off-ssids
set firewall.onc_usteer.fw4_compatible=1
commit firewall
U
/etc/init.d/firewall restart" >/dev/null 2>&1
same "after a firewall restart: there" 1 "$(rules)"
on_device '/etc/init.d/firewall stop' >/dev/null 2>&1
same "the firewall stopped deletes it" 0 "$(rules)"
on_device '/etc/init.d/firewall start' >/dev/null 2>&1
same "and started brings it back" 1 "$(rules)"

finish 'usteer|onc-usteer'
