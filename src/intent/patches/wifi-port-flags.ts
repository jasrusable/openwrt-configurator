import { when } from "../../plan/when";
import { Patch } from "./patch";

const script = "/usr/libexec/onc/wifi-port-flags";
const service = "onc-wifi-port-flags";

/**
 * Each access point interface's bridge port as its settings say, by netifd's
 * own rule (system_bridge_set_wireless, bridge_isolate). Hairpin mode follows
 * the port's multicast_to_unicast, which netifd sets and this leaves alone.
 * The status holds Wi-Fi passwords: piped, never an argument.
 */
export const wifiPortFlagsScript = `#!/bin/sh
ubus call network.wireless status | jsonfilter -e '@.*.interfaces[@.config.mode="ap"]' | while IFS= read -r i; do
	get() { printf '%s\\n' "$i" | jsonfilter -e "@.$1"; }
	on() { [ "$(get "config.$1")" = true ]; }
	port=/sys/class/net/$(get ifname)/brport
	[ -d "$port" ] || continue
	flag() { [ "$(cat "$port/$1")" = "$2" ] || echo "$2" > "$port/$1"; }
	answers=0 isolated=0 hairpin=$(cat "$port/multicast_to_unicast")
	on proxy_arp && answers=1 hairpin=1
	on isolate && hairpin=0
	on bridge_isolate && isolated=1
	flag proxyarp_wifi "$answers"
	flag hairpin_mode "$hairpin"
	flag isolated "$isolated"
done
`;

export const wifiPortFlags: Patch = {
  id: "wifi-port-flags",
  title: "Isolate clients and proxy ARP take effect at once",
  required: true,
  note: "set on the Wi-Fi's bridge port after each change, which OpenWrt does only when the Wi-Fi restarts",
  affects: ["wifi.networks.*.isolate_clients", "wifi.networks.*.proxy_arp"],
  why:
    "A change to an SSID's settings is made in place, with its interface kept, and netifd then " +
    "leaves the interface's bridge port as it was until the Wi-Fi restarts. hostapd has the new " +
    "settings, so the two disagree: an SSID newly isolated is not from the access point's other " +
    "bands and isolated SSIDs, and one newly on proxy ARP has its devices cut off from each " +
    "other, as hostapd isolates them and the port's hairpin mode, the way round, is off. So the " +
    "port's flags are set again after every Wi-Fi setup (netifd's own event), by its own rule.",
  kind: "fix",
  references: [
    { kind: "issue", url: "https://github.com/openwrt/openwrt/issues/27095", note: "open: bridge_isolate not applied until a reboot" },
    { kind: "report", url: "https://github.com/openwrt/openwrt/issues/27095", note: "the user's NWA50AX Pro, 25.12.7: devices on one SSID and band cut off from each other when proxy ARP was turned on" },
  ],
  added: "2026-12-26",
  verified:
    "25.12.7 in QEMU with mac80211_hwsim, 2026-12-26: isolation and proxy ARP turned on and off by a reload, as an apply does, each " +
    "wrong on the port kept without it and right with it",
  dropWhen: "netifd sets a bridge port's flags again when its Wi-Fi settings change (openwrt#27095)",
  target: {
    releases: { from: "25.12.0" },
    requires: { when: when.any(when.radio("2g"), when.radio("5g"), when.radio("6g")), note: "has Wi-Fi" },
  },
  apply: () => ({
    // No process: procd runs it on the event.
    services: [{ name: service }],
    files: [
      { path: script, mode: "0755", content: wifiPortFlagsScript },
      {
        path: `/etc/init.d/${service}`,
        mode: "0755",
        content: `#!/bin/sh /etc/rc.common
# Sets the Wi-Fi's bridge port flags (${script}) after each Wi-Fi setup.
START=99
USE_PROCD=1

start_service() { ${script}; }
reload_service() { ${script}; }
service_triggers() { procd_add_raw_trigger "netifd.wireless.done" 0 /etc/init.d/${service} reload; }
`,
        // Sets them, and has procd listen, in the run that brings it.
        runAfterReload: `/etc/init.d/${service} restart`,
      },
    ],
  }),
};
