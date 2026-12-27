// Wi-Fi, from the access points and the router (unless its Wi-Fi is off):
// each SSID on its bands, with fast roaming between them, and each band's
// radios set as Wi-Fi › Radios says.
// Radios are matched to bands on the device, so a band an access point lacks
// (6 GHz on most) is skipped there; the intent only pins channels per device.
import {
  Feature,
  mainNetwork,
  onBroadcasting,
  onDevice,
  onRadioDevices,
  onRouter,
  onRouterRadios,
  routerBroadcasts,
  serviceWhen,
} from "../fragment";
import { Options, Origin, placeholder, section, SectionMeta, Value } from "../../plan/types";
import { when, When } from "../../plan/when";
import { uniqueNames } from "../names";
import { bandLegal, broadcastBands, pinnedWidth, radios, radioWidth } from "../radios";
import type { Band } from "../radios";
import type { Intent } from "../schema";
import {
  bandSteering,
  betterBy,
  floorForMs,
  moveWithinMs,
  steeredSsids,
  steeringValues,
  takesPart,
} from "./roaming";
import { timezones } from "../system";
import { txpower } from "./constants";

const cellDensity = { off: 0, normal: 1, high: 2, very_high: 3 } as const;

/** OpenWrt's encryption, by security mode; PMF follows (optional in mixed, required in WPA3). */
const encryption = { wpa2: "psk2+ccmp", "wpa2-wpa3": "sae-mixed", wpa3: "sae" } as const;

/**
 * usteer's steering, from Wi-Fi › Roaming, with the values in roaming.ts
 * (which the explainers quote). Nothing moves a device until its signal
 * drops below roam_scan_snr, to somewhere above roam_trigger_snr; aggressiveness is always set, since its default
 * (3: disconnect after the request) would also apply to band moves.
 * roam_kick_delay is also how long a move request stays open, so it must not
 * be 0 while steering.
 */
const steering = ({ steering, prefer_5g }: Intent["wifi"]["roaming"]) => {
  const level = steeringValues[steering];
  const moves = steering === "nudge" || steering === "push";
  return {
    aggressiveness: String(level.aggressiveness),
    signal_diff_threshold: String(betterBy),
    roam_scan_snr: String(level.moveBelow),
    roam_trigger_snr: String(level.targetAtLeast),
    roam_kick_delay: moves || prefer_5g ? String(moveWithinMs) : "0",
    min_snr: String(level.floor),
    ...(level.floor ? { min_snr_kick_delay: String(floorForMs) } : {}),
    band_steering_interval: prefer_5g ? String(bandSteering.forMs) : "0",
    ...(prefer_5g ? { band_steering_min_snr: String(bandSteering.strongerThan) } : {}),
  };
};

// Where each option a patch may amend came from (plan/types.ts' Origin):
// so a patch that changes it badges that setting (src/intent/patches/marks.ts).
/** An SSID's section: the SSID, and the settings its options come from. */
const ssidOrigin = (i: number): Origin => {
  const at = (setting: string) => `wifi.networks.${i}.${setting}`;
  return {
    item: `wifi.networks.${i}`,
    settings: {
      ssid: at("ssid"),
      network: at("network"),
      disabled: at("enabled"),
      hidden: at("hidden"),
      encryption: at("security"),
      isolate: at("isolate_clients"),
      bridge_isolate: at("isolate_clients"),
      ieee80211r: at("roaming.fast"),
      ft_over_ds: at("roaming.fast"),
      proxy_arp: at("proxy_arp"),
    },
  };
};
const sixGhzOrigin = ({ settings, ...origin }: Origin): Origin => ({
  ...origin,
  settings: Object.fromEntries(Object.entries(settings ?? {}).filter(([option]) => option !== "encryption")),
});

/** A band's radio: its settings. */
const radioOrigin = (band: Band): Origin => {
  const at = (setting: string) => `wifi.radios.${band}.${setting}`;
  return {
    item: `wifi.radios.${band}`,
    settings: {
      disabled: at("enabled"),
      htmode: at("width"),
      cell_density: at("cell_density"),
      legacy_rates: at("cell_density"),
      acs_exclude_dfs: at("avoid_radar"),
      txpower: at("power"),
      country: "system.country",
    },
  };
};

/** usteer's options: each from Steering, or from Prefer 5 GHz. */
const steeringOrigin = (roaming: Intent["wifi"]["roaming"]) =>
  Object.fromEntries(
    Object.keys(steering(roaming)).map((option) => [
      option,
      option.startsWith("band_steering") ? "wifi.roaming.prefer_5g" : "wifi.roaming.steering",
    ])
  );

export const wifi: Feature = (intent) => {
  const posixTimezone = timezones[intent.system.timezone];
  const broadcasting = onBroadcasting(intent);
  const ap = (meta: SectionMeta, options: Record<string, Value | undefined>) =>
    section({ ...meta, when: broadcasting }, options);
  const meshBand = intent.wifi.mesh.enabled ? intent.wifi.mesh.band : undefined;
  // The router's Wi-Fi off: its radios written off, not left unconfigured;
  // except the mesh's, where the router is a mesh node (its repeaters' uplink).
  const routerOff = (band: Band): { when: When; options: Options }[] =>
    routerBroadcasts(intent)
      ? []
      : [{ when: meshBand === band ? when.all(onRouter, when.not(when.meshRadio(band))) : onRouter, options: { disabled: true } }];
  const ssidNames = uniqueNames("wifi", intent.wifi.networks, (ssid) => ssid.ssid);

  return {
    packages: [
      {
        when: onRadioDevices,
        // The full wpad, for 802.11r and WPA3; usteer steers clients between
        // APs; proxyArp.ts's service listens with ucode-mod-socket.
        add: ["wpad-mbedtls", "usteer", "luci-app-usteer", "ucode-mod-socket"],
        remove: ["wpad-basic-mbedtls"],
      },
    ],
    services: [
      { when: onRadioDevices, name: "wpad", running: true },
      // Restarted, not reloaded: usteer gives a device its aggressiveness when
      // it first hears it, so after a reload from Push to Nudge those connected
      // were still disconnected (usteer 2026.12.16, in a container).
      { ...serviceWhen(broadcasting, "usteer", steeredSsids(intent).length > 0), restartOnConfig: true, restartAfterRollback: true },
      ...(routerBroadcasts(intent) ? [] : [serviceWhen(onRouterRadios, "usteer", false)]),
    ],
    config: {
      wireless: {
        "wifi-device": radios.map(({ band, name, width }) => {
          const settings = intent.wifi.radios[band];
          // A channel pinned per device, except on the mesh's band (the mesh's own).
          const pinned = intent.hardware.flatMap((device) => {
            // Pinned in the bands Hardware offers it for (no 6 GHz).
            const pins: Partial<Record<Band, { channel?: number | "auto" }>> = device.radios ?? {};
            const channel = meshBand === band ? undefined : pins[band]?.channel;
            if (channel === undefined) return [];
            // As wide as the country allows around that channel.
            const most = Number(radioWidth(intent, band));
            const width = band === "5g" && typeof channel === "number" ? pinnedWidth(intent.system.country, channel, most) : most;
            return [{ when: onDevice(device.name), options: { channel, ...(width < most ? { htmode: placeholder.bestMode(width) } : {}) } as Options }];
          });
          return section(
            { name, when: onRadioDevices, overrides: [...routerOff(band), ...pinned], origin: radioOrigin(band) },
            {
              band,
              // On where the country has channels in the band: hostapd finds none otherwise.
              ...(settings.enabled && bandLegal(intent.system.country, band) ? {} : { disabled: true }),
              // The best the radio can do at this width: Wi-Fi 7, 6, 5 or 4.
              // The mesh's band at most 80 MHz: wider reaches radar channels.
              htmode: placeholder.bestMode(Number(radioWidth(intent, band))),
              // The mesh's band: every node on its channel, pinned or not.
              channel: meshBand === band ? intent.wifi.mesh.channel : "auto",
              cell_density: cellDensity[settings.cell_density],
              // Off: 25.12 has legacy_rates off by default, and with it off
              // level 0 gives the same rates as 1 (hostapd.uc
              // device_cell_density_append); on, 2.4 GHz has 1-11 Mbps back.
              ...(settings.cell_density === "off" ? { legacy_rates: true } : {}),
              // Only an automatic channel: one pinned per device is the device's.
              ...(band === "5g" && settings.avoid_radar ? { acs_exclude_dfs: true } : {}),
              ...(settings.power === "auto" ? {} : { txpower: txpower[settings.power] }),
              country: intent.system.country,
            }
          );
        }),
        "wifi-iface": intent.wifi.networks.flatMap((ssid, i) => {
          const keptBand =
            intent.wifi.mesh.enabled && intent.wifi.mesh.band_reserved ? radios.find((r) => r.band === intent.wifi.mesh.band) : undefined;
          const on = radios.filter(({ band }) => broadcastBands(intent.wifi, ssid).includes(band));
          // Named by the SSID, per radio (the engine adds the radio), so
          // adding or removing another SSID renames none of these.
          const name = ssidNames[i];
          const common = {
            mode: "ap",
            network: ssid.network,
            ssid: ssid.ssid,
            ...(ssid.enabled ? {} : { disabled: true }),
            ...(ssid.hidden ? { hidden: true } : {}),
            key: ssid.password,
            ...(ssid.extra_passwords?.length ? { stations: placeholder.stations(ssid.extra_passwords) } : {}),
            // hostapd's isolation (within one SSID and band), and the
            // bridge's: an isolated port reaches only ports that are not, so
            // the access point's other isolated SSIDs and bands are out of
            // reach too, its uplink to the router not (verified on a Linux
            // bridge: two isolated ports cannot reach each other, both reach
            // the router's).
            ...(ssid.isolate_clients ? { isolate: true, bridge_isolate: true } : {}),
            // OpenWrt isolates with it (hostapd asks for that), but turns
            // hairpin mode on, so devices still reach each other through the
            // bridge; proxyArp.ts has the addresses it answers for.
            ...(ssid.proxy_arp ? { proxy_arp: true } : {}),
            // Roaming: neighbour reports (k, filled in by usteer) and
            // transition management (v) let a client pick the next access
            // point itself; fast handover (r) makes the move seamless.
            // OpenWrt derives the rest: the mobility domain from the SSID,
            // and keys from the password (locally for WPA2, by a shared
            // key-holder for WPA3), the same on every access point; FT over
            // the air.
            ieee80211r: ssid.roaming.fast,
            // Over the air, said rather than left to the default: over the
            // network (DS) trips up some clients.
            ...(ssid.roaming.fast ? { ft_over_ds: false } : {}),
            ieee80211k: takesPart(intent, ssid),
            bss_transition: takesPart(intent, ssid),
            time_advertisement: 2,
            time_zone: posixTimezone,
            // Group key once a day: fewer rekeys, which some clients drop on.
            wpa_group_rekey: 86400,
            // A device that misses a few acknowledgements (power-saving IoT
            // devices, a weak moment) is kept rather than disconnected; one
            // that has really left goes after hostapd's own inactivity check
            // (it polls before dropping), so the client list stays honest.
            disassoc_low_ack: false,
          };
          // The band the mesh keeps: the SSID may still use its other radio
          // where a device has two there (tri-band); with one, none.
          const spare = keptBand && intent.wifi.radios[keptBand.band].enabled && (!ssid.bands || ssid.bands.includes(keptBand.band)) ? keptBand : undefined;
          const spareOn = (sixGhz: boolean) =>
            spare && (spare.band === "6g") === sixGhz ? [placeholder.spareRadios(spare.name)] : [];
          const legacy = [...on.filter(({ band }) => band !== "6g").map((r) => r.name), ...spareOn(false)];
          const sixGhz = [...on.filter(({ band }) => band === "6g").map((r) => r.name), ...spareOn(true)];
          const origin = ssidOrigin(i);
          return [
            ...(legacy.length ? [ap({ name, origin }, { ...common, device: legacy, encryption: encryption[ssid.security] })] : []),
            // 6 GHz allows WPA3 (SAE) only: its encryption no setting's.
            // One password: with more (WPA2's), hostapd takes only theirs.
            ...(sixGhz.length ? [ap({ name, origin: sixGhzOrigin(origin) }, { ...common, stations: undefined, device: sixGhz, encryption: "sae" })] : []),
          ];
        }),
      },
      usteer: {
        usteer: [
          ap({ name: "usteer", origin: { settings: steeringOrigin(intent.wifi.roaming) } }, {
            // Stopped when roaming is Off or no SSID takes part: an empty
            // ssid_list would mean every SSID, not none.
            enabled: steeredSsids(intent).length > 0,
            // Access points share what they see over the main network, so
            // each can give clients a list of its neighbours (802.11k reports,
            // via hostapd). Steering (Wi-Fi › Roaming) adds moving them; never
            // refusing a connection, load balancing or probe games.
            network: mainNetwork(intent).id,
            syslog: "1",
            debug_level: "1",
            assoc_steering: "0",
            probe_steering: "0",
            load_balancing_threshold: "0",
            band_steering_threshold: "0",
            ...steering(intent.wifi.roaming),
            load_kick_enabled: "0",
            min_connect_snr: "0",
            initial_connect_delay: "0",
            // Each device asked every 30 s how well it hears the access point:
            // only listed (connected_clients), nothing is decided by it (2026.12.16).
            link_measurement_interval: "0",
            // Only the SSIDs that give clients neighbour reports.
            ssid_list: steeredSsids(intent).map((ssid) => ssid.ssid),
          }),
        ],
      },
    },
  };
};
