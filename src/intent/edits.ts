// Edits that span settings, as pure functions of the intent: the UI applies
// them, and the tests check them without a browser.
import { siteSeed } from "./site";
import { networkHolding, prefixOf } from "./addresses";
import { withoutConnection } from "./connections";
import { Intent } from "./schema";

/**
 * An id for a new item, of `candidates`: one nothing in the settings mentions,
 * as a removed item's may still be named (a Wi-Fi left on a network that is
 * gone would join the new one), and picked at random, as two pages adding an
 * item each would pick the same first free one, and a merge take them for one.
 */
export const freshId = (intent: Intent, candidates: string[], random: () => number = Math.random): string | undefined => {
  const text = JSON.stringify(intent);
  const free = candidates.filter((id) => !text.includes(JSON.stringify(id)));
  return free[Math.floor(random() * free.length)];
};

/** Every string in `value`, changed by `change`. */
const mapStrings = (value: unknown, change: (text: string) => string): unknown =>
  typeof value === "string"
    ? change(value)
    : Array.isArray(value)
      ? value.map((item) => mapStrings(item, change))
      : value && typeof value === "object"
        ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapStrings(item, change)]))
        : value;

/**
 * After a network moved from one subnet to another: every address in the old
 * one (reservations, DNS servers handed out, rules, port forwards, local
 * names) moved with it, its last number kept. Unchanged while another network
 * has either subnet, as whose address it is could not be told.
 */
export const withAddressesMoved = (intent: Intent, from: string, to: string): Intent => {
  if (from === to || intent.networks.filter((n) => n.subnet === to).length !== 1 || intent.networks.some((n) => n.subnet === from)) return intent;
  const [old, next] = [prefixOf(from), prefixOf(to)];
  const inOld = new RegExp(`^${old.replace(/\./g, "\\.")}(?=\\.\\d{1,3}(/\\d{1,2})?$)`);
  return mapStrings(intent, (text) => text.replace(inOld, next)) as Intent;
};

/** After adding network `index`: trusted networks (full router access) may reach it, as they reach the rest. */
export const withNetworkAdded = (intent: Intent, index: number): Intent => {
  const id = intent.networks[index].id;
  return {
    ...intent,
    networks: intent.networks.map((network, i) =>
      i !== index && network.access.router === "full" && !network.access.networks.includes(id)
        ? { ...network, access: { ...network.access, networks: [...network.access.networks, id] } }
        : network
    ),
  };
};

/** DHCP settings whose list of DNS servers is empty, without it: the router again. */
const withoutEmpty = ({ dns_servers, ...dhcp }: Intent["networks"][number]["dhcp"]) => (dns_servers?.length ? { ...dhcp, dns_servers } : dhcp);

/**
 * Remove network `index`, and every trace of it: no network reaches it any
 * more, and the rules and port forwards that name it go with it.
 */
export const withoutNetwork = (intent: Intent, index: number): Intent => {
  const removed = intent.networks[index];
  const { id } = removed;
  const left = (servers: string[]) => servers.filter((s) => !networkHolding([removed], s));
  const { upstream } = intent.dns;
  return {
    ...intent,
    // A DNS server on it (a Pi-hole) is gone too: asked still, no name would be found.
    dns:
      upstream.type !== "custom"
        ? intent.dns
        : { ...intent.dns, upstream: left(upstream.servers).length ? { ...upstream, servers: left(upstream.servers) } : { type: "provider" } },
    networks: intent.networks
      .filter((_, i) => i !== index)
      .map((network) => ({
        ...network,
        dhcp: withoutEmpty({ ...network.dhcp, dns_servers: network.dhcp.dns_servers && left(network.dhcp.dns_servers) }),
        access: { ...network.access, networks: network.access.networks.filter((n) => n !== id) },
      })),
    // Remote access and the sites no longer reach it either.
    vpn: {
      ...intent.vpn,
      remote_access: {
        ...intent.vpn.remote_access,
        access: { ...intent.vpn.remote_access.access, networks: intent.vpn.remote_access.access.networks.filter((n) => n !== id) },
      },
      sites: { ...intent.vpn.sites, access: { ...intent.vpn.sites.access, networks: intent.vpn.sites.access.networks.filter((n) => n !== id) } },
    },
    firewall: {
      ...intent.firewall,
      rules: intent.firewall.rules.filter((r) => r.from !== id && r.to !== id),
      port_forwards: intent.firewall.port_forwards.filter((f) => !networkHolding([removed], f.to.address)),
    },
  };
};

/** Networks that kept to `via` (a line or a provider now gone) go back to Automatic, with the others as fallback. */
const releasedFrom = (networks: Intent["networks"], via: string | undefined) =>
  networks.map((network) => {
    if (via === undefined || network.access.via !== via) return network;
    const { via: _, ...access } = network.access;
    return { ...network, access: { ...access, fallback: true } };
  });

/**
 * The networks an edit moves off the line or VPN provider they were kept to:
 * their devices then go out by whichever line is up, so it is said first.
 */
export const releasedBy = (before: Intent, after: Intent): { name: string; from: string }[] =>
  before.networks.flatMap((network) => {
    const { via } = network.access;
    const now = after.networks.find((n) => n.id === network.id);
    if (via === undefined || !now || now.access.via === via) return [];
    const gone = [...before.vpn.providers, ...before.internet.lines].find((x) => x.id === via);
    return [{ name: network.name, from: gone?.name ?? via }];
  });

/** Remove internet line `index`; networks kept to it go back to Automatic. */
export const withoutLine = (intent: Intent, index: number): Intent => ({
  ...intent,
  internet: { ...intent.internet, lines: withoutConnection(intent.internet.lines, index) },
  networks: releasedFrom(intent.networks, intent.internet.lines[index]?.id),
});

/** Remove VPN provider `index`; networks out through it go back to Automatic. */
export const withoutProvider = (intent: Intent, index: number): Intent => ({
  ...intent,
  vpn: { ...intent.vpn, providers: intent.vpn.providers.filter((_, i) => i !== index) },
  networks: releasedFrom(intent.networks, intent.vpn.providers[index]?.id),
});

/**
 * A save that renames the site keeps what its ids grew from: the name it
 * had, unless it already keeps an older one (schema's `site_id`).
 */
export const keepSiteSeed = (saved: Intent, next: Intent): Intent =>
  next.system.site_id !== undefined || saved.system.name === next.system.name
    ? next
    : { ...next, system: { ...next.system, site_id: siteSeed(saved) } };
