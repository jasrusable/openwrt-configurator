#!/bin/sh
# The BSS Load service (src/intent/patches/mt76-survey-counters.ts) on a real
# OpenWrt userland, with no radio: hostapd's ubus objects and the driver's
# counters are faked, and the script, ucode and procd are the real ones.
#   - its sums, a reading at a time (uloop faked, so at once): idle, busy,
#     broken totals, a counter going back, a channel change, bad for a minute;
#   - as a service, on the real ubus: advertised, back after a crash, gone
#     when stopped.
#
# Needs docker (privileged containers) and `npm ci` done.
# Usage: [ONC_RIG_VERSION=...] scripts/bss-load-test.sh

# Device-side snippets are single-quoted on purpose: they expand in the container.
# shellcheck disable=SC2016
set -eu

root=$(cd "$(dirname "$0")/.." && pwd)
. "$root/scripts/openwrt-image.sh"
echo "OpenWrt $version ($image)"
dev=onc-bss-load-$$
work=$(mktemp -d)
failures=0
pass() { printf '  ok    %s\n' "$*"; }
fail() { printf '  FAIL  %s\n' "$*"; failures=$((failures + 1)); }
same() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1: expected [$2], got [$3]"; fi; }
cleanup() { docker rm -f "$dev" >/dev/null 2>&1 || true; rm -rf "$work"; }
trap cleanup EXIT INT TERM
on_device() { docker exec "$dev" sh -c "$1"; }

(cd "$root" && npx ts-node --transpile-only -e '
  const { mt76SurveyCounters } = require("./src/intent/patches/mt76-survey-counters");
  const { writeFileSync } = require("fs");
  for (const f of mt76SurveyCounters.apply({}).files) writeFileSync(process.argv[1] + "/" + f.path.split("/").pop(), f.content);
' "$work")

mkdir -p "$work/step" "$work/live"
# Each reading: active and busy totals (ms) and the frequency.
cat >"$work/step/nl80211.uc" <<'UC'
let n = 0;
const broken = 9989385881765763;
const readings = [
	[1000, broken, 5180], [7000, broken + 600, 5180], [13000, broken + 5280, 5180],
	[19000, broken + 11340, 5180], [25000, 40, 5180], [31000, 640, 5180], [32000, 700, 5200], [38000, 3700, 5200],
	...map([1,2,3,4,5,6,7,8,9,10,11,12], (i) => [38000 + i * 6000, 3700 + i * 90000, 5200]),
	[116000, 1083700 + 3000, 5200],
];
const c = { NL80211_CMD_GET_SURVEY: 50, NLM_F_DUMP: 768 };
export { c as "const" };
export function request() {
	let r = readings[n++];
	return [{ survey_info: { frequency: 5260, time: 5, busy: 5 } }, { survey_info: { frequency: r[2], in_use: true, time: r[0], busy: r[1] } }];
};
UC
cat >"$work/step/ubus.uc" <<'UC'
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
export function run() { for (let i = 0; i < 20; i++) { print("| "); tick(); } print("| stop "); stop(); };
UC
# A radio 20% busy, for the service.
cat >"$work/live/nl80211.uc" <<'UC'
const c = { NL80211_CMD_GET_SURVEY: 50, NLM_F_DUMP: 768 };
export { c as "const" };
export function request() {
	let t = clock(true), ms = t[0] * 1000 + t[1] / 1000000;
	return [{ survey_info: { frequency: 5180, in_use: true, time: ms, busy: 9989385881765763 + ms / 5 } }];
};
UC
cat >"$work/live/hostapd.uc" <<'UC'
import * as ubus from "ubus";
import * as uloop from "uloop";
import { writefile } from "fs";
let elements = "never";
uloop.init();
let bus = ubus.connect();
let object = bus.publish("hostapd.phy1-ap0", {
	get_clients: { call: () => ({ clients: { a: {}, b: {} } }) },
	// As hostapd: emptied, the old beacon stays on air.
	set_vendor_elements: { args: { vendor_elements: "" }, call: (req) => { elements = req.args.vendor_elements; if (elements != "") writefile("/tmp/beacon", elements); return {}; } },
	update_beacon: { call: () => { writefile("/tmp/beacon", elements || "none"); return {}; } },
});
uloop.run();
UC

docker run -d ${platform:+--platform "$platform"} --name "$dev" --privileged "$image" /sbin/init >/dev/null 2>&1
on_device 'n=0; until ubus list >/dev/null 2>&1 || [ $n -ge 60 ]; do sleep 1; n=$((n+1)); done; ubus list >/dev/null'
quiet_kmsg "$dev"
docker cp "$work/." "$dev:/root/t" >/dev/null 2>&1

echo "its sums"
load() { printf '0b050300%s0000' "$1"; }
bad='| '
expected="cleared+refreshed every6000 | $(load 19) | $(load c6) | $(load ff) | | $(load 19) | | $(load 7f) $bad$bad$bad$bad$bad$bad$bad$bad$bad| cleared+refreshed $bad$bad| $(load 7f) | stop cleared+refreshed"
got=$(on_device 'ucode -L /root/t/step /root/t/bss-load 2>&1' | tr -s ' ' | sed 's/ *$//')
same "readings, one after another" "$expected" "$got"

echo "as a service"
# Its counters are the fake's; everything else is the device's own.
on_device 'mkdir -p /usr/libexec/onc; cp /root/t/bss-load /usr/libexec/onc/; cp /root/t/onc-bss-load /etc/init.d/; chmod 755 /usr/libexec/onc/bss-load /etc/init.d/onc-bss-load
  mkdir -p /usr/share/ucode; cp /root/t/live/nl80211.uc /usr/share/ucode/; echo stale > /tmp/beacon
  (ucode /root/t/live/hostapd.uc >/tmp/hostapd.log 2>&1 &); sleep 1; /etc/init.d/onc-bss-load start; sleep 2'
same "a load left from before is cleared at the start" none "$(on_device 'cat /tmp/beacon')"
sleep 6
beacon=$(on_device 'cat /tmp/beacon')
case $beacon in 0b050200330000 | 0b050200320000) pass "advertised: 2 devices, 20% ($beacon)" ;; *) fail "advertised: got [$beacon]" ;; esac
on_device 'kill -9 $(ubus call service list "{\"name\":\"onc-bss-load\"}" | jsonfilter -e "@.*.instances.*.pid"); echo stale > /tmp/beacon; sleep 13'
beacon=$(on_device 'cat /tmp/beacon')
case $beacon in 0b050200??0000) pass "back after a crash" ;; *) fail "back after a crash: got [$beacon]" ;; esac
on_device '/etc/init.d/onc-bss-load stop; sleep 1'
same "gone when stopped" none "$(on_device 'cat /tmp/beacon')"

if [ "$failures" != 0 ]; then
  echo "$failures failed"
  on_device 'cat /tmp/hostapd.log; logread | grep -i ucode | tail -5' || true
  exit 1
fi
echo "all passed"
