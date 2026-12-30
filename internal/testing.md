# Testing

Before a change is done: `npm test`, `npm run typecheck` (tests run without
type checks), and `npm run docs` when a setting or a fix changed. What
touches the apply path, the agent or an SSH client also needs the rig, and
what a page shows is looked at in a browser, on a phone's width too.

`ava` over `src/tests/main/*.test.ts`; shared code in `src/tests/helpers/`
(ava ignores it). All offline. Invariants live in tests; read the test, not
prose:

| Guarded invariant | Test |
|---|---|
| Plan round trip, every generated intent compiles, verifies, no duplicate names | `generative.test.ts` (`ONC_GEN_CASES` for more) |
| Rules have no dead ends; every rule path is a labelled setting | `choices.test.ts`, `uiHistory.test.ts` |
| Explainers match what is compiled | `explain.test.ts` |
| The docs match the code, their examples compile, their links hold | `docs.test.ts` |
| Hardware fitting, DSA and swconfig | `hardware.test.ts`, `hardwareSnapshots.test.ts` |
| Option order on devices | `uciOrder.test.ts` |
| Every apply failure path, one change across devices | `provisionNetwork.test.ts` on `fakeDevice.ts`, virtual clock |
| The agent's verbs under plain `sh` | `agent.test.ts`, `rollback.test.ts` |
| Node and QuickJS agree byte for byte | `qjsParity.test.ts` (fails in CI without `qjs`) |
| No Node outside platforms | `platformBoundary.test.ts` |
| Secrets never printed | `redaction.test.ts`, `resolveSecrets.test.ts` |
| Hostile strings through a real `sh` | `shell.test.ts` |
| Login, CSRF, Host, throttle | `auth.test.ts`, `cgi.test.ts`, `hosts.test.ts`, `server.test.ts`, `api.test.ts` |
| The apply job's life (kill, pid reuse, reboot) | `provisionJob.test.ts` |

- **Refactors:** `npm run equivalence -- [<ref>]` compares every device's
  output for a seeded corpus against a git ref; deliberate changes go in
  `scripts/equivalence.expected.json` (`--expect`).
- **The rig:** `scripts/rig-test.sh` provisions OpenWrt in Docker over every
  SSH client path (`dbclient`, OpenSSH, Node, two devices).
  `ONC_RIG_VERSION` picks the release (25.12.7 by default; CI runs 25.12.0,
  25.12.7 and SNAPSHOT, the snapshot allowed to fail), `ONC_RIG_KEEP=1` keeps
  the containers for a look; the image choice is `scripts/openwrt-image.sh`
  (the arm64 rootfs is labelled `linux/aarch64_generic`: pulled by that
  label, run with no `--platform`).
- **mwan3:** `scripts/mwan3-test.sh` (CI too) runs a router with two lines as
  the app compiles them and drops the main line's pings: mwan3track's real
  log lines (recorded with `RECORD=1` into
  `src/tests/helpers/status/mwan3-failover.txt`, read by `mwan3Log.test.ts`)
  and the IPv6-follows-the-line hook taking `wan6` down and back.
- **BSS Load:** `scripts/bss-load-test.sh` (CI too) runs the NWA50AX Pro's
  load service on a real ucode and procd, with hostapd and the driver's
  counters faked: its sums, and that it is back after a crash and gone on a
  stop. The counters themselves only a real access point shows, and
  differently from one boot to the next: test over several reboots.
- **Proxy ARP:** `scripts/proxy-arp-test.sh` (CI too) runs the address
  service on a real ucode, procd and kernel bridge, its Wi-Fi interfaces
  veth pairs named like them: who is answered for, who still hears the
  question, false claims, an address given up, a band change, a flood, a
  crash and a network restart. Guests staying apart,
  roaming and hostapd's own part need radios: checked by hand in QEMU with
  mac80211_hwsim (2026-12-26, 25.12.7).
- **The Wi-Fi's bridge ports:** `scripts/wifi-ports-test.sh` (CI too) runs the
  script that puts them right (`wifi-ports`) on a real kernel bridge, with a
  faked netifd: its flags, and a port left in its old network.
- **usteer off the SSIDs:** `scripts/usteer-test.sh` (CI too) runs two real
  usteers, each in a container: they hear each other, and none of it goes out
  on a port named as an SSID's is. Containers use the host's kernel: that the
  rule needs `kmod-nft-bridge` was seen on OpenWrt's own, in QEMU.
- **The harness:** `scripts/device-test.sh`, sourced by all five
  above: it boots the device, installs packages (tried again, as the server
  has cut an index short) and a feature's files, and says what passed.
- **Releases and boards:** `patchReleases.test.ts` applies every patch
  through the engine on each side of its release range;
  `swconfigLayout.test.ts` checks a swconfig router's layout against
  OpenWrt's own `config_generate` for the same board.
- **The router UI end to end:** boot `openwrt/rootfs:armsr-armv8-v25.12.6`
  with `docker run -d --privileged … /sbin/init`. Once booted it has no route
  out (netifd moves eth0 into `br-lan`), so fetch `quickjs` and its
  dependencies from an un-booted container (`apk fetch -R quickjs`), copy them
  to `/root` (its `/tmp` is a tmpfs `docker cp` cannot reach) and install with
  `apk add --allow-untrusted --repositories-file /dev/null`; then install the
  bundle, `dist/ui` and `packaging/openwrt/…/onc.cgi` and talk to uhttpd.
- **A page, by hand:** `npm run dev -- <a copy of sampleConfigs/intent.json>`,
  or `scripts/status-preview.ts` for the Status pages. The server looks for
  the devices in the file: use a copy with addresses no network of yours has
  (172.31.250.x), or it may find a real router.
- **The bundle packs the UI last built** (`dist/ui`): `npm run ui:build`
  before `npm run bundle`, or it ships yesterday's.
