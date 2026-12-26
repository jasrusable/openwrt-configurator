import { when } from "../../plan/when";
import { Patch } from "./patch";

export const wifiDuplicateBroadcasts: Patch = {
  id: "wifi-duplicate-broadcasts",
  title: "Broadcasts between Wi-Fi devices sent once, not twice",
  why:
    "With nothing set, netifd turns on `multicast_to_unicast` on each access point interface's " +
    "bridge port, and with it hairpin mode, but hostapd is left at ap_isolate=0: a broadcast " +
    "from one Wi-Fi device to the others on its SSID and band is forwarded by mac80211 and " +
    "again by the bridge, so each gets it twice (discovery, ARP), and sleeping ones stay awake " +
    "for both. With IGMP snooping off, as here, the option does nothing else. It is set on the " +
    "bridge, not the SSID: early 25.12 drops it there (openwrt#25724). Isolated SSIDs never had " +
    "hairpin mode, so nothing changes for them.",
  kind: "fix",
  references: [
    { kind: "pr", url: "https://github.com/openwrt/openwrt/pull/26613", note: "wifi-scripts: fix the bridge port settings of AP and wifi-vlan ports (open): the fix pending" },
    { kind: "pr", url: "https://github.com/openwrt/openwrt/pull/24641", note: "wifi-scripts: default multicast_to_unicast to disabled (open)" },
    { kind: "issue", url: "https://github.com/openwrt/openwrt/issues/23399", note: "the option not reaching the bridge port" },
  ],
  added: "2026-12-26",
  verified:
    "user's NWA50AX Pro, 25.12.7, 2026-12-26: 29 of 29 mDNS messages from the listener's own SSID and band came twice, none of 87 from elsewhere; " +
    "25.12.7 in QEMU with mac80211_hwsim: 6 copies of 3 with it on, 3 with it off, and devices still reach each other on one band, across bands and over the cable",
  dropWhen: "an OpenWrt release carries the fix (openwrt#26613)",
  target: {
    releases: { from: "25.12.0" },
    requires: { when: when.any(when.radio("2g"), when.radio("5g"), when.radio("6g")), note: "has Wi-Fi" },
  },
  affects: [], // No setting is about how broadcasts are passed on.
  apply: () => ({
    // Every bridge: one on a DSA switch, one a network on a swconfig one.
    amend: [{ config: "network", type: "device", where: ({ section }) => section.options.type === "bridge", options: { multicast_to_unicast: false } }],
  }),
};
