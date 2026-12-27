#!/bin/sh
# mwan3 on a real OpenWrt userland: a router container with two internet
# lines (a Docker network each), configured as the app compiles a two-line
# intent (scripts/mwan3-test-config.ts: mwan3, the lines' interfaces and the
# IPv6-follows-the-line hook). Then the main line's pings are dropped:
#   - mwan3track must log the line offline, in the words Activity reads
#     (src/status/views.ts), and send `disconnected` to the hotplug scripts;
#   - the hook must take the main line's IPv6 interface (wan6) down;
# and let through again: online, `connected`, wan6 brought back up. Each
# time the line-flows hook flushes the flows of the line they leave.
# With RECORD=1 the router's mwan3 and hook log lines are saved as a fixture
# (src/tests/helpers/status/mwan3-failover.txt) for mwan3Log.test.ts.
#
# Docker networks run no DHCP server, so each line gets Docker's address
# statically; mwan3 tracks a line by its pings either way. Its pings go to the
# line's gateway (this machine), not the internet's servers the app tracks:
# GitHub's runners send no ICMP out, so there every line looked offline.
#
# Usage: [ONC_RIG_VERSION=...] [RECORD=1] scripts/mwan3-test.sh

# Router-side snippets are single-quoted on purpose: they expand in the container.
# shellcheck disable=SC2016
set -eu

root=$(cd "$(dirname "$0")/.." && pwd)
. "$root/scripts/device-test.sh"
networks="$dev-a $dev-b"

address_on() { docker inspect "$dev" --format "{{(index .NetworkSettings.Networks \"$1\").IPAddress}}"; }
gateway_on() { docker inspect "$dev" --format "{{(index .NetworkSettings.Networks \"$1\").Gateway}}"; }

echo "compiling a two-line intent"
(cd "$root" && npx ts-node --transpile-only scripts/mwan3-test-config.ts) >"$work/config.sh"

echo "booting the router"
for network in $networks; do docker network create "$network" >/dev/null; done
boot_device
# eth1 the main line, eth2 the backup.
for network in $networks; do docker network connect "$network" "$dev"; done
wait_for '[ -s /etc/board.json ] && ip link show eth2' 90
install_packages mwan3

docker cp "$work/config.sh" "$dev:/root/config.sh" >/dev/null
on_device 'sh /root/config.sh'
for line in wan:"$dev-a" wanb:"$dev-b"; do
  name=${line%%:*} net=${line#*:}
  on_device "uci set network.$name.proto=static; uci set network.$name.ipaddr=$(address_on "$net"); uci set network.$name.netmask=255.255.0.0; uci set network.$name.gateway=$(gateway_on "$net"); uci commit network"
  # One target, so one answer is enough (the app asks two of its three).
  on_device "uci -q delete mwan3.$name.track_ip; uci add_list mwan3.$name.track_ip=$(gateway_on "$net"); uci set mwan3.$name.reliability=1; uci commit mwan3"
done
on_device 'reload_config; /etc/init.d/mwan3 enable; /etc/init.d/mwan3 restart >/dev/null 2>&1'

echo "== IPv6 with only the ULA"
# No public prefix on the LAN: odhcpd must announce no default route
# (router lifetime 0), or clients try IPv6 internet from a ULA. Logged at
# warning, which stock odhcpd logs; only lines after the restart count.
on_device 'logger -t onc-test "odhcpd restart"; /etc/init.d/odhcpd restart'
if wait_for 'logread | sed -n "/onc-test: odhcpd restart/,\$p" | grep -q "setting ra_lifetime to 0"' 30; then
  pass "only the ULA: no IPv6 default route announced"
else
  fail "only the ULA: no IPv6 default route announced"; on_device 'uci show dhcp.lan; logread | grep odhcpd | tail -8' || true
fi

echo "== mwan3 on two lines"
if wait_for 'ubus call mwan3 status | jsonfilter -e "@.interfaces.wan.status" | grep -qx online && ubus call mwan3 status | jsonfilter -e "@.interfaces.wanb.status" | grep -qx online' 90; then
  pass "both lines tracked online"
else
  fail "both lines tracked online"; on_device 'ubus call mwan3 status' || true
fi

# The main line's pings dropped, nothing else.
on_device 'nft add table inet onc_test; nft add chain inet onc_test out "{ type filter hook output priority 0; }"; nft add rule inet onc_test out oifname eth1 icmp type echo-request drop'
if wait_for 'logread | grep -E "mwan3track.*[Ii]nterface wan .*offline"' 90; then
  pass "mwan3track logs the main line offline"
else
  fail "mwan3track logs the main line offline"; on_device 'logread | grep -i mwan3 | tail -5' || true
fi
if wait_for 'logread | grep -q "onc-ipv6: wan is offline"' 30 && wait_for '[ "$(ubus call network.interface.wan6 status | jsonfilter -e @.autostart)" = false ]' 15; then
  pass "disconnected: the hook takes wan6 down"
else
  fail "disconnected: the hook takes wan6 down"; on_device 'ubus call network.interface.wan6 status | jsonfilter -e @.up -e @.autostart -e @.pending' || true
fi
# Flows on the dead line are routed again (mwan3 restores each flow's mark per
# packet, and keeps the line's routes until ifdown): flushed by its address.
# This container's kernel (the host's) has no /proc/net/nf_conntrack, so the
# hook's own log says it ran, with the line's address.
if wait_for "logread | grep -q 'onc-mwan3: flows through wan ($(address_on "$dev-a")) flushed: it is offline'" 15; then
  pass "disconnected: the line's flows flushed"
else
  fail "disconnected: the line's flows flushed"; on_device 'logread | grep -E "onc-mwan3|mwan3-hotplug" | tail -4' || true
fi

# A new "online": the first, from the start, matched at once and hid a line
# that never came back.
online='logread | grep -c -E "mwan3track.*[Ii]nterface wan .*online"'
before=$(on_device "$online || true")
on_device 'nft delete table inet onc_test'
if wait_for "[ \"\$($online)\" -gt $before ]" 90; then
  pass "mwan3track logs the main line online again"
else
  fail "mwan3track logs the main line online again"; on_device 'ubus call mwan3 status | jsonfilter -e "@.interfaces.wan.status"; logread | grep -E "mwan3track" | tail -6' || true
fi
if wait_for '[ "$(ubus call network.interface.wan6 status | jsonfilter -e @.autostart)" = true ]' 30; then
  pass "connected: the hook brings wan6 back"
else
  fail "connected: the hook brings wan6 back"
  on_device 'ubus call network.interface.wan6 status | jsonfilter -e @.up -e @.autostart -e @.pending; logread | grep -E "onc-ipv6|mwan3track|netifd: wan6" | tail -12' || true
fi
if wait_for "logread | grep -q 'onc-mwan3: flows through wanb ($(address_on "$dev-b")) flushed: wan is back'" 15; then
  pass "connected: the backup's flows flushed, back to the main line"
else
  fail "connected: the backup's flows flushed, back to the main line"; on_device 'logread | grep -E "onc-mwan3" | tail -4' || true
fi

if [ "${RECORD:-}" = 1 ]; then
  on_device 'logread | grep -E "mwan3track|onc-ipv6"' >"$root/src/tests/helpers/status/mwan3-failover.txt"
  echo "recorded src/tests/helpers/status/mwan3-failover.txt"
fi

finish 'mwan3|onc-ipv6'
