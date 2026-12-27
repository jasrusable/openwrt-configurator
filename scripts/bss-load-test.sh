#!/bin/sh
# The BSS Load service (src/intent/patches/mt76-survey-counters.ts) on a real
# OpenWrt userland, with no radio: hostapd's ubus objects and the driver's
# counters are faked, and the script, ucode and procd are the real ones.
#   - its sums, a reading at a time (uloop faked, so at once): idle, busy,
#     averaged, told only when it changed or a minute on, the counter going
#     back or missing, bad for a minute, an 802.11b device (its slots longer);
#   - as a service, on the real ubus: advertised, back after a crash, gone
#     when stopped, and stopped in time while hostapd answers nothing.
#
# Usage: [ONC_RIG_VERSION=...] scripts/bss-load-test.sh

# Device-side snippets are single-quoted on purpose: they expand in the container.
# shellcheck disable=SC2016
set -eu

root=$(cd "$(dirname "$0")/.." && pwd)
. "$root/scripts/device-test.sh"

mkdir -p "$work/step" "$work/live"
# Each reading, 6 s apart: how busy the radio was since the last (%), or what
# went wrong. The counter is of idle slots of 9 us.
cat >"$work/step/fs.uc" <<'UC'
const steps = [
	0, 20, 20, 21, 80, 80, 80, 80, 80, 80, // averaged up to 80 over half a minute
	...map([1,2,3,4,5,6,7,8,9,10], () => 80), // the same: told once a minute
	"back", 40, // the counter from nothing, then on
	...map([1,2,3,4,5,6,7,8,9,10,11], () => "none"), // no counter
	0, 50, "11b", "11b", 50, 50, // none of the readings before it left counted after
];
let n = -1, idle = 1000000;
export let old_device = false;
export function popen(command) {
	const step = steps[++n];
	old_device = step == "11b";
	if (step == "back") idle = 0;
	else if (step != "none") idle += old_device ? int(6.0 * 0.5 / 0.00002) : int(6.0 * (100 - step) / 100 / 0.000009);
	return { read: () => step == "none" ? "no stats" : `NIC statistics:\n     channel_idle_cnt: ${idle}\n     primary_cca_busy_time: 7\n`, close: () => 0 };
};
export function readfile() { return `${1000 + n * 6}.00 1.00\n`; };
UC
cat >"$work/step/nl80211.uc" <<'UC'
import * as fs from "fs";
const c = { NL80211_CMD_GET_STATION: 17, NLM_F_DUMP: 768 };
export { c as "const" };
export function request() { return [{ sta_info: { bss_param: { short_slot_time: true } } }, { sta_info: { bss_param: { short_slot_time: !fs.old_device } } }]; };
UC
cat >"$work/step/ubus.uc" <<'UC'
export const STATUS_TIMEOUT = 7;
export function error() { return 0; };
export function connect() {
	return {
		list: () => ["hostapd", "hostapd-auth", "hostapd.phy1-ap0", "network"],
		call: (o, method, args) => {
			if (method == "get_clients") return { clients: { a: 1, b: 2, c: 3 } };
			print(method == "update_beacon" ? "refreshed " : args.vendor_elements == "" ? "cleared+" : args.vendor_elements + " ");
		},
	};
};
UC
cat >"$work/step/uloop.uc" <<'UC'
let tick, stop;
export function init() {};
export function end() {};
export function signal(name, f) { stop = f; };
export function interval(ms, f) { print("every" + ms + " "); tick = f; };
export function run() { for (let i = 0; i < 38; i++) { print("| "); tick(); } print("| stop "); stop(); };
UC
# A radio 20% busy, for the service.
cat >"$work/live/ethtool" <<'SH'
#!/bin/sh
[ "$1 $2" = "-S phy1-ap0" ] || exit 1
awk '{ printf "NIC statistics:\n     channel_idle_cnt: %.0f\n", $1 * 0.8 / 0.000009 }' /proc/uptime
SH
cat >"$work/live/nl80211.uc" <<'UC'
const c = { NL80211_CMD_GET_STATION: 17, NLM_F_DUMP: 768 };
export { c as "const" };
export function request() { return []; };
UC
cat >"$work/live/hostapd.uc" <<'UC'
import * as ubus from "ubus";
import * as uloop from "uloop";
import { access, writefile } from "fs";
let elements = "never";
const held = [];
// Stuck, as it can be while its radios are set up: it never answers.
const answering = (f) => ({ call: (req) => { if (access("/tmp/stuck")) { push(held, req); return req.defer(); } return f(req); } });
uloop.init();
let bus = ubus.connect();
let object = bus.publish("hostapd.phy1-ap0", {
	get_clients: answering(() => ({ clients: { a: {}, b: {} } })),
	// As hostapd: emptied, the old beacon stays on air.
	set_vendor_elements: { ...answering((req) => { elements = req.args.vendor_elements; if (elements != "") writefile("/tmp/beacon", elements); return {}; }), args: { vendor_elements: "" } },
	update_beacon: answering(() => { writefile("/tmp/beacon", elements || "none"); return {}; }),
});
uloop.run();
UC

boot_device
docker cp "$work/." "$dev:/root/t" >/dev/null 2>&1
install_files 'require("./src/intent/patches/mt76-survey-counters").mt76SurveyCounters.apply(intent).files'

echo "its sums"
load() { printf '0b050300%s0000' "$1"; }
cleared=cleared+refreshed
expected="$cleared every6000 | $(load 33) | | | $(load 59) | $(load 70) | $(load 8f) | $(load ad) | $(load cc) | | | | | | | | | | $(load cc) | | | $(load 66)"
expected="$expected | | | | | | | | | | $cleared | | | $(load 7f) | $cleared | | | $(load 7f) | stop $cleared"
got=$(on_device 'ucode -L /root/t/step /usr/libexec/onc/bss-load 2>&1' | tr -s ' ' | sed 's/ *$//')
same "readings, one after another" "$expected" "$got"

echo "as a service"
# Its counters are the fake's; everything else is the device's own.
on_device 'mkdir -p /usr/share/ucode; cp /root/t/live/nl80211.uc /usr/share/ucode/; cp /root/t/live/ethtool /usr/sbin/; chmod 755 /usr/sbin/ethtool; echo stale > /tmp/beacon
  (ucode /root/t/live/hostapd.uc >/tmp/hostapd.log 2>&1 &); sleep 1; /etc/init.d/onc-bss-load start; sleep 2'
same "a load left from before is cleared at the start" none "$(on_device 'cat /tmp/beacon')"
sleep 6
beacon=$(on_device 'cat /tmp/beacon')
case $beacon in 0b050200330000 | 0b050200320000) pass "advertised: 2 devices, 20% ($beacon)" ;; *) fail "advertised: got [$beacon]" ;; esac
on_device "kill -9 $(service_pid onc-bss-load)"; on_device 'echo stale > /tmp/beacon; sleep 13'
beacon=$(on_device 'cat /tmp/beacon')
case $beacon in 0b050200??0000) pass "back after a crash" ;; *) fail "back after a crash: got [$beacon]" ;; esac
on_device '/etc/init.d/onc-bss-load stop; sleep 1'
same "gone when stopped" none "$(on_device 'cat /tmp/beacon')"

on_device '/etc/init.d/onc-bss-load start; sleep 2; touch /tmp/stuck'
pid=$(service_pid onc-bss-load)
on_device '/etc/init.d/onc-bss-load stop'
wait_for "[ ! -d /proc/$pid ]" 10 || true
same "stopped in time while hostapd answers nothing, not killed" "" "$(on_device 'logread | grep "onc-bss-load.*SIGKILL"')"

finish 'ucode|bss-load'
