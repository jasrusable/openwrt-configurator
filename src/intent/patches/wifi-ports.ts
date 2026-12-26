import { when } from "../../plan/when";
import { Patch } from "./patch";

const script = "/usr/libexec/onc/wifi-ports";
const service = "onc-wifi-ports";

/**
 * Each access point interface's bridge port as its settings say, in two steps:
 * - its flags, by netifd's own rule (system_bridge_set_wireless,
 *   bridge_isolate). netifd has them right, and only did not set them. Hairpin
 *   mode follows the port's multicast_to_unicast, which this leaves alone.
 * - its network. netifd itself still has the port in the old one, so only
 *   netifd can put it right: taken out of every network, then its own setup
 *   run again (reconf), which adds it as new. hostapd sees nothing changed, so
 *   devices stay connected. (With only the kernel's VLAN deleted, a move back
 *   leaves the port in the wrong one; added again by hand rather than by that
 *   setup, it has no flags.)
 *
 * That setup ends in the same event, so this runs again: a port still wrong
 * by then is left, never taken out over and over; another move of it is tried.
 * The status holds Wi-Fi passwords: piped, never an argument.
 */
export const wifiPortsScript = `#!/bin/sh
tried=/tmp/onc-wifi-ports.tried
vlans() { ucode -l rtnl -e '
	for (let l in rtnl.request(rtnl.const.RTM_GETLINK, rtnl.const.NLM_F_DUMP, { family: 7, ext_mask: 2 }) ?? [])
		if ((l.dev ?? l.ifname) == ARGV[0]) print(join(" ", map(l.af_spec?.bridge?.bridge_vlan_info ?? [], (v) => v.vid)));' "$1"; }
# In its network's bridge, and in that network's VLAN alone. One that cannot be
# told is left alone, and said.
in_place() {
	device=$(ubus call "network.interface.$2" status 2> /dev/null | jsonfilter -e '@.device')
	[ -n "$device" ] || return 0
	if [ -d "/sys/class/net/$device/bridge" ]; then
		[ "$(basename "$(readlink "/sys/class/net/$1/master")")" = "$device" ]
	else
		has=$(vlans "$1")
		[ -n "$has" ] || { logger -t onc-wifi-ports "cannot read the VLANs of $1"; return 0; }
		[ "$has" = "\${device##*.}" ]
	fi
}

wrong=$(ubus call network.wireless status | jsonfilter -e '@.*.interfaces[@.config.mode="ap"]' | while IFS= read -r i; do
	get() { printf '%s\\n' "$i" | jsonfilter -e "@.$1"; }
	on() { [ "$(get "config.$1")" = true ]; }
	name=$(get ifname)
	port=/sys/class/net/$name/brport
	[ -d "$port" ] || continue
	flag() { [ "$(cat "$port/$1")" = "$2" ] || echo "$2" > "$port/$1"; }
	answers=0 isolated=0 hairpin=$(cat "$port/multicast_to_unicast")
	on proxy_arp && answers=1 hairpin=1
	on isolate && hairpin=0
	on bridge_isolate && isolated=1
	flag proxyarp_wifi "$answers"
	flag hairpin_mode "$hairpin"
	flag isolated "$isolated"
	network=$(get 'config.network[0]')
	in_place "$name" "$network" || echo "$name $network"
done)

[ -n "$wrong" ] || { rm -f "$tried"; exit 0; }
[ "$wrong" != "$(cat "$tried" 2> /dev/null)" ] || { logger -t onc-wifi-ports "still in another network: $wrong"; exit 0; }
echo "$wrong" > "$tried"
echo "$wrong" | while read -r name _; do
	for network in $(ubus list 'network.interface.*'); do
		ubus call "$network" remove_device "{\\"name\\":\\"$name\\",\\"link-ext\\":true}" 2> /dev/null
	done
done
ubus call network.wireless reconf '{}'
`;

export const wifiPorts: Patch = {
  id: "wifi-ports",
  title: "A Wi-Fi network's VLAN and isolation take effect at once",
  required: true,
  note: "set on the Wi-Fi's bridge port after each change, which OpenWrt does only when the Wi-Fi restarts",
  affects: ["wifi.networks.*.network", "wifi.networks.*.isolate_clients", "wifi.networks.*.proxy_arp"],
  why:
    "A change to an SSID's settings is made in place, with its interface kept, and netifd then " +
    "leaves the interface's bridge port as it was until the Wi-Fi restarts, while hostapd has " +
    "the new settings. An SSID moved to another network is in both: its devices hear the old " +
    "one, and can send into it. One newly isolated is not from the access point's other bands " +
    "and isolated SSIDs, and one newly on proxy ARP has its devices cut off from each other, as " +
    "hostapd isolates them and the port's hairpin mode, the way round, is off. So the ports are " +
    "put right after every Wi-Fi setup (netifd's own event), with no Wi-Fi restart.",
  kind: "fix",
  references: [
    { kind: "issue", url: "https://github.com/openwrt/openwrt/issues/27095", note: "open: bridge_isolate not applied until a reboot" },
    { kind: "pr", url: "https://github.com/openwrt/netifd/pull/133", note: "open: the flags set on a reload; it does not say the old VLAN goes" },
    { kind: "report", url: "https://github.com/openwrt/openwrt/issues/27095", note: "the user's NWA50AX Pro, 25.12.7: devices on one SSID and band cut off from each other when proxy ARP was turned on" },
  ],
  added: "2026-12-26",
  verified:
    "25.12.7 in QEMU with mac80211_hwsim, 2026-12-26: isolation, proxy ARP and the network changed by a reload, as an apply does, each " +
    "wrong on the port kept without it and right with it, also after hostapd restarted the radio by itself; scripts/proxy-arp-test.sh",
  dropWhen: "netifd moves a kept interface out of its old network, and sets its port's flags again (openwrt#27095, netifd#133)",
  target: {
    releases: { from: "25.12.0" },
    requires: { when: when.any(when.radio("2g"), when.radio("5g"), when.radio("6g")), note: "has Wi-Fi" },
  },
  apply: () => ({
    // No process: procd runs it on the event.
    services: [{ name: service }],
    files: [
      { path: script, mode: "0755", content: wifiPortsScript },
      {
        path: `/etc/init.d/${service}`,
        mode: "0755",
        content: `#!/bin/sh /etc/rc.common
# Puts the Wi-Fi's bridge ports right (${script}) after each Wi-Fi setup.
START=99
USE_PROCD=1

start_service() { ${script}; }
reload_service() { ${script}; }
service_triggers() { procd_add_raw_trigger "netifd.wireless.done" 0 /etc/init.d/${service} reload; }
`,
        // Puts them right, and has procd listen, in the run that brings it.
        runAfterReload: `/etc/init.d/${service} restart`,
      },
    ],
  }),
};
