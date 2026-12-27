// The Wi-Fi fixes from the 2026-10-13 research: each patch where it targets
// and nowhere else, the radar setting, the survey's implausible counters, and
// the mesh nodes' releases (src/intent/patches, wifi, status).
import test from "ava";
import { spawnSync } from "child_process";
import { writeFileSync } from "fs";
import { join } from "path";
import { usteerAggressiveness } from "../../deviceProbes";
import { deviceSchemaSchema } from "../../deviceSchema";
import { getOpenWrtState } from "../../engine/getOpenWrtState";
import { availability } from "../../intent/choices";
import { compileIntent } from "../../intent/compile";
import { explainFor } from "../../intent/fields";
import type { Intent } from "../../intent/schema";
import { parseSurvey } from "../../status/actions";
import { attentionOf } from "../../status/views";
import { parseDeviceFacts } from "../../facts/board";
import { firstBootOf, firstBootScript } from "../../firmware/firstBoot";
import { meshInterface } from "../../intent/mesh/constants";
import { pinnedWidth } from "../../intent/radios";
import { intentSchema } from "../../intent/schema";
import { readRepoJson, sampleIntent } from "../helpers/fixtures";
import { tempDir } from "../helpers/tempDir";

const board = (model: string, version: string) => ({
  ...deviceSchemaSchema.parse(readRepoJson("deviceSchemas", `${model}.json`)),
  version,
});

const stateOn = (intent: Intent, hostname: string, model: string, version = "25.12.5", schema = board(model, version)) => {
  const plan = compileIntent(intent);
  return getOpenWrtState({ plan, deviceConfig: plan.devices.find((d) => d.hostname === hostname)!, deviceSchema: schema });
};

type Options = Record<string, unknown>;
const sections = (state: ReturnType<typeof stateOn>, config: string, type: string) =>
  ((state.config as Record<string, Record<string, Options[]>>)[config]?.[type] ?? []) as Options[];
const option = (section: Options, name: string) => (section.options as Options | undefined)?.[name] ?? section[name];

test("fast roaming is held off on 25.12 with WPA3 (the FT key race), kept with WPA2, the setting kept and its explainer saying so", (t) => {
  const intent = sampleIntent();
  t.true(intent.wifi.networks.every((s) => s.roaming.fast && s.security === "wpa2"), "the sample: fast roaming on, WPA2");
  const wpa2 = sections(stateOn(intent, "home-ap-1", "zyxel,nwa50ax-pro"), "wireless", "wifi-iface");
  t.true(wpa2.length > 0 && wpa2.every((s) => [true, 1, "1"].includes(option(s, "ieee80211r") as never)), "WPA2: kept");
  Object.assign(intent.wifi.networks[0], { security: "wpa2-wpa3", extra_passwords: undefined });
  const ifaces = sections(stateOn(intent, "home-ap-1", "zyxel,nwa50ax-pro"), "wireless", "wifi-iface");
  const ssid = intent.wifi.networks[0].ssid;
  t.true(ifaces.filter((s) => option(s, "ssid") === ssid).every((s) => [false, 0, "0"].includes(option(s, "ieee80211r") as never)), "WPA2/WPA3: held off");
  t.regex(explainFor(["wifi", "networks", "0", "roaming", "fast"], intent) ?? "", /Held off with WPA3 on OpenWrt 25\.12.*https:\/\/github\.com\/openwrt\/openwrt\/pull\/26652/);
  t.notRegex(explainFor(["wifi", "networks", "1", "roaming", "fast"], intent) ?? "", /Held off/);
});

test("BSS Load is the app's own only where mt76#1135 was seen, hostapd's then off; elsewhere OpenWrt's default", (t) => {
  const intent = sampleIntent();
  const ours = (model: string) => {
    const state = stateOn(intent, "home-ap-1", model);
    return [...(state.files ?? []).map((f) => f.path), ...(state.services ?? []).map((s) => s.name)].filter((x) => /bss-load/.test(x)).sort();
  };
  t.deepEqual(ours("zyxel,nwa50ax-pro"), ["/etc/init.d/onc-bss-load", "/usr/libexec/onc/bss-load", "onc-bss-load"]);
  t.deepEqual(ours("tplink,archer-c50-v4"), []);
  const zyxel = sections(stateOn(intent, "home-ap-1", "zyxel,nwa50ax-pro"), "wireless", "wifi-iface");
  t.true(zyxel.every((s) => String(option(s, "bss_load_update_period")) === "0" && String(option(s, "chan_util_avg_period")) === "0"));
  const other = sections(stateOn(intent, "home-ap-1", "tplink,archer-c50-v4"), "wireless", "wifi-iface");
  t.true(other.length > 0 && other.every((s) => option(s, "bss_load_update_period") === undefined));
  t.true(other.every((s) => option(s, "max_inactivity") === undefined), "OpenWrt's own inactivity check (it polls before dropping)");
});

test("what one Wi-Fi device broadcasts is passed on once: hairpin mode off on every bridge of a device with Wi-Fi, and nowhere else", (t) => {
  const intent = sampleIntent();
  const bridges = (state: ReturnType<typeof stateOn>) => sections(state, "network", "device").filter((s) => option(s, "type") === "bridge");
  const off = (s: Options) => [false, 0, "0"].includes(option(s, "multicast_to_unicast") as never);
  // One bridge on a DSA board, one a network on a swconfig one.
  for (const model of ["zyxel,nwa50ax-pro", "tplink,archer-c50-v4"]) {
    const found = bridges(stateOn(intent, "home-ap-1", model));
    t.true(found.length > 0 && found.every(off), model);
  }
  const router = sections(stateOn(intent, "home-router", "friendlyarm,nanopi-r6s"), "network", "device");
  t.true(router.length > 0 && router.every((s) => option(s, "multicast_to_unicast") === undefined), "no Wi-Fi, nothing to fix");
  intent.system.patches = { off: ["wifi-duplicate-broadcasts"] };
  t.true(bridges(stateOn(intent, "home-ap-1", "zyxel,nwa50ax-pro")).every((s) => option(s, "multicast_to_unicast") === undefined), "turned off: as OpenWrt has it");
});

test("Nudge on an older usteer never triggers a move-then-disconnect", (t) => {
  const intent = sampleIntent();
  intent.wifi.roaming.steering = "nudge";
  const [usteer] = sections(stateOn(intent, "home-ap-1", "zyxel,nwa50ax-pro"), "usteer", "usteer");
  t.is(String(option(usteer, "roam_trigger_snr")), "0");
  t.regex(explainFor(["wifi", "roaming", "steering"], intent) ?? "", /usteer is too old.*Nudge only shares neighbour lists/);
  intent.wifi.roaming.steering = "push";
  const [pushed] = sections(stateOn(intent, "home-ap-1", "zyxel,nwa50ax-pro"), "usteer", "usteer");
  t.not(String(option(pushed, "roam_trigger_snr")), "0", "Push keeps its trigger");
});

test("the NWA50AX Pro's Ethernet power saving is off, with ethtool installed; no other model", (t) => {
  const intent = sampleIntent();
  const zyxel = stateOn(intent, "home-ap-1", "zyxel,nwa50ax-pro");
  t.true(zyxel.packages.add.includes("ethtool-full"));
  t.true(zyxel.files.some((f) => f.path === "/etc/hotplug.d/net/30-onc-eee-off" && /set-eee eth0 eee off/.test(f.content)));
  const other = stateOn(intent, "home-ap-1", "tplink,archer-c50-v4");
  t.false(other.files.some((f) => f.path.includes("eee-off")));
});

test("Avoid radar channels: 5 GHz only, an automatic channel excluded from DFS", (t) => {
  const intent = sampleIntent();
  intent.wifi.radios["5g"].avoid_radar = true;
  const devices = sections(stateOn(intent, "home-ap-1", "zyxel,nwa50ax-pro"), "wireless", "wifi-device");
  const fives = devices.filter((d) => option(d, "band") === "5g");
  t.true(fives.length > 0 && fives.every((d) => [true, 1, "1"].includes(option(d, "acs_exclude_dfs") as never)));
  t.true(devices.filter((d) => option(d, "band") === "2g").every((d) => option(d, "acs_exclude_dfs") === undefined));
  t.truthy(availability(intent, "wifi.radios.2g.avoid_radar").option(true).unavailable, "2.4 GHz has no radar channels");
  t.falsy(availability(intent, "wifi.radios.5g.avoid_radar").option(true).unavailable);
});

test("a survey's counters that cannot be right (busy over active, or wrapped) read as unknown, not 100% busy", (t) => {
  const survey = parseSurvey("ap", [
    {
      ifname: "phy1-ap0",
      bssid: "02:00:00:00:00:01",
      survey: {
        results: [
          { mhz: 5180, active_time: 1000, busy_time: 250, in_use: true },
          { mhz: 5200, active_time: 1000, busy_time: 5000 },
          { mhz: 5220, active_time: 18446744073709550, busy_time: 300 },
        ],
      },
      scan: { results: [] },
    },
  ]);
  t.deepEqual(
    survey.channels.map((c) => [c.channel, c.busy]),
    [
      [36, 25],
      [40, undefined],
      [44, undefined],
    ]
  );
});

test("the mesh nodes' releases: different ones warned of, and those before batman-adv's fixes", (t) => {
  const intent = sampleIntent();
  intent.wifi.mesh.enabled = true;
  intent.wifi.mesh.band = "5g";
  const facts = Object.fromEntries(
    intent.hardware.map((d, i) => [
      d.name,
      { hostname: d.name, readAt: 0, schema: { ...board("zyxel,nwa50ax-pro", i === 0 ? "25.12.5" : "25.12.4"), radios: [{ name: "radio1", type: "mac80211" as const, band: "5g" as const, mesh: true }] } },
    ])
  );
  const ids = attentionOf({ intent, devices: [], facts }).map((a) => a.id);
  t.true(ids.includes("mesh:releases"));
  t.true(ids.includes("mesh:batman-fixes"));
  const same = Object.fromEntries(Object.entries(facts).map(([k, f]) => [k, { ...f, schema: { ...f.schema, version: "25.12.6" } }]));
  const after = attentionOf({ intent, devices: [], facts: same }).map((a) => a.id);
  t.false(after.includes("mesh:releases"));
  t.false(after.includes("mesh:batman-fixes"));
});

test("an SSID and a password are what hostapd takes: counted in bytes, on one line", (t) => {
  const saves = (change: (i: Intent) => void) => {
    const intent = sampleIntent();
    change(intent);
    return intentSchema.safeParse(intent).success;
  };
  t.true(saves((i) => (i.wifi.networks[0].ssid = "a".repeat(32))));
  t.true(saves((i) => (i.wifi.networks[0].ssid = "Gäste")));
  t.false(saves((i) => (i.wifi.networks[0].ssid = "Gäste-Netz Müller Übergeschoß 12")), "32 characters, 36 bytes");
  t.true(saves((i) => (i.wifi.networks[0].password = "größer-als-8")));
  t.false(saves((i) => (i.wifi.networks[0].password = "ü".repeat(40))));
  t.false(saves((i) => (i.wifi.networks[0].password = "line one\nline two")));
});

test("a pinned 5 GHz channel is as wide as every part of it is allowed", (t) => {
  // Each checked with hostapd on 25.12.6: at 80 MHz the narrower ones never start.
  const widths = (country: string, channels: number[]) => channels.map((c) => pinnedWidth(country, c, 80));
  t.deepEqual(widths("US", [36, 149, 165]), [80, 80, 20]);
  t.deepEqual(widths("CH", [36, 52, 100, 132, 140]), [80, 80, 80, 40, 20]);
  t.is(pinnedWidth("CH", 36, 160), 160);
  const intent = sampleIntent();
  intent.system.country = "CH";
  intent.hardware[1].radios = { "5g": { channel: 140 } };
  const radio = () => sections(stateOn(intent, "home-ap-1", "zyxel,nwa50ax-pro"), "wireless", "wifi-device").find((r) => option(r, "band") === "5g")!;
  t.is(option(radio(), "htmode"), "HE20");
  intent.hardware[1].radios = { "5g": { channel: 36 } };
  t.is(option(radio(), "htmode"), "HE80");
});

test("160 MHz with radar avoided is 80: every wider channel shares radar's", (t) => {
  const intent = sampleIntent();
  Object.assign(intent.wifi.radios["5g"], { width: "160", avoid_radar: true });
  const radio = sections(stateOn(intent, "home-ap-1", "zyxel,nwa50ax-pro"), "wireless", "wifi-device").find((r) => option(r, "band") === "5g")!;
  t.is(option(radio, "htmode"), "HE80");
});

test("6 GHz: only the main password, as WPA3 takes one; off where a country has none", (t) => {
  const intent = sampleIntent();
  intent.wifi.radios["6g"].enabled = true;
  intent.wifi.networks[0].extra_passwords = ["another-password"];
  const aps = () => compileIntent(intent).config.wireless!["wifi-iface"].filter((s) => s.options.ssid === intent.wifi.networks[0].ssid);
  t.deepEqual(aps().map((s) => [s.options.encryption, !!s.options.stations]), [["psk2+ccmp", true], ["sae", false]]);
  const off = () => compileIntent(intent).config.wireless!["wifi-device"].find((s) => s.options.band === "6g")!.options.disabled;
  t.falsy(off());
  intent.system.country = "CN";
  t.true(off());
  t.regex(availability(intent, "wifi.radios.6g.enabled").option(true).unavailable ?? "", /not allowed in CN/);
  t.regex(availability(intent, "system.country").option("JE").unavailable ?? "", /no Wi-Fi rules for JE/);
});

test("the board's compat_version is written back: without it sysupgrade refuses the board's own images", (t) => {
  const facts = parseDeviceFacts({
    board: { system: { compat_version: "2.0" }, network: { lan: { ports: ["eth1", "eth2"] }, wan: { device: "eth0" } } },
    system: { board_name: "ubnt,edgerouter-x", release: { version: "25.12.6" } },
  });
  t.is(facts.compat_version, "2.0");
  const plan = compileIntent(sampleIntent());
  const state = (deviceSchema: typeof facts) => sections(getOpenWrtState({ plan, deviceConfig: plan.devices[0], deviceSchema }) as never, "system", "system")[0];
  t.is(option(state(facts), "compat_version"), "2.0");
  t.is(option(state({ ...facts, compat_version: undefined }), "compat_version"), undefined);
});

test("the script sent to OpenWrt's build server says nobody's name: keys go without their comments", (t) => {
  const intent = sampleIntent();
  intent.system.ssh.authorized_keys = ["ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAbc+/= jane.doe@janes-macbook.example.com", 'command="echo hi",no-pty ssh-rsa AAAAB3Nza jane'];
  const script = firstBootScript(firstBootOf(intent, "access-point"));
  t.true(script.includes("ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAbc+/="));
  t.true(script.includes("ssh-rsa AAAAB3Nza"));
  t.notRegex(script, /jane/);
});

test("Nudge asks fading devices to move where the device's own usteer can ask without disconnecting", (t) => {
  const intent = sampleIntent();
  intent.wifi.roaming = { steering: "nudge", prefer_5g: true };
  const plan = compileIntent(intent);
  const deviceConfig = plan.devices.find((d) => d.hostname === "home-ap-1")!;
  const usteerWith = (usteer_aggressiveness?: boolean) =>
    sections(
      getOpenWrtState({ plan, deviceConfig, deviceSchema: { ...board("zyxel,nwa50ax-pro", "25.12.6"), usteer_aggressiveness } }) as never,
      "usteer",
      "usteer"
    )[0];
  const values = (usteer: ReturnType<typeof usteerWith>) =>
    ["aggressiveness", "roam_scan_snr", "roam_trigger_snr", "min_snr"].map((name) => String(option(usteer, name)));
  t.deepEqual(values(usteerWith(true)), ["1", "-70", "-75", "0"], "asked below -70, to somewhere at -75 or better");
  t.deepEqual(values(usteerWith(false)), ["1", "0", "0", "0"], "it would disconnect them");
  t.deepEqual(values(usteerWith(undefined)), ["1", "0", "0", "0"], "not read: held off");
});

test("usteer is restarted when its settings change, not only reloaded: a reload keeps Push's disconnects for those connected", (t) => {
  const { services } = stateOn(sampleIntent(), "home-ap-1", "zyxel,nwa50ax-pro");
  t.like(services.find((s) => s.name === "usteer"), { restartOnConfig: true, restartAfterRollback: true });
});

test("usteer's own init script says whether it has aggressiveness; none installed yet counts as having it", (t) => {
  const dir = tempDir("usteer-probe");
  const script = join(dir, "usteer");
  const ask = () => {
    const { status } = spawnSync("sh", ["-c", usteerAggressiveness.command.replace(/\/etc\/init\.d\/usteer/g, script)]);
    return usteerAggressiveness.parse({ stdout: "", stderr: "", code: status });
  };
  t.true(ask(), "an apply installs the feed's, which has it");
  writeFileSync(script, "\tfor opt in \\\n\t\tmeasurement_report_timeout \\\n");
  t.false(ask(), "2025.10.04's options");
  writeFileSync(script, "\tfor opt in \\\n\t\taggressiveness measurement_report_timeout \\\n");
  t.true(ask(), "2026.12.16's options");
});

test("Nudge asks and never disconnects on a router with Wi-Fi too", (t) => {
  const intent = sampleIntent();
  intent.wifi.roaming.steering = "nudge";
  const usteer = compileIntent(intent);
  const onRouter = getOpenWrtState({ plan: usteer, deviceConfig: usteer.devices[0], deviceSchema: { ...board("friendlyarm,nanopi-r6s", "25.12.6"), radios: board("zyxel,nwa50ax-pro", "25.12.6").radios } });
  t.is(String(option(sections(onRouter as never, "usteer", "usteer")[0], "roam_scan_snr")), "0");
});

test("proxy ARP is off unless asked for; on, only that SSID has it, an isolated one stays isolated, and the service watches its network's device", (t) => {
  const intent = sampleIntent();
  const of = (change: (intent: Intent) => void, hostname = "home-ap-1", model = "zyxel,nwa50ax-pro") => {
    const changed = structuredClone(intent);
    change(changed);
    const state = stateOn(changed, hostname, model);
    const init = (state.files ?? []).find((f) => f.path === "/etc/init.d/onc-proxy-arp")?.content;
    return {
      devices: init && /command \S+ (.*)/.exec(init)![1].split(" "),
      service: (state.services ?? []).some((s) => s.name === "onc-proxy-arp" && s.running),
      ssids: sections(state, "wireless", "wifi-iface").filter((s) => option(s, "mode") === "ap"),
      packages: state.packages.add,
    };
  };
  const on = (s: Options, name: string) => [true, 1, "1"].includes(option(s, name) as never);

  const off = of(() => {});
  t.true(off.ssids.length > 0 && off.ssids.every((s) => option(s, "proxy_arp") === undefined));
  t.deepEqual([off.devices, off.service], [undefined, false]);
  t.true(off.packages.includes("ucode-mod-socket"), "packages follow the hardware, not the setting");

  // Each network's device, and its router's address, which is never learnt.
  const vlan = (id: string) => {
    const { vlan: tag, subnet } = intent.networks.find((n) => n.id === id)!;
    return `br-lan.${tag ?? 1}=${subnet.replace(/\.0\/24$/, ".1")}`;
  };
  const [main, guest] = intent.wifi.networks;
  const guests = of((i) => Object.assign(i.wifi.networks[1], { proxy_arp: true, isolate_clients: true }));
  const named = (ssid: string) => guests.ssids.filter((s) => option(s, "ssid") === ssid);
  t.true(named(guest.ssid).length > 0 && named(guest.ssid).every((s) => on(s, "proxy_arp")));
  t.true(named(main.ssid).every((s) => option(s, "proxy_arp") === undefined), "the others left as they were");
  // Hairpin mode can come with it: the bridge's own isolation is what keeps guests apart.
  t.true(named(guest.ssid).every((s) => on(s, "isolate") && on(s, "bridge_isolate")));
  t.true(guests.service);
  t.deepEqual(guests.devices, [vlan(guest.network)]);

  const everywhere = (i: Intent) => i.wifi.networks.forEach((w) => (w.proxy_arp = true));
  t.deepEqual(of(everywhere).devices, [...new Set([vlan(main.network), vlan(guest.network)])]);
  // An SSID that is off has nothing to answer for; with none on, no service.
  t.deepEqual(of((i) => { everywhere(i); i.wifi.networks[1].enabled = false; }).devices, [vlan(main.network)]);
  t.false(of((i) => { everywhere(i); i.wifi.networks.forEach((w) => (w.enabled = false)); }).service);
  t.false(of(everywhere, "home-router", "friendlyarm,nanopi-r6s").service, "a router with no Wi-Fi");
});

test("the Wi-Fi's bridge ports are put right after every Wi-Fi setup, whatever the settings, and at once when the fix arrives", (t) => {
  const on = (hostname: string, model: string) => {
    const intent = sampleIntent();
    const { files, services } = stateOn(intent, hostname, model);
    return { files: (files ?? []).filter((f) => f.path.includes("wifi-ports")), service: (services ?? []).find((s) => s.name === "onc-wifi-ports") };
  };
  const { files, service } = on("home-ap-1", "zyxel,nwa50ax-pro");
  const init = files.find((f) => f.path.startsWith("/etc/init.d/"))!;
  t.regex(init.content, /procd_add_raw_trigger "netifd\.wireless\.done" 0 \/etc\/init\.d\/onc-wifi-ports reload/);
  t.is(files.length, 2);
  // Broken JSON is refused by ubus with nothing said, and the port stays in both networks.
  t.true(files.find((f) => f !== init)!.content.includes('remove_device "{\\"name\\":\\"$name\\",\\"link-ext\\":true}"'));
  t.is(init.runAfterReload, "/etc/init.d/onc-wifi-ports restart");
  t.truthy(service);
  t.falsy(service!.running, "no process to look for");
  t.deepEqual(on("home-router", "friendlyarm,nanopi-r6s"), { files: [], service: undefined }, "a router with no Wi-Fi");
});

test("what access points tell each other stays off the SSIDs: usteer's own group and the rule together, wherever usteer runs", (t) => {
  const on = (hostname: string, model: string, change: (intent: Intent) => void = () => {}, schema = board(model, "25.12.5")) => {
    const intent = sampleIntent();
    change(intent);
    const state = stateOn(intent, hostname, model, "25.12.5", schema);
    const [usteer] = sections(state, "usteer", "usteer");
    return {
      ipv6: usteer && option(usteer, "ipv6"),
      measures: usteer && option(usteer, "link_measurement_interval"),
      files: (state.files ?? []).filter((f) => f.path.includes("usteer-off-ssids")),
      service: (state.services ?? []).find((s) => s.name === "onc-usteer-off-ssids"),
      package: state.packages.add.includes("kmod-nft-bridge"),
      include: sections(state, "firewall", "include").some((s) => option(s, "path") === "/usr/libexec/onc/usteer-off-ssids"),
    };
  };
  const ap = on("home-ap-1", "zyxel,nwa50ax-pro");
  t.like(ap, { ipv6: "1", measures: "0", package: true, include: false }, "an access point has no firewall to come back after");
  t.is(ap.files.length, 2);
  t.is(ap.files.find((f) => f.path.startsWith("/etc/init.d/"))!.runAfterReload, "/etc/init.d/onc-usteer-off-ssids start");
  t.falsy(ap.service!.running, "no process to look for");
  // The rule is for phy*: every SSID, and never the mesh's own ports.
  t.regex(ap.files.find((f) => f.path.startsWith("/usr/"))!.content, /oifname "phy\*" ip6 daddr ff02::4150 counter drop/);
  t.false([meshInterface, "bat0", "rescue0"].some((port) => port.startsWith("phy")));

  const withWifi = { ...board("friendlyarm,nanopi-r6s", "25.12.5"), radios: board("zyxel,nwa50ax-pro", "25.12.5").radios };
  t.like(on("home-router", "friendlyarm,nanopi-r6s", undefined, withWifi), { ipv6: "1", package: true, include: true }, "a router with Wi-Fi: back after its firewall starts");
  const none = { ipv6: undefined, files: [], service: undefined, package: false, include: false };
  t.like(on("home-router", "friendlyarm,nanopi-r6s"), none, "no Wi-Fi");
  t.like(on("home-ap-1", "zyxel,nwa50ax-pro", (i) => (i.wifi.roaming.steering = "off")), none, "usteer off");
  t.like(on("home-ap-1", "zyxel,nwa50ax-pro", (i) => (i.system.patches = { off: ["usteer-off-ssids"] })), none, "turned off: neither half");
});
