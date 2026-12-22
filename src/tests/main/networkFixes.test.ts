// What a review found accepted and then not working on the router (each seen
// in an OpenWrt 25.12.6 container): refused with why, or compiled so it works.
import test from "ava";
import { availability } from "../../intent/choices";
import { compileIntent } from "../../intent/compile";
import { Intent, intentSchema } from "../../intent/schema";
import { newPrivateKey, publicKeyOf } from "../../wireguard";
import { printPlan } from "../../lowLevel/print";
import { sampleIntent } from "../helpers/fixtures";

type Options = Record<string, unknown>;
const sections = (intent: Intent, config: string, type: string): Options[] =>
  ((compileIntent(intent).config as Record<string, Record<string, { options: Options }[]>>)[config]?.[type] ?? []).map((s) => s.options);

/** The sample, changed, as saved: valid, its defaults filled. */
const saved = (change: (i: any) => void): Intent => {
  const intent = sampleIntent() as any;
  change(intent);
  return intentSchema.parse(intent);
};
/** What saving the sample, changed, is refused for. */
const refused = (change: (i: any) => void) => {
  const intent = sampleIntent() as any;
  change(intent);
  return (intentSchema.safeParse(intent).error?.issues ?? []).map((i) => `${i.path.join(".")}: ${i.message}`).join("\n");
};

const provider = () => ({
  id: "tun1",
  name: "Provider",
  type: "wireguard",
  private_key: newPrivateKey(),
  address: "10.64.0.2/32",
  peer: { public_key: publicKeyOf(newPrivateKey()), endpoint: "203.0.113.5:51820" },
});
const guestsThroughProvider = (i: any) => {
  i.vpn = { ...i.vpn, providers: [provider()] };
  i.networks[1].access = { ...i.networks[1].access, internet: true, via: "tun1" };
};
const rule = (more: Options) => ({ name: "Block TV", from: "guest", to: "internet", protocol: "any", action: "block", ...more });

test("a rule to the internet covers a VPN provider's tunnel too, where its network goes out through one", (t) => {
  const dests = (more: Options, change = guestsThroughProvider) =>
    sections(
      saved((i) => {
        change(i);
        i.firewall.rules = [rule(more)];
      }),
      "firewall",
      "rule"
    )
      .filter((r) => String(r.name).startsWith("Block TV"))
      .map((r) => r.dest);
  t.deepEqual(dests({}), ["wan", "tun1"]);
  t.deepEqual(dests({ from: "*" }), ["wan", "tun1"], "anywhere: every tunnel in use");
  t.deepEqual(dests({ from: "lan" }), ["wan"], "a network on the plain line");
  t.deepEqual(dests({ to: "router" }), [undefined]);
  t.deepEqual(dests({}, () => {}), ["wan"], "no provider");
});

test("a forward from several addresses is one redirect each: fw4 skips one with a list", (t) => {
  const redirects = sections(
    saved((i) => {
      i.firewall.port_forwards = [{ name: "Web", protocol: "tcp", port: "8080", to: { address: "10.0.0.20" }, from_addresses: ["198.51.100.7", "203.0.113.0/24"] }];
    }),
    "firewall",
    "redirect"
  );
  t.deepEqual(redirects.map((r) => [r.name, r.src_ip]), [["Web", "198.51.100.7"], ["Web (2)", "203.0.113.0/24"]]);
});

test("a forward by the public address works from every network that may reach the device's", (t) => {
  const zones = (reflection: boolean) =>
    sections(
      saved((i) => {
        i.networks[0].access.networks = ["guest"];
        i.firewall.port_forwards = [
          { name: "Guests' box", protocol: "tcp", port: "8090", to: { address: "10.0.20.20" }, reflection },
          { name: "Main's box", protocol: "tcp", port: "8091", to: { address: "10.0.0.20" }, reflection },
        ];
      }),
      "firewall",
      "redirect"
    ).map((r) => r.reflection_zone);
  t.deepEqual(zones(true), [["guest", "lan"], undefined], "fw4's own (the target's network) where no other reaches it");
  t.deepEqual(zones(false), [undefined, undefined]);
});

test("refused: a port range moved to another, a rule name nftables has no room for", (t) => {
  const forward = (port: string, to?: string) => refused((i) => (i.firewall.port_forwards = [{ name: "Game", protocol: "udp", port, to: { address: "10.0.0.20", port: to } }]));
  t.is(forward("8000-8010"), "");
  t.is(forward("8000-8010", "8000-8010"), "");
  t.is(forward("8000-8010", "9000"), "");
  t.regex(forward("8000-8010", "9000-9010"), /port_forwards\.0\.to\.port: the same range/);
  t.regex(forward("8000", "9000-9010"), /port_forwards\.0\.to\.port: the same range/);
  t.is(refused((i) => (i.firewall.rules = [rule({ name: "a".repeat(64) })])), "");
  t.is(refused((i) => (i.firewall.rules = [rule({ name: "中".repeat(32) })])), "");
  t.regex(refused((i) => (i.firewall.rules = [rule({ name: "中".repeat(41) })])), /rules\.0\.name: too long/);
});

test("refused: names that stop DHCP, or that it reads as something else", (t) => {
  const reserving = (name: string) => refused((i) => (i.networks[0].dhcp.reservations = [{ name, mac: "02:00:00:00:00:01", address: "10.0.0.50" }]));
  t.is(reserving("a".repeat(63)), "");
  t.is(reserving("3d-printer"), "");
  t.regex(reserving("a".repeat(64)), /at most 63/);
  for (const name of ["ignore", "infinite", "3d", "100"]) t.regex(reserving(name), /a word DHCP takes for something else/, name);
});

test("refused: DNS settings under which no name resolves", (t) => {
  const domain = (d: string) => refused((i) => (i.dns.domain = d));
  for (const ok of ["lan", "home.arpa", "home.example.com", "internal"]) t.is(domain(ok), "", ok);
  for (const real of ["dev", "app", "co.uk", "com.au"]) t.regex(domain(real), /the internet's/, real);
  const servers = (...list: string[]) => refused((i) => (i.dns.upstream = { type: "custom", servers: list }));
  t.is(servers("9.9.9.9", "10.0.0.20"), "");
  for (const own of ["10.0.0.1", "127.0.0.1", "::1"]) t.regex(servers("9.9.9.9", own), /dns\.upstream\.servers\.1: the router itself/, own);
  // A Pi-hole the router asks, on a network whose DNS all goes to the router.
  const looped = sampleIntent();
  looped.dns.upstream = { type: "custom", servers: ["10.0.0.20"] };
  t.regex(availability(looped, "networks.0.keep_dns").option(true).unavailable ?? "", /asks 10\.0\.0\.20/);
  t.is(availability(looped, "networks.1.keep_dns").option(true).unavailable, undefined);
});

test("refused: WireGuard on a port the router uses, one key for two, UPnP behind a provider's tunnel", (t) => {
  const client = (id: string, host: number, public_key: string) => ({ id, name: id, public_key, host });
  const remote = (more: Options) => refused((i) => (i.vpn.remote_access = { ...i.vpn.remote_access, enabled: true, private_key: newPrivateKey(), ...more }));
  t.is(remote({ port: 443 }), "");
  t.regex(remote({ port: 53 }), /remote_access\.port: the router uses UDP 53 itself \(DNS\)/);
  const [one, two] = [publicKeyOf(newPrivateKey()), publicKeyOf(newPrivateKey())];
  t.is(remote({ clients: [client("c1", 2, one), client("c2", 3, two)] }), "");
  t.regex(remote({ clients: [client("c1", 2, one), client("c2", 3, one)] }), /clients\.1\.public_key: another has this key/);
  t.regex(
    refused((i) => {
      guestsThroughProvider(i);
      i.networks[0].access.via = "tun1";
      i.internet.upnp = true;
    }),
    /internet\.upnp: Your main network goes out through Provider/
  );
});

test("a device blocked by its reserved IPv4 address is blocked over IPv6 too, by its MAC; an allowed one is not", (t) => {
  const s = sampleIntent();
  const [main] = s.networks;
  const mac = "02:00:00:00:00:50";
  const address = main.subnet.replace(/\.\d+\/\d+$/, ".50");
  const rules = (rule: object) => {
    const intent = intentSchema.parse({
      ...s,
      networks: s.networks.map((n) => (n === main ? { ...n, dhcp: { ...n.dhcp, reservations: [{ name: "tablet", mac, address }] } } : n)),
      firewall: { ...s.firewall, rules: [{ name: "Tablet", from: main.id, to: "internet", from_addresses: [address], protocol: "any", action: "block", ...rule }] },
    });
    return (printPlan(compileIntent(intent)).config as any).firewall.rule.filter((r: any) => String(r.name).startsWith("Tablet"));
  };
  const [ipv4, ipv6, ...more] = rules({});
  t.is(more.length, 0);
  t.like(ipv4, { family: "ipv4", target: "REJECT" });
  t.like(ipv6, { name: "Tablet (IPv6)", family: "ipv6", target: "REJECT", src: main.id });
  t.deepEqual(ipv6.src_mac, [mac]);
  t.is(ipv6.src_ip, undefined);
  for (const range of [address.replace(/50$/, "48/28"), address.replace(/50$/, "50/28"), address.replace(/50$/, "0/24"), "0.0.0.0/0", "8.0.0.0/6"]) {
    const covered = !range.startsWith("8.") || /^(8|9|10|11)\./.test(address);
    t.is(rules({ from_addresses: [range] }).length, covered ? 2 : 1, `a range holding it, however written: ${range}`);
  }
  t.is(rules({ from_addresses: [address.replace(/50$/, "64/28")] }).length, 1, "a range beside it");
  const block = { name: "Tablet", from: main.id, to: "internet", from_addresses: [address.replace(/50$/, "0/24")], protocol: "any", action: "block" };
  const after = (allow: object, blocked: object = {}) => {
    const intent = intentSchema.parse({
      ...s,
      networks: s.networks.map((n) => (n === main ? { ...n, dhcp: { ...n.dhcp, reservations: [{ name: "tablet", mac, address }] } } : n)),
      firewall: { ...s.firewall, rules: [{ ...block, name: "Let it", from_addresses: [address], action: "allow", ...allow }, { ...block, ...blocked }] },
    });
    return (printPlan(compileIntent(intent)).config as any).firewall.rule.filter((r: any) => String(r.name).startsWith("Tablet")).length;
  };
  t.is(after({}), 1, "a device an earlier rule allows keeps its IPv6");
  t.is(after({ protocol: "tcp", ports: "443" }), 2, "one allowed only some of it does that over IPv4");
  t.is(after({ enabled: false }), 2);
  t.is(after({ to: "*" }), 1, "allowed to anywhere");
  t.is(after({ to: "*" }, { to: "router" }), 2, "anywhere is not the router itself");
  t.is(rules({ action: "allow" }).length, 1, "an allowed device gets no more than was asked");
  t.is(rules({ from_addresses: [address.replace(/50$/, "51")] }).length, 1, "nobody's reserved address: nothing says whose it is");
});
