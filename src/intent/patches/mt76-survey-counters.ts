import { amendOf, Patch } from "./patch";

const script = "/usr/libexec/onc/bss-load";
const service = "onc-bss-load";

/**
 * hostapd's own BSS Load (bss_load.c), but for one thing: it takes a reading
 * whose change is plausible, where hostapd wants the totals to be, which
 * they never are again once the driver has broken them. The rest as stock:
 * every 6 s (60 beacons), busy over active time since the last reading, a
 * bad reading keeping the last value. Never for good, though: gone after a
 * minute of them, and at start and stop.
 *
 * The driver adds up differences, so a bad reply inside a window cancels
 * out; one at its edge is far outside 0 to 100%. A little over is a full
 * channel (busy and active are different clocks), not a bad reading.
 */
export const bssLoadScript = `#!/usr/bin/ucode
// mt76-survey-counters: hostapd's BSS Load, from the change in the driver's
// counters, as their totals break (mt76#1135).
import * as nl80211 from "nl80211";
import * as ubus from "ubus";
import * as uloop from "uloop";

const period = 6000, give_up = 10, prefix = "hostapd.";
const bus = ubus.connect();
let seen = {};

// No answer from ubus: procd starts this again.
const ssids = () => filter(bus.list() ?? exit(1), (name) => index(name, prefix) == 0);

function advertise(ssid, elements) {
	bus.call(ssid, "set_vendor_elements", { vendor_elements: elements });
	// hostapd leaves the old beacon on air when they are emptied.
	if (elements == "") bus.call(ssid, "update_beacon");
}

function counters(ssid) {
	let channels = nl80211.request(nl80211.const.NL80211_CMD_GET_SURVEY, nl80211.const.NLM_F_DUMP, { dev: substr(ssid, length(prefix)) });
	return filter(channels ?? [], (c) => c.survey_info?.in_use)[0]?.survey_info;
}

// Of 255; null where the change cannot be right.
function load_between(was, now) {
	if (!was || !now || was.frequency != now.frequency) return null;
	let active = now.time - was.time, busy = now.busy - was.busy;
	return active > 0 && busy >= 0 && busy <= active * 1.1 ? min(255, int(255 * busy / active)) : null;
}

function update() {
	for (let ssid in ssids()) {
		let was = seen[ssid], now = counters(ssid), load = load_between(was?.now, now);
		let bad = load == null ? (was?.bad ?? 0) + 1 : 0;
		seen[ssid] = { now, bad };
		if (load != null) {
			let devices = length(bus.call(ssid, "get_clients")?.clients ?? {});
			advertise(ssid, sprintf("0b05%02x%02x%02x0000", devices & 255, devices >> 8, load));
		}
		else if (bad == give_up) advertise(ssid, "");
	}
}

const clear = () => map(ssids(), (ssid) => advertise(ssid, ""));

uloop.init();
uloop.signal("SIGTERM", () => { clear(); uloop.end(); });
clear();
update();
uloop.interval(period, update);
uloop.run();
`;

export const mt76SurveyCounters: Patch = {
  id: "mt76-survey-counters",
  title: "Channel load advertised correctly on the NWA50AX Pro",
  affects: [],
  why:
    "mt7915/mt7981's survey counters underflow after two to three days, so the channel use " +
    "hostapd advertises in each beacon (BSS Load) freezes at a bogus high value on 5 GHz, and " +
    "clients that weigh it pick 2.4 GHz instead. Only the totals break: the change between two " +
    "readings stays right (matched against known traffic). So hostapd's own element is turned " +
    "off, and a small service advertises the same one from the change (the app's own busy % is " +
    "worked out the same way, status/history.ts).",
  kind: "fix",
  references: [
    { kind: "issue", url: "https://github.com/openwrt/mt76/issues/1135", note: "GET_MIB_INFO survey counters underflow; BSS Load freezes at a bogus value" },
    { kind: "docs", url: "https://git.w1.fi/cgit/hostap/tree/src/ap/drv_callbacks.c", note: "hostapd_single_channel_get_survey: a reading is dropped unless the busy total is under the active one" },
    { kind: "report", url: "https://github.com/openwrt/mt76/issues/1135", note: "filed from the user's NWA50AX Pro, where 5 GHz clients moved to 2.4 GHz" },
  ],
  added: "2026-10-13",
  verified:
    "the user's NWA50AX Pro on 25.12.7, 2026-12-26, its 5 GHz totals broken: 4% idle, 80% under a download, 61-67% under an upload, " +
    "read from the beacons by a Windows client; 10 minutes with no bad reading, lost ping or driver message; back after a " +
    "Wi-Fi restart, gone on a stop. scripts/bss-load-test.sh",
  dropWhen: "an OpenWrt release carries the fix for mt76#1135, or a hostapd that judges the change and not the totals",
  // Seen on this model; other mt7915/mt7981 boards likely share it (the
  // driver's), added as they are confirmed.
  target: { models: ["zyxel,nwa50ax-pro"], roles: ["access-point"] },
  apply: () => ({
    amend: [
      // Every SSID (access-point interfaces), never the mesh's or the rescue's.
      amendOf("wifi.networks.*", { config: "wireless", type: "wifi-iface", options: { bss_load_update_period: "0", chan_util_avg_period: "0" } }),
    ],
    services: [{ name: service, running: true }],
    files: [
      {
        path: script,
        mode: "0755",
        content: bssLoadScript,
        // A changed script: procd keeps an instance whose command line is the same.
        runAfterReload: `/etc/init.d/${service} restart`,
      },
      {
        path: `/etc/init.d/${service}`,
        mode: "0755",
        content: `#!/bin/sh /etc/rc.common
# The channel load in each SSID's beacons (${script}), kept running by procd.
START=99
USE_PROCD=1

start_service() {
	procd_open_instance
	procd_set_param command ${script}
	# However often it fails: until it runs again, the last load stays on air.
	procd_set_param respawn 3600 5 0
	procd_close_instance
}
`,
      },
    ],
  }),
};
