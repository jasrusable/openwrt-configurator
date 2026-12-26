import { when } from "../../plan/when";
import { Patch } from "./patch";

export const usteerNudgeRequests: Patch = {
  id: "usteer-nudge-requests",
  title: "Nudge never disconnects on an older usteer",
  required: true,
  why:
    "usteer before May 2026 has no `aggressiveness` option: a move request is always followed by " +
    "a disconnect after roam_kick_delay, so Nudge (ask, never disconnect) would disconnect fading " +
    "devices after 10 s, as Push does, IoT devices included. Its roam check runs whenever " +
    "roam_scan_snr is set (roam_trigger_snr only filters the candidates: policy.c " +
    "usteer_local_node_roam_check), so where Steering is Nudge both are off there: usteer still " +
    "shares neighbour lists, so devices pick the next access point themselves, and never " +
    "disconnects them. 25.12's feeds had such a usteer (2025.10.04) until 2026-12-18, and have " +
    "2026.12.16 since, under every point release: a device keeps the one it was set up with until " +
    "its firmware is upgraded, so its own usteer is asked, not its release.",
  kind: "fix",
  references: [
    { kind: "commit", url: "https://github.com/openwrt/usteer/commit/49ba5f18", note: "policy: steering with levels of aggressiveness (2026-05-19)" },
    { kind: "docs", url: "https://github.com/openwrt/packages/tree/openwrt-25.12/net/usteer", note: "25.12's usteer: 2025.10.04 (1d6524c6), then 2026.12.16 (e6549816) from 2026-12-18" },
  ],
  added: "2026-10-13",
  verified:
    "25.12.5's usteer package as of 2026-10: its init script has no aggressiveness option; usteer 1d6524c6's policy.c: a move request then a kick whenever roam_scan_snr is set; " +
    "e6549816's policy.c: at aggressiveness 1 a request with no kick time; 25.12.0 to 25.12.7's feeds, 2026-12-26: all usteer 2026.12.16",
  dropWhen: "the device has a newer usteer, which a firmware upgrade brings",
  // Wherever usteer runs: a router with Wi-Fi as much as an access point.
  target: {
    releases: { from: "25.12.0", before: "26.0" },
    requires: { when: when.any(when.radio("2g"), when.radio("5g"), when.radio("6g")), note: "has Wi-Fi" },
    fixedBy: { when: when.is("device.usteer_aggressiveness", true), note: "a newer usteer (May 2026 or later)" },
  },
  applies: (intent) => intent.wifi.roaming.steering === "nudge",
  note: "On a device whose usteer is too old to ask without disconnecting, Nudge only shares neighbour lists, for devices to choose themselves, until its firmware is upgraded",
  apply: () => ({ amend: [{ config: "usteer", type: "usteer", options: { roam_scan_snr: "0", roam_trigger_snr: "0" } }] }),
};
