import { amendOf, Patch } from "./patch";

const script = "/usr/libexec/onc/bss-load";
const service = "onc-bss-load";

/**
 * hostapd's own BSS Load (bss_load.c), but from another counter: the time each
 * radio's channel was idle, which the driver reads from that radio's own
 * register as ethtool asks. The busy time hostapd takes (the survey's) comes
 * from the firmware, which on this chip answers for either band: a change
 * between two readings can look right and be the other radio's.
 *
 * The counter is in slots of 9 us (as measured: MediaTek does not say), so nothing is advertised while an 802.11b
 * device has the radio on slots of 20. The driver empties the register every
 * half second and loses some when late, which reads as busy: so it is averaged
 * over half a minute. Beacons are rewritten only for a change worth telling,
 * and once a minute, as a Wi-Fi restart forgets what was set.
 *
 * Bad readings keep the last value, but never for good: gone after a minute
 * of them, and at start and stop.
 */
export const bssLoadScript = `#!/usr/bin/ucode
// mt76-survey-counters: hostapd's BSS Load, from the time each radio's
// channel was idle, as the survey's busy time can be the other band's (mt76#1135).
import * as fs from "fs";
import * as nl80211 from "nl80211";
import * as ubus from "ubus";
import * as uloop from "uloop";

const period = 6000, kept = 5, slot = 0.000009;
const give_up = 10, resend = 10, worth_telling = 13; // 5% of 255
const prefix = "hostapd.";
const bus = ubus.connect();
const seen = {};

// No answer from ubus: procd starts this again.
const ssids = () => filter(bus.list() ?? exit(1), (name) => index(name, prefix) == 0);
const device = (ssid) => substr(ssid, length(prefix));

// Each radio's SSIDs: phy1-ap0 and phy1-ap1 are phy1's.
function radios() {
	const found = {};
	for (let ssid in ssids()) push(found[split(device(ssid), "-")[0]] ??= [], ssid);
	return found;
}

function advertise(ssid, elements) {
	bus.call(ssid, "set_vendor_elements", { vendor_elements: elements });
	// hostapd leaves the old beacon on air when they are emptied.
	if (elements == "") bus.call(ssid, "update_beacon");
}

function reading(ssid) {
	const stats = fs.popen(\`ethtool -S '\${device(ssid)}' 2>/dev/null\`);
	const idle = match(stats?.read("all") ?? "", /channel_idle_cnt: ([0-9]+)/)?.[1];
	stats?.close();
	return idle == null ? null : { at: +split(fs.readfile("/proc/uptime"), " ")[0], idle: +idle };
}

const long_slots = (ssid) => length(filter(
	nl80211.request(nl80211.const.NL80211_CMD_GET_STATION, nl80211.const.NLM_F_DUMP, { dev: device(ssid) }) ?? [],
	(s) => s.sta_info?.bss_param && !s.sta_info.bss_param.short_slot_time)) > 0;

// Of 255; null where the change cannot be right.
function load_between(was, now) {
	if (!was || !now || now.at <= was.at || now.idle <= was.idle) return null;
	const busy = 1 - (now.idle - was.idle) * slot / (now.at - was.at);
	return busy >= -0.05 ? max(0, int(255 * busy)) : null;
}

function update() {
	for (let radio, on in radios()) {
		const r = seen[radio] ??= { past: [], bad: 0, sent: {} };
		const now = reading(on[0]), load = load_between(r.past[0], now);
		r.past = load == null ? filter([ now ], (x) => x) : slice([ ...r.past, now ], -kept);
		r.bad = load == null ? r.bad + 1 : 0;
		if (r.bad == give_up || length(filter(on, long_slots))) {
			for (let ssid in keys(r.sent)) advertise(ssid, "");
			r.sent = {};
		}
		else if (load != null)
			for (let ssid in on) {
				const devices = length(bus.call(ssid, "get_clients")?.clients ?? {}), sent = r.sent[ssid];
				if (sent && sent.devices == devices && max(sent.load - load, load - sent.load) < worth_telling && ++sent.age < resend) continue;
				r.sent[ssid] = { devices, load, age: 0 };
				advertise(ssid, sprintf("0b05%02x%02x%02x0000", devices & 255, devices >> 8, load));
			}
	}
}

const clear = () => map(ssids(), (ssid) => advertise(ssid, ""));

uloop.init();
// Held, or it is collected and stops.
const stop = uloop.signal("SIGTERM", () => { clear(); uloop.end(); });
clear();
update();
const every = uloop.interval(period, update);
uloop.run();
`;

export const mt76SurveyCounters: Patch = {
  id: "mt76-survey-counters",
  title: "Channel load advertised correctly on the NWA50AX Pro",
  affects: [],
  why:
    "mt7981's firmware answers the survey for either band, and the driver takes other replies for " +
    "it too, so the channel use hostapd advertises in each beacon (BSS Load) is another radio's, " +
    "or freezes at a bogus high value, and clients that weigh it pick 2.4 GHz over 5. How often " +
    "changes from one boot to the next: none in one, half the readings after a reboot. So " +
    "hostapd's own element is turned off, and a small service advertises the same one from the " +
    "time each radio's channel was idle, a register of its own (the app's own busy % is from it " +
    "too, status/device/wifi.ts).",
  kind: "fix",
  references: [
    { kind: "issue", url: "https://github.com/openwrt/mt76/issues/1135", note: "GET_MIB_INFO answers for either band, and other replies are taken for its own; BSS Load freezes at a bogus value" },
    { kind: "docs", url: "https://git.w1.fi/cgit/hostap/tree/src/ap/drv_callbacks.c", note: "hostapd_single_channel_get_survey: a reading is dropped unless the busy total is under the active one" },
    { kind: "report", url: "https://github.com/openwrt/mt76/issues/1135", note: "filed from the user's NWA50AX Pro, where 5 GHz clients moved to 2.4 GHz" },
  ],
  added: "2026-10-13",
  verified:
    "the user's NWA50AX Pro on 25.12.7, 2026-12-26, over three reboots, most of the survey's changes impossible after each: 5 GHz 4-5% idle, " +
    "76-79% under a download, 62-63% under an upload, 2.4 GHz on its own 12-29% all the while; a Windows client read the same from " +
    "the beacons. scripts/bss-load-test.sh",
  dropWhen: "an OpenWrt release where the survey is each band's own (mt76#1135)",
  // Seen on this model; other mt7915/mt7981 boards likely share it (the
  // driver's), added as they are confirmed.
  target: { models: ["zyxel,nwa50ax-pro"], roles: ["access-point"] },
  apply: () => ({
    packages: { add: ["ethtool-full"] },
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
