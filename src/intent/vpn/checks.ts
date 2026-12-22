// The VPN's rules across settings: keys once in use, each id, address and
// port once, ranges (sites', providers') that clash with nothing here, and
// access to networks that exist.
import { vpnZoneIds } from "../access";
import { hostIn, overlaps, rangeOf } from "../addresses";
import type { FeatureModule } from "../feature";
import { gatewayOf } from "../fragment";
import { isPrivateRange } from "./schema";

/** What already listens on the router: WireGuard on one leaves either it or the network without DHCP or DNS. */
const routerUdpPorts: Record<number, string> = {
  53: "DNS",
  67: "DHCP",
  68: "DHCP",
  123: "time",
  546: "DHCPv6",
  547: "DHCPv6",
  1900: "UPnP",
  5053: "encrypted DNS",
  5054: "encrypted DNS",
  5351: "UPnP",
  5353: "mDNS",
};

export const vpnChecks: FeatureModule["check"] = (intent, issue) => {
  const ids = intent.networks.map((n) => n.id);
  const { remote_access: remote, sites, providers } = intent.vpn;
  if (remote.enabled && !remote.private_key) issue(["vpn", "remote_access", "private_key"], "required");
  if (sites.peers.length && !sites.private_key) issue(["vpn", "sites", "private_key"], "required");
  remote.clients.forEach((client, i) => {
    if (remote.clients.slice(0, i).some((c) => c.host === client.host)) {
      issue(["vpn", "remote_access", "clients", i, "host"], "another client has this address");
    }
  });
  const unique = (list: { id: string }[], path: string[]) =>
    list.forEach((item, i) => {
      if (list.slice(0, i).some((o) => o.id === item.id)) issue([...path, i, "id"], `another has the id ${item.id}`);
    });
  unique(providers, ["vpn", "providers"]);
  unique(remote.clients, ["vpn", "remote_access", "clients"]);
  unique(sites.peers, ["vpn", "sites", "peers"]);
  // WireGuard keeps one peer per key: of two, only the last would work.
  const uniqueKeys = (list: { public_key: string }[], path: string[]) =>
    list.forEach((item, i) => {
      if (list.slice(0, i).some((o) => o.public_key === item.public_key)) issue([...path, i, "public_key"], "another has this key: each needs its own");
    });
  uniqueKeys(remote.clients, ["vpn", "remote_access", "clients"]);
  uniqueKeys(sites.peers, ["vpn", "sites", "peers"]);
  const taken = (port: number) => routerUdpPorts[port] && `the router uses UDP ${port} itself (${routerUdpPorts[port]}): another, like 443`;
  const [remoteTaken, sitesTaken] = [remote.enabled && taken(remote.port), sites.peers.length && taken(sites.port)];
  if (remoteTaken) issue(["vpn", "remote_access", "port"], remoteTaken);
  if (sitesTaken) issue(["vpn", "sites", "port"], sitesTaken);
  if (remote.enabled && sites.peers.length && remote.port === sites.port) {
    issue(["vpn", "sites", "port"], "remote access uses this port");
  }
  const clash = remote.enabled && intent.networks.find((n) => overlaps(n.subnet, remote.subnet));
  if (clash) issue(["vpn", "remote_access", "subnet"], `overlaps ${clash.name}'s ${clash.subnet}`);
  const local = [...intent.networks.map((n) => n.subnet), ...(remote.enabled ? [remote.subnet] : [])];
  const own = [...intent.networks.map(gatewayOf), ...(remote.enabled ? [hostIn(remote.subnet, 1)] : [])];
  // A provider's own address among ours: the router would route that range into the tunnel.
  providers.forEach((provider, i) => {
    const range = provider.type === "wireguard" ? rangeOf(provider.address) : undefined;
    const mine = range && local.find((l) => overlaps(l, range));
    if (mine) issue(["vpn", "providers", i, "address"], `${range} overlaps this site's ${mine}`);
    // Its DNS server the router itself: asked here, not through the tunnel.
    // Another device of ours (a Pi-hole) may be meant.
    (provider.dns ?? []).forEach((server) => {
      if (own.includes(server)) issue(["vpn", "providers", i, "dns"], `${server} is this router, so it would not be asked through the tunnel: give your network another range`);
    });
  });
  sites.peers.forEach((site, i) =>
    site.subnets.forEach((range) => {
      const at = ["vpn", "sites", "peers", i, "subnets"];
      // Routed to the site: an internet range would send that traffic there.
      if (!isPrivateRange(range)) return issue(at, `${range} is not a private range`);
      const mine = local.find((l) => overlaps(l, range));
      if (mine) return issue(at, `${range} overlaps this site's ${mine}`);
      const other = sites.peers.slice(0, i).find((p) => p.subnets.some((s) => overlaps(s, range)));
      if (other) issue(at, `${range} overlaps ${other.name}'s`);
    })
  );
  // Remote access's and the sites' access, like a network's: to networks that exist, or the other zone.
  const accessOf = (path: (string | number)[], access: { networks: string[] }, own: string) =>
    access.networks.forEach((id) => {
      if (id === own || (!ids.includes(id) && !vpnZoneIds.includes(id))) issue([...path, "access", "networks"], `no network "${id}"`);
    });
  if (remote.enabled) accessOf(["vpn", "remote_access"], remote.access, "vpn");
  if (sites.peers.length) accessOf(["vpn", "sites"], sites.access, "sites");
};
