// What a review of the whole app found wrong (2026-12-22), each as it was
// seen: a save lost, a graph's false spike, settings accepted and then not
// working on the router.
import test from "ava";
import { lstatSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "fs";
import { join } from "path";
import { compileIntent } from "../../intent/compile";
import { withoutNetwork } from "../../intent/edits";
import { merge3 } from "../../intent/merge";
import { broadcastBands, radioWidth } from "../../intent/radios";
import { Intent, intentSchema } from "../../intent/schema";
import { nodePlatform } from "../../platforms/node";
import { redactSecretFields } from "../../secrets/redact";
import { uiHandler } from "../../server/app";
import { parseLines } from "../../status/device/internet";
import { observe } from "../../status/events";
import { clientReadingsOf, withSample } from "../../status/history";
import { stateLayout } from "../../store";
import { newPrivateKey, publicKeyOf } from "../../wireguard";
import { parseWgConf } from "../../wireguardConf";
import { sampleIntent } from "../helpers/fixtures";
import { tempDir } from "../helpers/tempDir";

const changed = (change: (i: any) => void) => {
  const intent = sampleIntent() as any;
  change(intent);
  return intent;
};
const saved = (change: (i: any) => void): Intent => intentSchema.parse(changed(change));
const refused = (change: (i: any) => void) =>
  (intentSchema.safeParse(changed(change)).error?.issues ?? []).map((i) => `${i.path.join(".")}: ${i.message}`).join("\n");

test("two saves at once: one is saved, the other told the settings changed", async (t) => {
  const dir = tempDir("two-saves");
  const intentPath = join(dir, "intent.json");
  writeFileSync(intentPath, JSON.stringify(sampleIntent()), { mode: 0o600 });
  // Slow to write, as a router's flash: both would have been checked before either wrote.
  const handle = uiHandler({ intentPath, uiRoot: dir, platform: nodePlatform });
  const version = nodePlatform.sha256(readFileSync(intentPath, "utf8"));
  const put = (name: string) =>
    handle({ method: "PUT", path: "/api/intent", body: JSON.stringify(changed((i) => (i.system.name = name))), headers: { "x-onc": "1", "x-onc-version": version } });
  const lock = stateLayout(intentPath).saveLock;
  mkdirSync(join(lock, ".."), { recursive: true });
  mkdirSync(lock);
  t.is((await put("Held")).status, 409, "another save under way");
  nodePlatform.removeDir(lock);
  const answers = [await put("First"), await put("Second")].map((r) => r.status);
  t.deepEqual(answers, [200, 409]);
  t.is(JSON.parse(readFileSync(intentPath, "utf8")).system.name, "First");
});

test("a settings file that is a link is written where it leads; the link stays", (t) => {
  const dir = tempDir("link");
  const [real, link] = [join(dir, "real.json"), join(dir, "link.json")];
  writeFileSync(real, "old");
  symlinkSync(real, link);
  nodePlatform.writeFileAtomic(link, "new", 0o600);
  t.true(lstatSync(link).isSymbolicLink());
  t.is(readFileSync(real, "utf8"), "new");
});

test("secrets in a list are not printed", (t) => {
  t.notRegex(JSON.stringify(redactSecretFields({ psk: ["made-up-one", "made-up-two"], name: ["kept"] })), /made-up/);
  t.regex(JSON.stringify(redactSecretFields({ psk: ["made-up-one"], name: ["kept"] })), /kept/);
});

test("one item renamed by both, or its type changed by both, is a conflict: neither doubled nor mixed", (t) => {
  const renamed = merge3([{ name: "ap" }], [{ name: "loft" }], [{ name: "attic" }]);
  t.deepEqual(renamed, { value: [{ name: "loft" }], conflicts: [""] });
  t.deepEqual(merge3([{ name: "ap" }], [{ name: "loft" }], [{ name: "ap" }]).conflicts, [], "by one side only");
  const typed = merge3({ type: "a" }, { type: "b", x: 1 }, { type: "c", y: 1 });
  t.deepEqual(typed, { value: { type: "b", x: 1 }, conflicts: [""] });
});

test("a .conf's repeated Address and DNS lines all count", (t) => {
  const conf = parseWgConf(
    ["[Interface]", "PrivateKey = x", "Address = 10.8.0.2/32", "Address = fd00::2/128", "DNS = 10.8.0.1", "DNS = fd00::1", "[Peer]", "PublicKey = y", "AllowedIPs = 0.0.0.0/0", "AllowedIPs = ::/0"].join("\n")
  );
  t.deepEqual([conf.addresses, conf.dns, conf.peer.allowedIps], [["10.8.0.2/32", "fd00::2/128"], ["10.8.0.1", "fd00::1"], ["0.0.0.0/0", "::/0"]]);
});

test("a line whose time mwan3 does not know has not just dropped", (t) => {
  const lines = (online: number | null) => parseLines({ interfaces: { wan: { status: "online", online } } });
  t.deepEqual([lines(null), lines(0), lines(90)], [[{ id: "wan", state: "online" }], [{ id: "wan", state: "online" }], [{ id: "wan", state: "online", since: 90 }]]);
});

test("mwan3 silent for one read: its lines are as they were, not up because their interfaces are", (t) => {
  const connections = (line?: object) => [
    { id: "wan", name: "Fibre", up: true, works: true, inUse: true, ...(line ? { line: { state: "online", since: 900 } } : {}) },
    { id: "wanb", name: "Backup", up: true, works: !line, inUse: false, ...(line ? { line } : {}) },
  ];
  const status = (line?: object) => ({ internet: {}, connections: connections(line) }) as any;
  const down = observe(status({ state: "offline", since: 600 }), 1_000_000);
  const silent = observe(status(), 1_060_000, down);
  t.false(silent.lines.wanb.works);
  t.is(silent.lines.wanb.since, down.lines.wanb.since);
});

test("a client's traffic is taken only between two counts of one kind", (t) => {
  const client = (down: number, over: string) => [{ mac: "aa", state: "online", connection: { kind: "wired" }, traffic: { down, up: 0, over } }] as any;
  const first = clientReadingsOf(client(1_000, "connection"), {}, 0);
  const second = clientReadingsOf(client(90_000_000_000, "month"), first.counts, 10_000);
  t.false("down:aa" in second.readings, "the month's total is not ten seconds' traffic");
  t.is(clientReadingsOf(client(90_000_001_250, "month"), second.counts, 20_000).readings["down:aa"], 1000);
});

test("points from a clock that was ahead do not hold a graph up", (t) => {
  const range = { bucketMs: 1000, keepMs: 1_000_000 };
  const ahead = withSample({}, "x", 900_000, 5, range);
  t.deepEqual(withSample(ahead, "x", 10_000, 7, range).x, [[10_000, 7, 1]]);
});

test("5 GHz is no wider than the country allows, or an automatic channel finds none", (t) => {
  const width = (country: string, wanted = "auto") => radioWidth(saved((i) => ((i.system.country = country), i.hardware.forEach((d: any) => delete d.radios), (i.wifi.radios = { ...i.wifi.radios, "5g": { width: wanted } }))), "5g");
  t.deepEqual(["GU", "WS", "BD", "CH"].map((c) => width(c)), ["20", "40", "80", "80"]);
  t.deepEqual(["GU", "BD", "CH"].map((c) => width(c, "160")), ["20", "80", "160"]);
});

test("a Wi-Fi switched off may wait for a band; one on may not", (t) => {
  const on6 = (enabled: boolean) => (i: any) => (i.wifi.networks[0] = { ...i.wifi.networks[0], enabled, bands: ["6g"] });
  t.is(refused(on6(false)), "");
  t.regex(refused(on6(true)), /broadcast on no band/);
  t.deepEqual(broadcastBands(saved(on6(false)).wifi, { bands: ["6g"] }), []);
});

test("a removed network's DNS server is asked no more", (t) => {
  const at = (n: number, host: number) => (sampleIntent() as any).networks[n].subnet.replace(/\d+\/\d+$/, String(host));
  const upstream = (servers: string[]) => withoutNetwork(saved((i) => (i.dns = { upstream: { type: "custom", servers } })), 1).dns.upstream;
  t.deepEqual(upstream([at(1, 9), "9.9.9.9"]), { type: "custom", servers: ["9.9.9.9"] });
  t.deepEqual(upstream([at(1, 9)]), { type: "provider" }, "none left");
  t.deepEqual(upstream([at(0, 9)]), { type: "custom", servers: [at(0, 9)] }, "another network's stays");
});

test("a network may use a DNS server that a rule lets it reach, by that rule alone", (t) => {
  const main = (sampleIntent() as any).networks[0];
  const server = main.subnet.replace(/\d+\/\d+$/, "53");
  const guest = (sampleIntent() as any).networks[1].id;
  const rules = (...list: object[]) =>
    refused((i) => {
      i.networks[1].dhcp = { ...i.networks[1].dhcp, dns_servers: [server] };
      i.networks[1].access = { ...i.networks[1].access, networks: [] };
      i.firewall = { ...i.firewall, rules: list };
    });
  const allow = { name: "Pi-hole", from: guest, to: main.id, to_addresses: [server], ports: "53", action: "allow" };
  t.is(rules(allow), "");
  t.regex(rules(), /cannot reach/);
  t.regex(rules({ ...allow, protocol: "udp" }), /cannot reach/, "long answers come over TCP");
  t.regex(rules({ ...allow, ports: "80" }), /cannot reach/);
  t.regex(rules({ ...allow, enabled: false }), /cannot reach/);
  t.regex(rules({ name: "No", from: guest, to: "*", action: "block" }, allow), /cannot reach/, "blocked before it");
});

test("ranges and servers that would be asked in the wrong place are refused", (t) => {
  const remote = { enabled: true, private_key: newPrivateKey(), endpoint: "home.example.com" };
  const line = (address: string) => (i: any) => {
    i.vpn = { ...i.vpn, remote_access: { ...i.vpn?.remote_access, ...remote, subnet: "10.99.7.0/24" } };
    i.internet.lines[0] = { id: "wan", name: "Line", type: "static", static: { address, prefix_length: 24, gateway: address.replace(/\d+$/, "1"), dns: ["9.9.9.9"] } };
  };
  t.regex(refused(line("10.99.7.5")), /in remote access.s range/);
  t.is(refused(line("10.99.8.5")), "");
  const around = (i: any) => (line("10.20.30.40")(i), (i.internet.lines[0].static.prefix_length = 8), (i.networks[0].subnet = "192.168.70.0/24"), (i.networks = [i.networks[0]]), (i.wifi.networks = []));
  t.notRegex(refused(around), /remote access/, "a wide range around it still works");
  const dns = (...servers: string[]) => (i: any) => {
    i.vpn = { ...i.vpn, remote_access: { ...i.vpn?.remote_access, ...remote, subnet: "10.99.7.0/24" } };
    i.dns = { upstream: { type: "custom", servers } };
  };
  t.regex(refused(dns("10.99.7.1")), /the router itself/);
  t.regex(refused(dns("0:0:0:0:0:0:0:1")), /the router itself/);
  t.is(refused(dns("2606:4700::1")), "");
  const main = (sampleIntent() as any).networks[0].subnet.replace(/\d+\/\d+$/, "1");
  const pihole = main.replace(/1$/, "7");
  const tunnel = (server: string) => (i: any) =>
    (i.vpn = { ...i.vpn, providers: [{ id: "tun1", name: "P", type: "wireguard", private_key: newPrivateKey(), address: "10.64.0.2/32", dns: [server], peer: { public_key: publicKeyOf(newPrivateKey()), endpoint: "203.0.113.5:51820" } }] });
  t.regex(refused(tunnel(main)), /not be asked through the tunnel/);
  t.is(refused(tunnel("10.64.0.1")), "");
  t.is(refused(tunnel(pihole)), "", "a DNS server of one's own may be meant");
  const openvpn = (i: any) => (i.vpn = { ...i.vpn, providers: [{ id: "tun1", name: "P", type: "openvpn", config: "client\ndev tun\nremote vpn.example.com 1194\n", dns: [main] }] });
  t.regex(refused(openvpn), /not be asked through the tunnel/);
});

test("a linked site's devices are answered by the router's DNS, as its firewall lets them", (t) => {
  const localservice = (i: Intent) => (compileIntent(i).config as any).dhcp.dnsmasq[0].options.localservice;
  t.true(localservice(saved(() => undefined)));
  const site = { id: "s1", name: "Cabin", public_key: publicKeyOf(newPrivateKey()), subnets: ["192.168.77.0/24"] };
  t.false(localservice(saved((i) => (i.vpn = { ...i.vpn, sites: { ...i.vpn?.sites, private_key: newPrivateKey(), peers: [site] } }))));
});
