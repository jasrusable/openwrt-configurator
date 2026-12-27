import { onRouter } from "../fragment";
import { section } from "../../plan/types";
import { steeredSsids } from "../wifi/roaming";
import { hasWifi, Patch } from "./patch";

const script = "/usr/libexec/onc/usteer-off-ssids";
const service = "onc-usteer-off-ssids";

/** usteer's own multicast group (its usteer.h: APMGR_V6_MCAST_GROUP), the same on every access point. */
const group = "ff02::4150";

/**
 * Dropped as the bridge hands each port its copy, so another access point's
 * updates, in by the cable, are too. By address, not by port number: an update
 * is several packets, and only the first has its port. phy* is every SSID
 * (phy0-ap0, and phy0.0-ap0 where one chip has several radios), and nothing
 * else in a bridge: the mesh's port is bat0, and its rescue network rescue0.
 */
export const offSsidsScript = `#!/bin/sh
# usteer-off-ssids: what access points tell each other stays off the SSIDs.
nft -f - <<'RULES' || logger -t ${service} "not loaded: usteer's updates go out on the SSIDs too"
table bridge onc_usteer
delete table bridge onc_usteer
table bridge onc_usteer {
	chain out {
		type filter hook postrouting priority 0; policy accept;
		oifname "phy*" ip6 daddr ${group} counter drop
	}
}
RULES
exit 0
`;

export const usteerOffSsids: Patch = {
  id: "usteer-off-ssids",
  title: "What access points tell each other stays off the Wi-Fi",
  affects: [], // No setting is about how access points reach each other.
  why:
    "usteer tells other access points which devices it hears by a broadcast to the whole network, " +
    "each second and with one access point too. The bridge sends it out on every SSID as well, " +
    "where nothing reads it: over half of a home's broadcast airtime, and sleeping devices wake " +
    "for broadcasts. So usteer uses its own multicast group (its `ipv6` option), and the bridge " +
    "keeps that group off the SSIDs. Cable and mesh carry it as before.",
  kind: "fix",
  references: [
    { kind: "docs", url: "https://github.com/openwrt/usteer/blob/e6549816/remote.c", note: "interface_send_msg_v4: every update to 255.255.255.255; usteer_send_update_timer: each interval, changed or not" },
    { kind: "report", url: "https://github.com/openwrt/usteer/blob/e6549816/remote.c", note: "the user's NWA50AX Pro, 25.12.7, one access point and 27 devices: 10 updates (24 KB) in 6 s, the same on each of its four SSIDs" },
  ],
  added: "2026-12-27",
  verified:
    "two OpenWrt 25.12.6 containers with usteer 2026.12.16: each hears the other, none of it on an SSID, all of it on the mesh's port; " +
    "the rule loads on 25.12.7's own kernel (QEMU), with kmod-nft-bridge only; scripts/usteer-test.sh",
  dropWhen: "usteer sends its updates to the access points it knows, not to the whole network",
  target: { requires: hasWifi },
  applies: (intent) => steeredSsids(intent).length > 0,
  apply: () => ({
    // For oifname on a bridge.
    packages: { add: ["kmod-nft-bridge"] },
    amend: [{ config: "usteer", type: "usteer", options: { ipv6: "1" } }],
    // No process: the rule is the kernel's.
    services: [{ name: service }],
    files: [
      { path: script, mode: "0755", content: offSsidsScript },
      {
        path: `/etc/init.d/${service}`,
        mode: "0755",
        content: `#!/bin/sh /etc/rc.common
# Keeps usteer's updates off the SSIDs (${script}).
START=19

start() { ${script}; }
`,
        runAfterReload: `/etc/init.d/${service} start`,
      },
    ],
    // `firewall stop` deletes every table, this one too: back with its start.
    config: {
      firewall: {
        include: [section({ name: "onc_usteer_off_ssids", when: onRouter }, { type: "script", path: script, fw4_compatible: true })],
      },
    },
  }),
};
