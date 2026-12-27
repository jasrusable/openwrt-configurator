import { idleSlotUs, mixedSurveyModels } from "../../mixedSurvey";
import { procdService } from "../service";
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
 * The counter is in slots, longer while an 802.11b device has the radio, so
 * nothing is advertised then, nor any reading from before it left counted
 * after. The driver empties the register every half second and loses some when
 * late, which reads as busy: so it is averaged over half a minute. Beacons are
 * rewritten only for a change worth telling, and once a minute, as a Wi-Fi
 * restart forgets what was set.
 *
 * Bad readings keep the last value, but never for good: gone after a minute
 * of them, and at start and stop. hostapd can answer nothing for a while (its
 * radios being set up); it is not waited for, or a stop would take longer than
 * procd allows.
 */
export const bssLoadScript = `#!/usr/bin/ucode
// mt76-survey-counters: hostapd's BSS Load, from the time each radio's
// channel was idle, as the survey's busy time can be the other band's (mt76#1135).
import * as fs from "fs";
import * as nl80211 from "nl80211";
import * as ubus from "ubus";
import * as uloop from "uloop";

const period = 6000, kept = 5, slot = ${idleSlotUs} / 1000000.0;
const give_up = 10, resend = 10, worth_telling = 13; // 5% of 255
const prefix = "hostapd.";
const bus = ubus.connect(null, 2); // seconds for an answer

// No answer, from ubus or from hostapd: procd starts this again.
const ssids = () => filter(bus.list() ?? exit(1), (name) => index(name, prefix) == 0);
function call(ssid, method, args) {
	const answer = bus.call(ssid, method, args);
	return ubus.error(true) == ubus.STATUS_TIMEOUT ? exit(1) : answer;
}
const device = (ssid) => substr(ssid, length(prefix));

// Each radio's SSIDs: phy1-ap0 and phy1-ap1 are phy1's.
function radios() {
	const found = {};
	for (let ssid in ssids()) push(found[split(device(ssid), "-")[0]] ??= [], ssid);
	return found;
}

function advertise(ssid, elements) {
	call(ssid, "set_vendor_elements", { vendor_elements: elements });
	// hostapd leaves the old beacon on air when they are emptied.
	if (elements == "") call(ssid, "update_beacon");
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

// A radio: its past readings, how many were bad in a row, and its load now.
const unread = { past: [], bad: 0, load: null };
function read_radio(was, on) {
	const now = reading(on[0]);
	// Asked after the reading, so one that joined before it is seen.
	if (length(filter(on, long_slots))) return { ...unread, bad: give_up };
	const load = load_between(was.past[0], now);
	return load == null
		? { past: now ? [ now ] : [], bad: was.bad + 1, load }
		: { past: slice([ ...was.past, now ], -kept), bad: 0, load };
}

// What an SSID was last sent, after this load.
function tell(ssid, sent, load) {
	const devices = length(call(ssid, "get_clients")?.clients ?? {});
	if (sent?.devices == devices && max(sent.load - load, load - sent.load) < worth_telling && sent.age + 1 < resend)
		return { ...sent, age: sent.age + 1 };
	advertise(ssid, sprintf("0b05%02x%02x%02x0000", devices & 255, devices >> 8, load));
	return { devices, load, age: 0 };
}

// What each of a radio's SSIDs was last sent, after this reading.
function tell_all(on, sent, now) {
	if (now.load == null && now.bad < give_up) return sent;
	const told = {};
	for (let ssid in on)
		if (now.load != null) told[ssid] = tell(ssid, sent[ssid], now.load);
		else if (sent[ssid]) advertise(ssid, "");
	return told;
}

let known = {};
function update() {
	const next = {};
	for (let radio, on in radios()) {
		const was = known[radio] ?? { ...unread, sent: {} }, now = read_radio(was, on);
		next[radio] = { ...now, sent: tell_all(on, was.sent, now) };
	}
	known = next;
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
  target: { models: mixedSurveyModels, roles: ["access-point"] },
  apply: () => ({
    packages: { add: ["ethtool-full"] },
    amend: [
      // Every SSID (access-point interfaces), never the mesh's or the rescue's.
      amendOf("wifi.networks.*", { config: "wireless", type: "wifi-iface", options: { bss_load_update_period: "0", chan_util_avg_period: "0" } }),
    ],
    ...procdService({
      name: service,
      about: "The channel load in each SSID's beacons",
      script: { path: script, content: bssLoadScript },
      // However often it fails: until it runs again, the last load stays on air.
      keepTrying: true,
    }),
  }),
};
