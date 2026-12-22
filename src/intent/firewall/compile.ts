// The firewall, on the router, derived for fw4: a zone per network (its
// policy from the network's router access) plus WAN, forwardings from each
// network's access, OpenWrt's stock rules, the router's services for
// networks that get only those, then the user's rules in their order, and
// port forwards (DNAT) into the zone of their target's network.
import { anywhere, internet, router, wanZone as wan } from "../access";
import { fw4Ports, portsApply, Rule } from "./schema";
import { covers, isIpv6, networkHolding } from "../addresses";
import { ipv6Interface, networkHasIpv6, tunnelOf } from "../connections";
import { Feature, mainNetwork, onRouter, routerOnly } from "../fragment";
import { named } from "../names";
import { Options, section, Section } from "../../plan/types";
import type { Intent } from "../schema";

/** Sections from their options alone: named and placed by what holds them. */
const sections = (list: Options[]): Section[] => list.map((options) => section({}, options));

/** OpenWrt's stock rules, as a fresh install has them: always on. */
const stockRules = (mainZone: string): Options[] => {
  const icmpv6 = [
    "echo-request",
    "echo-reply",
    "destination-unreachable",
    "packet-too-big",
    "time-exceeded",
    "bad-header",
    "unknown-header-type",
  ];
  return [
    { name: "Allow-DHCP-Renew", src: wan, proto: ["udp"], dest_port: "68", family: "ipv4", target: "ACCEPT" },
    { name: "Allow-Ping", src: wan, proto: ["icmp"], icmp_type: ["echo-request"], family: "ipv4", target: "ACCEPT" },
    { name: "Allow-IGMP", src: wan, proto: ["igmp"], family: "ipv4", target: "ACCEPT" },
    { name: "Allow-DHCPv6", src: wan, proto: ["udp"], dest_port: "546", family: "ipv6", target: "ACCEPT" },
    { name: "Allow-MLD", src: wan, proto: ["icmp"], src_ip: ["fe80::/10"], icmp_type: ["130/0", "131/0", "132/0", "143/0"], family: "ipv6", target: "ACCEPT" },
    {
      name: "Allow-ICMPv6-Input",
      src: wan,
      proto: ["icmp"],
      icmp_type: [...icmpv6, "router-solicitation", "neighbour-solicitation", "router-advertisement", "neighbour-advertisement"],
      limit: "1000/sec",
      family: "ipv6",
      target: "ACCEPT",
    },
    { name: "Allow-ICMPv6-Forward", src: wan, dest: "*", proto: ["icmp"], icmp_type: icmpv6, limit: "1000/sec", family: "ipv6", target: "ACCEPT" },
    { name: "Allow-IPSec-ESP", src: wan, dest: mainZone, proto: ["esp"], target: "ACCEPT" },
    { name: "Allow-ISAKMP", src: wan, dest: mainZone, proto: ["udp"], dest_port: "500", target: "ACCEPT" },
  ];
};

/**
 * What a network that may not use the router otherwise needs from it to
 * work at all: addresses, names, time and IPv6 neighbour discovery.
 */
const serviceRules = (zone: string): Options[] => [
  { name: `Allow-${zone}-DHCP`, src: zone, proto: ["udp"], dest_port: "67", family: "ipv4", target: "ACCEPT" },
  { name: `Allow-${zone}-DHCPv6`, src: zone, proto: ["udp"], dest_port: "547", family: "ipv6", target: "ACCEPT" },
  { name: `Allow-${zone}-DNS`, src: zone, proto: ["tcp", "udp"], dest_port: "53", target: "ACCEPT" },
  { name: `Allow-${zone}-NTP`, src: zone, proto: ["udp"], dest_port: "123", target: "ACCEPT" },
  {
    name: `Allow-${zone}-ICMPv6`,
    src: zone,
    proto: ["icmp"],
    icmp_type: ["router-solicitation", "neighbour-solicitation", "neighbour-advertisement", "echo-request"],
    family: "ipv6",
    target: "ACCEPT",
  },
];

/** A rule's end as an fw4 zone: the internet is WAN; "router" has none. */
const zoneOf = (end: string) => (end === internet ? wan : end);

/**
 * The tunnels a rule to the internet covers beside the lines: a provider's
 * is a zone of its own, and a rule for WAN alone would not be asked there.
 */
const tunnelsTo = (intent: Intent, rule: Rule) =>
  rule.to !== internet ? [] : intent.vpn.providers.filter((t) => intent.networks.some((n) => (rule.from === anywhere || rule.from === n.id) && n.access.via === t.id));

const userRules = (intent: Intent): Options[] =>
  intent.firewall.rules.flatMap((rule, i) => {
    const compiled = userRule(rule);
    const everywhere: Options[] = [compiled, ...tunnelsTo(intent, rule).map((t) => ({ ...compiled, name: `${rule.name} (${t.id})`, dest: t.id }))];
    const macs = blockedMacs(intent, rule, intent.firewall.rules.slice(0, i));
    return [
      ...everywhere,
      ...(macs.length ? everywhere.map(({ src_ip: _, ...r }) => ({ ...r, name: `${r.name} (IPv6)`, src_mac: macs, family: "ipv6" })) : []),
    ];
  });

/**
 * The devices a rule blocks by IPv4 address, by MAC: they have IPv6 addresses
 * too, which that rule does not match, so one blocked from the internet
 * stayed online over IPv6. Known where the address is reserved, the one
 * place that says whose it is. Not for a block of some destinations only:
 * theirs are IPv4 as well. Nor for a device an earlier rule lets do all that
 * this one blocks; one let do some of it does that over IPv4.
 */
const blockedMacs = (intent: Intent, rule: Rule, earlier: Rule[]): string[] => {
  const from = (rule.from_addresses ?? []).filter((a) => !isIpv6(a));
  if (rule.action !== "block" || rule.to_addresses?.length) return [];
  const allows = earlier.filter(
    (r) =>
      r.action === "allow" &&
      r.enabled !== false &&
      !r.to_addresses?.length &&
      // Anywhere is fw4's forwarding: not the router itself, which is its input.
      (r.to === rule.to || (r.to === anywhere && rule.to !== router)) &&
      (r.protocol === "any" || (r.protocol === rule.protocol && (!r.ports || r.ports === rule.ports)))
  );
  return intent.networks
    .filter((n) => (rule.from === anywhere || rule.from === n.id) && networkHasIpv6(intent, n))
    .flatMap((n) =>
      n.dhcp.reservations.filter(
        ({ address }) =>
          from.some((range) => covers(range, address)) &&
          !allows.some((r) => [n.id, anywhere].includes(r.from) && (!r.from_addresses?.length || r.from_addresses.some((range) => covers(range, address))))
      )
    )
    .map((r) => r.mac);
};

const userRule = (rule: Rule): Options => {
  const addresses = [...(rule.from_addresses ?? []), ...(rule.to_addresses ?? [])];
  const family = addresses.length === 0 ? undefined : isIpv6(addresses[0]) ? "ipv6" : "ipv4";
  const protocol = rule.protocol ?? "tcp+udp";
  return {
    name: rule.name,
    ...(rule.enabled === false ? { enabled: false } : {}),
    src: zoneOf(rule.from),
    // To the router is fw4's input: a rule with no destination zone.
    ...(rule.to === router ? {} : { dest: rule.to === anywhere ? "*" : zoneOf(rule.to) }),
    ...(rule.from_addresses?.length ? { src_ip: rule.from_addresses } : {}),
    ...(rule.to_addresses?.length ? { dest_ip: rule.to_addresses } : {}),
    // Kept in the intent for when the protocol is TCP or UDP again.
    ...(rule.ports && portsApply(protocol) ? { dest_port: fw4Ports(rule.ports) } : {}),
    proto: protocol === "tcp+udp" ? ["tcp", "udp"] : protocol === "any" ? ["all"] : [protocol],
    ...(family ? { family } : {}),
    // Blocked from the internet: dropped, so a scan learns nothing. From
    // inside: rejected, so the device gives up at once instead of waiting.
    target: rule.action === "allow" ? "ACCEPT" : rule.from === internet ? "DROP" : "REJECT",
  };
};

/**
 * A forward over IPv6: no NAT, so a rule letting the internet reach the
 * device itself, by how its address ends. fw4 takes a negative prefix length
 * as a mask of the last bits (`ip6 daddr & ::ffff:ffff:ffff:ffff == ::1234`,
 * verified on 25.12.6), so a new prefix from the provider changes nothing.
 */
const ipv6Forwards = (intent: Intent): Options[] =>
  intent.firewall.port_forwards.flatMap((forward) => {
    const target = networkHolding(intent.networks, forward.to.address);
    if (!forward.to.ipv6_ending || !target || !networkHasIpv6(intent, target)) return [];
    return [
      {
        name: `${forward.name} (IPv6)`,
        ...(forward.enabled ? {} : { enabled: false }),
        src: wan,
        dest: target.id,
        dest_ip: [`${forward.to.ipv6_ending}/-64`],
        dest_port: forward.to.port ?? forward.port,
        proto: forward.protocol === "tcp+udp" ? ["tcp", "udp"] : [forward.protocol],
        family: "ipv6",
        target: "ACCEPT",
      },
    ];
  });

export const firewall: Feature = (intent) => {
  const { port_forwards } = intent.firewall;
  const { networks } = intent;
  const main = mainNetwork(intent);
  // The interfaces the internet connection makes (internet/compile.ts).
  const wanInterfaces = intent.internet.lines.flatMap((c, i) =>
    i === 0 && c.ipv6.enabled ? [c.id, ipv6Interface(c)] : [c.id]
  );
  // What has a zone and an access: each network, and remote access's clients
  // and the linked sites when there are any, which networks may reach in turn.
  const areas = [
    ...networks.map((n) => ({ id: n.id, access: n.access })),
    ...(intent.vpn.remote_access.enabled ? [{ id: "vpn", access: intent.vpn.remote_access.access }] : []),
    ...(intent.vpn.sites.peers.length ? [{ id: "sites", access: intent.vpn.sites.access }] : []),
  ];
  // Networks out through a provider's tunnel (their Internet line).
  // Only a network with internet access: the tunnel is a way to the internet.
  const viaTunnel = networks.flatMap((n) => {
    const tunnel = tunnelOf(intent, n);
    return tunnel && n.access.internet ? [{ network: n, tunnel }] : [];
  });

  return {
    // fw4 loads its rules and exits: enabled, with nothing left running.
    services: [{ when: onRouter, name: "firewall" }],
    config: {
      firewall: {
        defaults: routerOnly(
          // As stock: no drop_invalid. It came from the early LuCI-style
          // settings (a switch, then frozen on), with no reason recorded; fw4
          // already drops invalid packets arriving on a masqueraded zone
          // (masq_allow_invalid 0), and the global one also cut flows an mwan3
          // failover moved between lines.
          sections([{ input: "REJECT", output: "ACCEPT", forward: "REJECT", synflood_protect: true }])
        ),
        zone: routerOnly([
          // Each network its own zone, named by its id. Between networks only
          // what forwardings allow; to the router as its access says. Section
          // names are the zone's, so adding or reordering networks never
          // renames another zone (the apply diff would show it all changing).
          ...areas.map((area) =>
            section(
              { name: area.id },
              {
                name: area.id,
                input: area.access.router === "full" ? "ACCEPT" : "REJECT",
                output: "ACCEPT",
                forward: "REJECT",
                network: [area.id],
              }
            )
          ),
          // A provider's tunnel: out like the internet, masqueraded.
          ...intent.vpn.providers.map((tunnel) =>
            section(
              { name: tunnel.id },
              { name: tunnel.id, input: "REJECT", output: "ACCEPT", forward: "REJECT", masq: true, mtu_fix: true, network: [tunnel.id] }
            )
          ),
          section(
            { name: wan },
            { name: wan, input: "REJECT", output: "ACCEPT", forward: "REJECT", masq: true, mtu_fix: true, network: wanInterfaces }
          ),
        ]),
        forwarding: routerOnly(
          [
            ...areas.flatMap((area) => [
              ...(area.access.internet ? [{ src: area.id, dest: wan }] : []),
              // Access to remote access or sites while they are off is kept, not compiled.
              ...area.access.networks.filter((to) => areas.some((a) => a.id === to)).map((to) => ({ src: area.id, dest: to })),
            ]),
            ...viaTunnel.map(({ network, tunnel }) => ({ src: network.id, dest: tunnel.id })),
          ].map((f) => section({ name: `${f.src}_${f.dest}` }, f))
        ),
        // Named by their names: order still matters to fw4, but inserting
        // one renames no other. The user's own come first: fw4 stops at the
        // first match, so after the stock allows a block of ping from the
        // internet, or of a guest's DNS, would never be reached.
        rule: routerOnly(named("rule", sections([
          ...userRules(intent),
          ...ipv6Forwards(intent),
          ...stockRules(main.id),
          ...areas.filter((a) => a.access.router === "services").flatMap((a) => serviceRules(a.id)),
          // WireGuard from the internet: remote access's clients, the sites.
          ...(intent.vpn.remote_access.enabled
            ? [{ name: "Allow-WireGuard", src: wan, proto: ["udp"], dest_port: String(intent.vpn.remote_access.port), target: "ACCEPT" }]
            : []),
          ...(intent.vpn.sites.peers.length
            ? [{ name: "Allow-WireGuard-sites", src: wan, proto: ["udp"], dest_port: String(intent.vpn.sites.port), target: "ACCEPT" }]
            : []),
          // Sharing devices: the router's reflector must hear the network's mDNS.
          ...networks
            .filter((n) => n.share_devices && n.access.router === "services")
            .map((n) => ({
              name: `Allow-${n.id}-mDNS`,
              src: n.id,
              proto: ["udp"],
              dest_port: "5353",
              target: "ACCEPT",
            })),
        ]), (r) => String(r.options.name))),
        redirect: routerOnly(
          named(
            "redirect",
            sections(port_forwards.flatMap((forward) => {
              // None only in a draft being edited, which the UI compiles
              // unchecked (patches/marks.ts): a saved one is refused (checks.ts).
              const target = networkHolding(networks, forward.to.address);
              if (!target) return [];
              // From inside by the public address: from every network that may
              // reach the target's; fw4's own choice is the target's alone.
              const reaching = areas.filter((a) => a.access.networks.includes(target.id)).map((a) => a.id);
              // fw4 takes one source for a redirect, not a list (it skips the whole of it): one each.
              const sources = forward.from_addresses?.length ? forward.from_addresses : [undefined];
              return sources.map((source, i) => ({
                  name: i === 0 ? forward.name : `${forward.name} (${i + 1})`,
                  ...(forward.enabled ? {} : { enabled: false }),
                  target: "DNAT",
                  src: wan,
                  src_dport: forward.port,
                  proto: forward.protocol === "tcp+udp" ? ["tcp", "udp"] : [forward.protocol],
                  ...(source ? { src_ip: source } : {}),
                  dest: target.id,
                  dest_ip: forward.to.address,
                  dest_port: forward.to.port ?? forward.port,
                  family: "ipv4",
                  reflection: forward.reflection,
                  ...(forward.reflection && reaching.length ? { reflection_zone: [target.id, ...reaching] } : {}),
              }));
            })),
            (f) => String(f.options.name)
          )
        ),
      },
    },
  };
};
