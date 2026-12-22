// What the Wi-Fi settings may be, given the rest: a radio's widths, an
// SSID's bands and passwords, and steering only where there is somewhere to
// steer to.
import type { Choice } from "../feature";
import { where } from "../places";
import { Band, bandLabels, bandLegal, bands, regulatedCountries, strandedReason } from "../radios";
import { routerBroadcasts } from "../fragment";
import { countries } from "../system/countries";
import { steeringLabels } from "./roaming";

export const wifiRules: Choice[] = [
  {
    path: "wifi.radios.*.avoid_radar",
    values: [true],
    unavailable: (intent, [band]) =>
      band !== "5g"
        ? "Only 5 GHz has radar channels."
        : intent.wifi.mesh.enabled && intent.wifi.mesh.band === "5g" && "The mesh keeps 5 GHz on a radar-free channel already.",
    // Harmless where unavailable: nothing is compiled for it.
    refuses: false,
  },
  {
    path: "wifi.radios.*.width",
    values: ["80", "160"],
    unavailable: (_, [band]) => band === "2g" && "2.4 GHz is at most 40 MHz wide.",
  },
  {
    path: "wifi.radios.*.width",
    values: ["160"],
    unavailable: (intent, [band]) =>
      band === "5g" && intent.wifi.radios["5g"].avoid_radar && "Every 160 MHz channel shares radar's: at most 80 MHz with Avoid radar channels on.",
    // Capped at 80 meanwhile (radioWidth).
    refuses: false,
  },
  {
    path: "wifi.radios.*.enabled",
    values: [true],
    unavailable: (intent, [band]) =>
      !bandLegal(intent.system.country, band as Band) && `${bandLabels[band as Band]} Wi-Fi is not allowed in ${intent.system.country}.`,
    // Compiled off.
    refuses: false,
  },
  {
    // The kernel falls back to its world rules, where nothing may start on 5 GHz.
    path: "system.country",
    values: countries.filter((code) => !regulatedCountries.includes(code)),
    unavailable: (_, __, code) =>
      `OpenWrt has no Wi-Fi rules for ${code}: 5 GHz would not start. Pick the country whose rules apply there.`,
    refuses: false,
  },
  {
    // Off would leave an SSID that only uses this band broadcasting nowhere.
    path: "wifi.radios.*.enabled",
    values: [false],
    unavailable: (intent, [band]) =>
      strandedReason(intent, { ...intent.wifi, radios: { ...intent.wifi.radios, [band]: { ...intent.wifi.radios[band], enabled: false } } }),
    // The schema reports an SSID on no band.
    refuses: false,
  },
  {
    path: "wifi.networks.*.bands",
    values: ["2g", "5g", "6g"],
    unavailable: (intent, _, band) =>
      !intent.wifi.radios[band]?.enabled &&
      `${bandLabels[band]} radios are off (${where("radios")}).`,
    // The schema reports an SSID none of whose bands is on.
    refuses: false,
  },
  {
    path: "wifi.networks.*.extra_passwords",
    unavailable: (intent, [i]) =>
      intent.wifi.networks[Number(i)]?.security !== "wpa2" &&
      "Only with WPA2: WPA3 has one password per network.",
  },
  {
    path: "wifi.networks.*.security",
    values: ["wpa2-wpa3", "wpa3"],
    unavailable: (intent, [i]) =>
      !!intent.wifi.networks[Number(i)]?.extra_passwords?.length &&
      "It has more passwords, which only WPA2 allows: remove them first.",
    // The extra passwords' own rule reports it.
    refuses: false,
  },
  {
    // usteer moves devices between access points and between bands on one.
    path: "wifi.roaming.steering",
    values: ["nudge", "push"],
    unavailable: (intent) =>
      intent.hardware.filter((d) => d.role === "access-point").length + (routerBroadcasts(intent) ? 1 : 0) <= 1 &&
      bands.filter((b) => intent.wifi.radios[b]?.enabled).length <= 1 &&
      "One device with Wi-Fi, with one band on: there is nowhere to steer a device to.",
    // Harmless: with nowhere to go, nothing is steered.
    refuses: false,
  },
  {
    // Off stops usteer and turns neighbour lists off on every SSID.
    path: "wifi.networks.*.roaming.assisted",
    unavailable: (intent) =>
      intent.wifi.roaming?.steering === "off" &&
      `Steering is ${steeringLabels.off} (${where("roaming")}): no SSID gives neighbour lists.`,
    // Ignored meanwhile, and kept for when steering is back on.
    refuses: false,
  },
  {
    path: "wifi.roaming.prefer_5g",
    values: [true],
    unavailable: (intent) =>
      (intent.wifi.roaming?.steering === "off" && `Steering is ${steeringLabels.off}: usteer, which moves devices between bands, is stopped.`) ||
      !(intent.wifi.radios["2g"]?.enabled && (intent.wifi.radios["5g"]?.enabled || intent.wifi.radios["6g"]?.enabled)) &&
      `Needs 2.4 GHz and a faster band on (${where("radios")}).`,
    refuses: false,
  },
];
