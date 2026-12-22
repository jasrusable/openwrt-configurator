// What a radio may be set to, the same for the schema, the compiler and the
// UI's choices: each band's channels, the widths, and the mesh's own.
import { where } from "./places";
import { regdb } from "./wifi/regdb";
import type { Intent } from "./schema";

export const bands = ["2g", "5g", "6g"] as const;

export type Band = (typeof bands)[number];

export const bandLabels: Record<Band, string> = { "2g": "2.4 GHz", "5g": "5 GHz", "6g": "6 GHz" };

const range = (from: number, to: number, step: number) =>
  Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step);

/**
 * The channels a radio can be pinned to, per band (hostapd will not start on
 * another band's). 2.4 GHz stops at 13: 14 is Japan's, 802.11b only.
 */
export const channelsOf: Record<"2g" | "5g", readonly number[]> = {
  "2g": range(1, 13, 1),
  "5g": [...range(36, 64, 4), ...range(100, 144, 4), ...range(149, 177, 4)],
};

/** MHz; "auto" picks the band's usual width. */
export const channelWidths = ["auto", "20", "40", "80", "160"] as const;

/** The VLAN that carries the mesh over cables (wifi.mesh.over_cable): no network may use it. */
export const meshWiredVlan = 4000;

/** The bands a mesh can use, and their channels no radar (DFS) can move it off. */
export const meshBands = ["2g", "5g", "6g"] as const;
export type MeshBand = (typeof meshBands)[number];
export const meshChannels: Record<MeshBand, number[]> = {
  "2g": [1, 6, 11],
  "5g": [36, 40, 44, 48],
  // 6 GHz has no radar channels: its preferred (PSC) ones, which devices scan first.
  "6g": [37, 53, 69, 85],
};

type WifiSettings = Pick<Intent["wifi"], "radios" | "mesh">;

/**
 * The bands an SSID is broadcast on: its own (unset, every band) whose radios
 * are on, less the mesh's when the mesh has it to itself.
 */
export const broadcastBands = (wifi: WifiSettings, ssid: { bands?: readonly Band[] }) =>
  bands.filter(
    (band) =>
      wifi.radios[band].enabled &&
      (!ssid.bands || ssid.bands.includes(band)) &&
      !(wifi.mesh.enabled && wifi.mesh.band_reserved && wifi.mesh.band === band)
  );

/** The radio section the compiler declares for each band, named as OpenWrt names a device's, with its usual width (MHz). */
export const radios: { band: Band; name: string; width: string }[] = [
  { band: "2g", name: "radio0", width: "20" },
  { band: "5g", name: "radio1", width: "80" },
  { band: "6g", name: "radio2", width: "160" },
];

/**
 * The widest a band's radio is set to (MHz): its setting, else the band's
 * usual; on 5 GHz at most what the country allows, and 80 MHz for the mesh's band, or to avoid radar, as
 * every wider channel reaches radar's (hostapd finds none, and the radio
 * stays down). One rule for every node's radio, the router's mesh one included,
 * or the mesh's links would differ by node.
 */
export const radioWidth = (intent: Intent, band: Band) => {
  const settings = intent.wifi.radios[band];
  const usual = radios.find((r) => r.band === band)!.width;
  const width = settings.width === "auto" ? usual : settings.width;
  if (band !== "5g") return width;
  const noRadar = settings.avoid_radar || (intent.wifi.mesh.enabled && intent.wifi.mesh.band === band);
  return String(Math.min(Number(width), widest5g(intent.system.country), noRadar ? 80 : 160));
};

/** Why these Wi-Fi settings may not be: an SSID broadcast now would be on no band. */
export const strandedReason = (intent: Intent, wifi: WifiSettings) => {
  const stranded = intent.wifi.networks.find((w) => w.enabled && broadcastBands(intent.wifi, w).length && !broadcastBands(wifi, w).length);
  return stranded && `“${stranded.ssid || "Unnamed"}” would be broadcast nowhere: give it another band first (${where("ssids")}).`;
};

/** The countries wireless-regdb limits: elsewhere no channel is known to be refused. */
export const regulatedCountries = Object.keys(regdb);

/** A channel's centre frequency (MHz), as OpenWrt's wifi-detect counts them. */
const centreOf = (band: Band, channel: number) =>
  band === "2g" ? (channel === 14 ? 2484 : 2407 + 5 * channel) : band === "5g" ? 5000 + 5 * channel : 5950 + 5 * channel;

/**
 * Whether an access point may use a channel (its 20 MHz) in a country, by
 * wireless-regdb (regdb.ts, generated): the kernel holds hostapd to the same
 * table, so a channel outside it leaves the radio down. A country the table
 * lacks: no limit known.
 */
const channelLegal = (country: string, band: Band, channel: number, width = 20) => {
  const ranges = regdb[country];
  if (!ranges) return true;
  const centre = centreOf(band, channel);
  return ranges.some(([start, end, widest]) => start <= centre - 10 && centre + 10 <= end && width <= widest);
};

/** A band's channels an access point may use somewhere in a country. */
export const bandLegal = (country: string, band: Band) =>
  !regdb[country] || regdb[country].some(([start, end]) => (band === "2g" ? start < 2500 : band === "5g" ? start < 5900 && end > 5000 : end > 5945));

/**
 * The width (MHz) a 5 GHz radio pinned to `channel` can have, up to `most`:
 * the kernel holds every 20 MHz of a wide channel to the country's rules, so
 * 165 is 20 MHz wide in the US, 132 40 in Europe, and all of them 20 in Guam.
 */
export const pinnedWidth = (country: string, channel: number, most: number) => {
  // Wide channels start at fixed places: 36, 52, 100, …, and 149, 165.
  const first = channel >= 149 ? 149 : channel >= 100 ? 100 : 36;
  const fits = (width: number) => {
    const count = width / 20;
    const start = first + Math.floor((channel - first) / 4 / count) * count * 4;
    return Array.from({ length: count }, (_, i) => start + i * 4).every((c) => channelsOf["5g"].includes(c) && channelLegal(country, "5g", c, width));
  };
  return [160, 80, 40].find((width) => width <= most && fits(width)) ?? 20;
};

/** The widest (MHz) any 5 GHz channel can be in a country: wider, and an automatic channel finds none. */
const widest5g = (country: string) => Math.max(20, ...channelsOf["5g"].filter((c) => channelLegal(country, "5g", c)).map((c) => pinnedWidth(country, c, 160)));

/** Why a channel cannot be used in the intent's country, if it cannot. */
export const illegalChannelReason = (country: string, band: Band, channel: number | "auto" | undefined) =>
  typeof channel === "number" && !channelLegal(country, band, channel)
    ? `Channel ${channel} (${bandLabels[band]}) is not allowed in ${country}: the radio would not start.`
    : undefined;
