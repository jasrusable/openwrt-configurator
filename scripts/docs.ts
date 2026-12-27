// The reference pages made from the code, so they cannot fall behind it:
// docs/configuration.md (every setting: intentShape's types, limits and
// defaults, fields.ts's words) and docs/fixes.md (src/intent/patches).
//   npm run docs        writes both
// docs.test.ts fails while a committed page differs from what this makes, a
// setting or a fix has no words, or an example does not compile.
import { writeFileSync } from "fs";
import { join } from "path";
import { z } from "zod";
import { compileIntent } from "../src/intent/compile";
import { fieldInfo } from "../src/intent/fields";
import { patches } from "../src/intent/patches";
import { targetParts } from "../src/intent/patches/patch";
import { meshChannels } from "../src/intent/radios";
import { intentSchema, intentShape } from "../src/intent/schema";

type Row = { path: string[]; value: string; fallback: string; only?: string };

/** Words for a file's reader where the UI's do not fit (they speak of its pages) or there are none; `value` where the type says too little. */
const notes: Record<string, { text?: string; value?: string; required?: true }> = {
  "system.name": { text: "Your network's name." },
  "system.site_id": { text: "What the network's derived ids and private IPv6 range come from. Defaults to `name`; set it to the old name if you rename the network, so they don't change." },
  "system.timezone": { value: "an IANA zone, like `Europe/Zurich`", text: "The devices' time zone." },
  "system.country": { value: "a two-letter code, like `CH`" },
  "system.app_login.key": { text: "Path of the SSH private key to log in to devices with, or of a `.pub` whose private half an SSH agent holds." },
  "system.app_login.password": { required: true, text: "Root's password, set on every device by each apply. Also used to log in over SSH." },
  "system.ssh.authorized_keys": { value: "list of public keys, like `ssh-ed25519 AAAA… you@computer`", text: "Public keys that may log in as root, installed on every device." },
  "system.ssh.password_login": { text: "Whether root may log in over SSH with a password. Turning it off needs an authorized key." },
  "system.patches.off": { value: "list of ids", text: "Ids of [fixes](fixes.md) to turn off." },
  "system.firmware.release": { value: "`\"stable\"`, a series like `\"25.12\"`, or a release like `\"25.12.5\"`", text: "What `--upgrade` moves devices to: the latest OpenWrt, the latest of a series, or one release. Unset: the latest 25.12." },
  "hardware.*.name": { text: "Its hostname. Access points are also found by it, as `<name>.<dns.domain>`." },
  "hardware.*.role": { text: "Exactly one device is the router." },
  "hardware.*.location": { text: "Where it is, for you. Shown in LuCI." },
  "hardware.*.uplink": { text: "How an access point reaches the network. Set up the first time over a cable." },
  "hardware.*.wifi": { text: "Router only: whether it broadcasts Wi-Fi too, where it has radios." },
  "hardware.*.radios.2g.channel": { value: "`\"auto\"` or 1–13", text: "Pin its 2.4 GHz channel. It must be legal in your country." },
  "hardware.*.radios.5g.channel": { value: "`\"auto\"` or a channel, like `36`", text: "Pin its 5 GHz channel. It must be legal in your country." },
  "hardware.*.firmware": { value: "`\"hold\"`, or a release like `\"25.12.5\"`", text: "Never upgrade it, or pin it to one release. Unset, it follows `system.firmware`." },
  "hardware.*.extra_packages": { value: "list of package names, like `[\"kmod-usb-net-rtl8152\"]`", text: "Drivers and tools for this device, installed beside what its role needs. A package's own `/etc/config` settings are not kept. One you take off the list stays installed until the next firmware upgrade." },
  "internet.lines.*.id": { text: "`wan` for the first line, then `wanb`, `wanc`…" },
  "internet.lines.*.name": { text: "What you call it." },
  "internet.lines.*.port": { text: "The router port it plugs into. Unset, the one marked WAN." },
  "internet.lines.*.type": { text: "How the router gets its internet address." },
  "internet.lines.*.pppoe.username": { text: "From your provider." },
  "internet.lines.*.pppoe.password": { text: "From your provider." },
  "internet.lines.*.static.address": { text: "The router's address on the line." },
  "internet.lines.*.static.prefix_length": { text: "The subnet's size: `24` is 255.255.255.0." },
  "internet.lines.*.static.gateway": { text: "The provider's router, in the same subnet." },
  "internet.lines.*.static.dns": { text: "Needed while `dns.upstream` is `provider`." },
  "internet.lines.*.ipv6.enabled": { text: "Ask the provider for IPv6. Only the first line's is used." },
  "internet.lines.*.shaping.down_mbps": { text: "The line's download speed, in Mbit/s. Setting `shaping` keeps calls and games smooth under load." },
  "internet.lines.*.shaping.up_mbps": { text: "The line's upload speed, in Mbit/s." },
  "internet.lines.*.failover.weight": { text: "With `balance`: its share of new connections, against the others'." },
  "internet.use_lines.mode": { text: "With several lines: use the next when one fails, or share traffic between them." },
  "internet.use_lines.sticky_per_device": { text: "With `balance`: keep each device on one line." },
  "internet.dynamic_dns.provider": { text: "Setting `dynamic_dns` keeps a name pointing at your internet address." },
  "internet.dynamic_dns.hostname": { text: "The name to keep up to date." },
  "internet.dynamic_dns.token": { text: "The provider's API token." },
  "internet.dynamic_dns.zone": { text: "Cloudflare only: the zone the name is in. Unset, the name's last two parts." },
  "networks.*.id": { value: "up to 10 lowercase letters and digits", text: "Permanent: other settings refer to the network by it." },
  "networks.*.name": { text: "What you call it." },
  "networks.*.vlan": { text: "Its VLAN. Leave it out for the main network: exactly one network has none." },
  "networks.*.subnet": { text: "Its addresses. The router takes the first." },
  "networks.*.ipv6": { text: "Give its devices IPv6, when the internet line has it." },
  "networks.*.dhcp.pool_size": { text: "How many addresses DHCP hands out, counted down from .254." },
  "networks.*.dhcp.lease": { text: "How long a device keeps its address before renewing it." },
  "networks.*.dhcp.dns_servers": { text: "DNS servers devices are told to use instead of the router, like a Pi-hole." },
  "networks.*.dhcp.reservations.*.name": { text: "The device's name in DNS: `<name>.<dns.domain>`." },
  "networks.*.dhcp.reservations.*.mac": { text: "Its MAC address, lowercase." },
  "networks.*.dhcp.reservations.*.address": { text: "The address it always gets, inside the subnet.", value: "an IPv4 address" },
  "networks.*.access.internet": { text: "Whether its devices can reach the internet." },
  "networks.*.access.networks": { value: "list of network ids", text: "The networks its devices may connect to. `vpn` and `sites` mean remote access clients and linked sites." },
  "networks.*.access.router": { text: "`services`: only DHCP, DNS and time. `full`: also the admin pages and SSH." },
  "networks.*.access.via": { value: "an id, like `wanb` or `tun1`", text: "Id of the internet line or VPN provider its devices go out through. A VPN provider that is down means no internet." },
  "networks.*.access.fallback": { text: "With `via` a line: use the others while it is down." },
  "wifi.networks.*.ssid": { text: "The name people see." },
  "wifi.networks.*.password": { value: "8–63 characters", text: "Its password." },
  "wifi.networks.*.extra_passwords": { value: "list, each 8–63 characters", text: "More passwords for it, like one per person. WPA2 only." },
  "wifi.networks.*.network": { value: "a network's id", text: "Id of the network its devices join." },
  "wifi.networks.*.enabled": { text: "`false` keeps it in the file without broadcasting it." },
  "wifi.networks.*.bands": { text: "Where it is broadcast. Unset, on every band that is on." },
  "wifi.networks.*.security": { text: "`wpa2-wpa3` lets older devices still join. 6 GHz is always WPA3." },
  "wifi.networks.*.proxy_arp": { text: "Access points answer ARP for its devices, so sleeping ones are woken less. For hundreds of devices or a busy guest network; a home gains little." },
  "wifi.networks.*.roaming.fast": { text: "Move between access points without a pause (802.11r). Turn it off if an old device can't join." },
  "wifi.networks.*.roaming.assisted": { text: "Tell devices about better access points (802.11k/v)." },
  "wifi.radios.<band>.enabled": { text: "Whether the band is used. 6 GHz needs WPA3." },
  "wifi.radios.<band>.width": { text: "Channel width in MHz. Wider is faster, but overlaps neighbours more." },
  "wifi.radios.<band>.power": { text: "Transmit power. `auto` is the most your country allows." },
  "wifi.radios.<band>.cell_density": { text: "Higher drops slow, distant devices sooner." },
  "wifi.radios.<band>.airtime": { text: "What the radio's queues favour: quick responses, balance, or speed." },
  "wifi.radios.<band>.avoid_radar": { text: "5 GHz: never pick a channel shared with radar, which takes a minute or more to start." },
  "wifi.roaming.steering": { text: "How firmly devices are moved to a better access point: not at all, told about it, asked to move, or disconnected." },
  "wifi.mesh.enabled": { text: "Link access points over Wi-Fi, so they need only power." },
  "wifi.mesh.key": { value: "8–63 characters", text: "Required once the mesh is on. Every access point gets it." },
  "wifi.mesh.channel": { value: `2.4 GHz: ${meshChannels["2g"].join(", ")}; 5 GHz: ${meshChannels["5g"].join(", ")}; 6 GHz: ${meshChannels["6g"].join(", ")}`, text: "The one channel the mesh uses." },
  "firewall.rules.*.name": { text: "What you call it." },
  "firewall.rules.*.enabled": { text: "`false` keeps it in the file, unused." },
  "firewall.rules.*.from": { value: "a network's id, `\"internet\"` or `\"*\"`", text: "Where the traffic comes from." },
  "firewall.rules.*.to": { value: "a network's id, `\"router\"`, `\"internet\"` or `\"*\"`", text: "Where it goes." },
  "firewall.rules.*.from_addresses": { text: "Only from these addresses or ranges." },
  "firewall.rules.*.to_addresses": { text: "Only to these addresses or ranges." },
  "firewall.rules.*.protocol": { text: "Which traffic it matches." },
  "firewall.rules.*.ports": { text: "The ports it goes to. Unset, every port." },
  "firewall.rules.*.action": { text: "What to do with it." },
  "firewall.port_forwards.*.name": { text: "What you call it." },
  "firewall.port_forwards.*.enabled": { text: "`false` keeps it in the file, unused." },
  "firewall.port_forwards.*.protocol": { text: "Which traffic to forward." },
  "firewall.port_forwards.*.port": { text: "The port or range on the internet side." },
  "firewall.port_forwards.*.to.address": { text: "The device it goes to. Give that device a reservation." },
  "firewall.port_forwards.*.to.port": { text: "The device's port. Unset, the same one." },
  "firewall.port_forwards.*.to.ipv6_ending": { value: "text, like `::1234`", text: "How the device's IPv6 address ends. Set, it is reachable over IPv6 too, on its own port. Pick an ending the device keeps, not a temporary address's." },
  "firewall.port_forwards.*.from_addresses": { text: "Only from these IPv4 addresses. Unset, from anywhere. Not with `to.ipv6_ending`." },
  "firewall.port_forwards.*.reflection": { text: "Also works from inside, at your public address." },
  "vpn.remote_access.enabled": { text: "Let phones and laptops reach home from anywhere, over WireGuard." },
  "vpn.remote_access.private_key": { text: "The router's key, from `wg genkey`. Required once it is on." },
  "vpn.remote_access.subnet": { text: "The clients' own range, used by no network." },
  "vpn.remote_access.endpoint": { text: "Where clients connect. Unset, your dynamic DNS name." },
  "vpn.remote_access.access.internet": { text: "Whether clients can reach the internet through home." },
  "vpn.remote_access.access.networks": { value: "list of network ids", text: "The networks clients may reach." },
  "vpn.remote_access.access.router": { text: "As for a network." },
  "vpn.remote_access.clients.*.id": { text: "`c1`, `c2`…" },
  "vpn.remote_access.clients.*.name": { text: "What you call it." },
  "vpn.remote_access.clients.*.public_key": { text: "The client's public key. Its private one stays on the device." },
  "vpn.remote_access.clients.*.preshared_key": { text: "Optional, from `wg genpsk`: the same one in the client's file. The web UI makes one for each new client." },
  "vpn.remote_access.clients.*.host": { text: "Its address in the range: `2` is 10.0.99.2." },
  "vpn.remote_access.clients.*.route": { text: "Send only home's traffic through home, or everything." },
  "vpn.sites.private_key": { text: "This site's key, from `wg genkey`. Required once a site is linked." },
  "vpn.sites.access.internet": { text: "Whether linked sites can reach the internet through here." },
  "vpn.sites.access.networks": { value: "list of network ids", text: "The networks linked sites may reach." },
  "vpn.sites.access.router": { text: "As for a network." },
  "vpn.sites.peers.*.id": { text: "`s1`, `s2`…" },
  "vpn.sites.peers.*.name": { text: "What you call it." },
  "vpn.sites.peers.*.public_key": { text: "The other site's public key." },
  "vpn.sites.peers.*.endpoint": { text: "Where the other site is. Unset, it connects to this one." },
  "vpn.sites.peers.*.subnets": { text: "The private ranges behind it, overlapping none of yours." },
  "vpn.providers.*.id": { text: "`tun1`, `tun2`… A network goes out through it with `access.via`." },
  "vpn.providers.*.name": { text: "What you call it." },
  "vpn.providers.*.private_key": { text: "`PrivateKey` in the provider's `.conf`." },
  "vpn.providers.*.address": { text: "`Address` in the `.conf`." },
  "vpn.providers.*.dns": { text: "The provider's DNS servers, for networks that go out through it." },
  "vpn.providers.*.mtu": { text: "`MTU` in the `.conf`, if it has one." },
  "vpn.providers.*.peer.public_key": { text: "`PublicKey` in the `.conf`." },
  "vpn.providers.*.peer.preshared_key": { text: "`PresharedKey` in the `.conf`, if it has one." },
  "vpn.providers.*.peer.endpoint": { text: "`Endpoint` in the `.conf`." },
  "vpn.providers.*.config": { value: "text", text: "The provider's whole `.ovpn` file, as text." },
  "vpn.providers.*.username": { text: "If the provider gives you one." },
  "vpn.providers.*.password": { text: "If the provider gives you one." },
  "dns.domain": { text: "Local names end in this: `<name>.lan`. Never a real internet domain ending." },
  "dns.upstream.type": { text: "Where names are looked up: your internet provider, over encrypted DNS (DoH), or servers you choose." },
  "dns.upstream.provider": { text: "Who answers encrypted lookups." },
  "dns.upstream.fallback": { text: "Asked only while the provider doesn't answer. Unset, Cloudflare, or Google when Cloudflare is the provider." },
  "dns.upstream.servers": { text: "The servers to ask." },
  "dns.hosts.*.name": { text: "A name of your own: `<name>.<dns.domain>`." },
  "dns.hosts.*.address": { value: "an IP address", text: "The address it answers with." },
};

type Group = { title: string; at: string; intro: string; example?: unknown };

/** The page's sections in order: each setting goes to the one whose path starts it most closely. */
const groups: Group[] = [
  {
    title: "system",
    at: "system",
    intro: "The network as a whole, and who logs in to its devices.",
    example: { name: "Home", country: "CH", timezone: "Europe/Zurich", app_login: { key: "~/.ssh/id_ed25519", password: "a-root-password" } },
  },
  {
    title: "hardware",
    at: "hardware.*",
    intro: "A list of your devices. Models, ports and radios are read from them, so they don't go here.",
    example: [
      { name: "router", role: "router" },
      { name: "office", role: "access-point", radios: { "5g": { channel: 36 } } },
    ],
  },
  {
    title: "internet",
    at: "internet",
    intro: "Your internet lines, in order: the first is the main one.",
    example: { lines: [{ id: "wan", name: "Fibre", type: "pppoe", pppoe: { username: "me@provider", password: "a-password" } }] },
  },
  {
    title: "networks",
    at: "networks.*",
    intro: "A list of your networks. One is the main network, with no `vlan`.",
    example: [
      { id: "lan", name: "Main", subnet: "192.168.1.0/24", access: { router: "full", networks: ["iot"] } },
      {
        id: "iot",
        name: "Smart home",
        vlan: 30,
        subnet: "192.168.30.0/24",
        access: { internet: false },
        dhcp: { reservations: [{ name: "printer", mac: "aa:bb:cc:dd:ee:ff", address: "192.168.30.20" }] },
      },
    ],
  },
  {
    title: "wifi.networks",
    at: "wifi.networks.*",
    intro: "A list of your Wi-Fi networks (SSIDs), broadcast by every device with Wi-Fi.",
    example: [{ ssid: "Home", network: "lan", password: "a-wifi-password", security: "wpa2-wpa3" }],
  },
  { title: "wifi.radios", at: "wifi.radios", intro: "Each band's radios on every device. `<band>` is `2g`, `5g` or `6g`.", example: { "5g": { width: "80", avoid_radar: true } } },
  { title: "wifi.roaming", at: "wifi.roaming", intro: "How access points move devices between them." },
  { title: "wifi.mesh", at: "wifi.mesh", intro: "Access points linked over Wi-Fi. Experimental.", example: { enabled: true, band: "5g", channel: 36, key: "a-mesh-password" } },
  {
    title: "firewall.rules",
    at: "firewall.rules.*",
    intro: "Exceptions to what each network's `access` allows, checked in order.",
    example: [{ name: "Guests may print", from: "guest", to: "lan", to_addresses: ["192.168.1.20"], protocol: "tcp", ports: "631 9100", action: "allow" }],
  },
  {
    title: "firewall.port_forwards",
    at: "firewall.port_forwards.*",
    intro: "Ports opened to the internet and passed to a device.",
    example: [{ name: "Game server", protocol: "udp", port: "27015", to: { address: "192.168.1.50" } }],
  },
  { title: "vpn.remote_access", at: "vpn.remote_access", intro: "Reach home from anywhere, over WireGuard. The web UI makes the keys and a QR code for each client. Experimental." },
  { title: "vpn.sites", at: "vpn.sites", intro: "Link other sites over WireGuard, so each reaches the other's networks. Experimental." },
  { title: "vpn.providers", at: "vpn.providers.*", intro: "A list of VPN providers (Mullvad, Proton…) a network can go out through, with `access.via`. Experimental." },
  { title: "dns", at: "dns", intro: "Where names are looked up, and names of your own.", example: { upstream: { type: "encrypted", provider: "cloudflare" }, hosts: [{ name: "nas", address: "192.168.1.20" }] } },
];

/** The least a file needs. Each example is put in it and compiled; the page shows it whole. */
const minimal = {
  schema: 1,
  system: { name: "Home", country: "CH", timezone: "Europe/Zurich", app_login: { password: "a-root-password" } },
  hardware: [{ name: "router", role: "router" }],
  internet: { lines: [{ id: "wan", name: "Internet", type: "dhcp" }] },
  networks: [{ id: "lan", name: "Main", subnet: "192.168.1.0/24", access: { router: "full" } }],
  wifi: { networks: [] },
  firewall: {},
  vpn: {},
  dns: {},
};

const code = (value: unknown) => `\`${JSON.stringify(value)}\``;

/** A schema without its wrappers, and the default one gave. */
const unwrap = (type: z.ZodTypeAny): { type: z.ZodTypeAny; optional: boolean; fallback?: unknown } => {
  if (type instanceof z.ZodDefault) return { ...unwrap(type._def.innerType), fallback: type._def.defaultValue() };
  if (type instanceof z.ZodOptional) return { ...unwrap(type.unwrap()), optional: true };
  if (type instanceof z.ZodEffects) return unwrap(type.innerType());
  return { type, optional: false };
};

/** What a text must be, in its schema's own words: what it says of one that cannot be right. */
const textValue = (type: z.ZodTypeAny) => {
  const said = type.safeParse("\u0000!");
  const message = said.success ? undefined : said.error.issues[0].message;
  const max = unwrap(type).type instanceof z.ZodString ? (unwrap(type).type as z.ZodString).maxLength : null;
  return message && message !== "required" ? message : max ? `text, up to ${max} characters` : "text";
};

const valueOf = (outer: z.ZodTypeAny): string => {
  const { type } = unwrap(outer);
  if (type instanceof z.ZodEnum) return type.options.map(code).join(", ");
  if (type instanceof z.ZodLiteral) return code(type.value);
  if (type instanceof z.ZodBoolean) return "`true`, `false`";
  if (type instanceof z.ZodNumber) return type.minValue !== null && type.maxValue !== null ? `${type.minValue}–${type.maxValue}` : "a number";
  if (type instanceof z.ZodArray) return `list${type.element instanceof z.ZodEnum ? " of" : ", each"} ${valueOf(type.element)}`;
  if (type instanceof z.ZodUnion) return type.options.map(valueOf).join(", or ");
  return textValue(outer);
};

/** The objects a setting may be: itself, or a union's kinds. */
const objectsOf = (type: z.ZodTypeAny): z.AnyZodObject[] =>
  type instanceof z.ZodObject
    ? [type]
    : type instanceof z.ZodDiscriminatedUnion || type instanceof z.ZodUnion
      ? ([...type.options] as z.ZodTypeAny[]).flatMap((option) => objectsOf(unwrap(option).type))
      : [];

/** A union kind's `type`, as a file writes it. */
const kindOf = (object: z.AnyZodObject) => {
  const kind = object.shape.type && unwrap(object.shape.type).type;
  return kind instanceof z.ZodLiteral ? code(kind.value) : "";
};

/** Every setting under a schema: one row each, a list's items under `*`. */
const rowsOf = (outer: z.ZodTypeAny, path: string[], given?: { value: unknown }, only?: string): Row[] => {
  const { type, optional, fallback } = unwrap(outer);
  const set = given ?? (fallback === undefined ? undefined : { value: fallback });
  const objects = objectsOf(type);
  if (objects.length) {
    const keys = [...new Set(objects.flatMap((o) => Object.keys(o.shape)))];
    return keys.flatMap((key) => {
      const having = objects.filter((o) => key in o.shape);
      const inner = set && typeof set.value === "object" && set.value !== null && key in set.value ? { value: (set.value as Record<string, unknown>)[key] } : undefined;
      if (key === "type" && objects.length > 1) {
        const usual = inner ?? (() => {
          const given = objects.map((o) => unwrap(o.shape.type).fallback).find((v) => v !== undefined);
          return given === undefined ? undefined : { value: given };
        })();
        return [{ path: [...path, key], value: objects.map(kindOf).join(", "), fallback: usual ? code(usual.value) : "required" }];
      }
      const kinds = having.length < objects.length ? having.map(kindOf).join(", ") : only;
      return rowsOf(having[0].shape[key], [...path, key], inner, kinds);
    });
  }
  if (type instanceof z.ZodArray && objectsOf(unwrap(type.element).type).length) return rowsOf(type.element, [...path, "*"], undefined, only);
  const shown = set && code(set.value);
  return [{ path, value: valueOf(outer), fallback: shown ?? (optional ? "–" : "required"), ...(only ? { only } : {}) }];
};

const bandKeys = ["2g", "5g", "6g"];

/** wifi.radios' three bands as one row a setting, a default that differs said per band. */
const bandsAsOne = (rows: Row[]): Row[] => {
  const radios = rows.filter(({ path }) => path[0] === "wifi" && path[1] === "radios");
  const merged = radios
    .filter(({ path }) => path[2] === bandKeys[0])
    .map((row) => {
      const others = radios.filter(({ path }) => path.slice(3).join() === row.path.slice(3).join());
      const differing = others.filter((o) => o.fallback !== row.fallback);
      const fallback = [row.fallback, ...differing.map((o) => `${o.fallback} on \`${o.path[2]}\``)].join(", ");
      return { ...row, path: ["wifi", "radios", "<band>", ...row.path.slice(3)], fallback };
    });
  return rows.flatMap((row) => (row === radios[0] ? merged : radios.includes(row) ? [] : [row]));
};

const textOf = (row: Row) => {
  const key = row.path.join(".");
  const text = notes[key]?.text ?? fieldInfo(row.path)?.description;
  if (!text) throw new Error(`${key} has no words: describe it in its fields.ts, or in scripts/docs.ts's notes.`);
  return row.only ? `With ${row.only}: ${text[0].toLowerCase()}${text.slice(1)}` : text;
};

const cell = (text: string) => text.replace(/\|/g, "\\|").replace(/\n/g, " ");

/** A setting as the section names it: `dhcp.lease`, a list's items `clients[].name`. */
const nameIn = (group: Group, path: string[]) => path.slice(group.at.split(".").length).join(".").replace(/\.\*/g, "[]");

const groupOf = (path: string[]) => {
  const found = groups.filter((g) => g.at.split(".").every((step, i) => path[i] === step)).sort((a, b) => b.at.length - a.at.length)[0];
  if (!found) throw new Error(`${path.join(".")} is in no section: add one in scripts/docs.ts.`);
  return found;
};

const table = (head: string[], rows: string[][]) =>
  [head, head.map(() => "---"), ...rows.map((row) => row.map(cell))].map((row) => `| ${row.join(" | ")} |`).join("\n");

/** Short things on one line, as a person writes them. */
const json = (value: unknown, indent = ""): string => {
  const flat = JSON.stringify(value, null, 1)?.replace(/\n\s*/g, " ").replace(/\{ \}/g, "{}").replace(/\[ /g, "[").replace(/ \]/g, "]");
  if (value === null || typeof value !== "object" || flat.length + indent.length <= 90) return flat;
  const more = `${indent}  `;
  const inner = Array.isArray(value)
    ? value.map((v) => more + json(v, more))
    : Object.entries(value).map(([k, v]) => `${more}${JSON.stringify(k)}: ${json(v, more)}`);
  const [open, close] = Array.isArray(value) ? "[]" : "{}";
  return `${open}\n${inner.join(",\n")}\n${indent}${close}`;
};

/** An example in the smallest file, with the guest network some name. */
export const exampleIntents = () =>
  groups.flatMap(({ title, example }) => {
    if (!example) return [];
    const [top, within] = title.split(".");
    const base = { ...minimal, networks: [...minimal.networks, { id: "guest", name: "Guests", vlan: 20, subnet: "192.168.20.0/24" }] } as Record<string, any>;
    return [{ title, intent: { ...base, [top]: within ? { ...base[top], [within]: example } : example } }];
  });

/** Every example compiles, as does the smallest file. */
export const checkExamples = () =>
  [{ title: "the smallest file", intent: minimal as unknown }, ...exampleIntents()].forEach(({ title, intent }) => {
    const parsed = intentSchema.safeParse(intent);
    if (!parsed.success) throw new Error(`${title}'s example: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
    compileIntent(parsed.data);
  });

const generated = "<!-- Made by `npm run docs` (scripts/docs.ts) from the code: edit it there. -->";

export const configurationPage = () => {
  const rows = bandsAsOne(rowsOf(intentShape, [])).filter(({ path }) => path[0] !== "schema");
  const known = new Set(rows.map(({ path }) => path.join(".")));
  const stale = Object.keys(notes).filter((key) => !known.has(key));
  if (stale.length) throw new Error(`scripts/docs.ts describes settings that are gone: ${stale.join(", ")}`);
  const sections = groups.map((group) => {
    const [top, within] = group.title.split(".");
    const own = rows.filter(({ path }) => groupOf(path) === group);
    return [
      `## ${group.title}`,
      group.intro,
      ...(group.example ? [`\`\`\`json\n${JSON.stringify(top)}: ${json(within ? { [within]: group.example } : group.example)}\n\`\`\``] : []),
      table(
        ["Setting", "Value", "Default", "What it does"],
        own.map((row) => {
          const note = notes[row.path.join(".")];
          return [
            `\`${nameIn(group, row.path)}\``,
            note?.value ?? row.value,
            note?.required || row.fallback === "required" ? "**required**" : row.fallback,
            textOf(row),
          ];
        })
      ),
    ].join("\n\n");
  });
  return `${[
    generated,
    "# Configuration",
    "Every setting in the network file. To set up your first network, start with [Getting started](getting-started.md).",
    "The file is JSON, and may have `//` comments and trailing commas. This is the smallest one that works; everything else has a default:",
    `\`\`\`json\n${json(minimal)}\n\`\`\``,
    "Some notes on the tables:",
    [
      "- `[]` in a setting's name means each item of a list.",
      "- `–` means it is optional and has no default.",
      "- A **required** setting inside an optional group, like `shaping`, is only needed if you use the group.",
      "- `schema` is the version of the file's format, always `1` for now.",
    ].join("\n"),
    "To check a file without touching any device, run `openwrt-configurator compile network.json`.",
    groups.map(({ title }) => `[${title}](#${title.replace(/\./g, "")})`).join(" · "),
    ...sections,
  ].join("\n\n")}\n`;
};

/** Each fix in a sentence: what goes wrong without it. */
const reasons: Record<string, string> = {
  "r6s-packet-steering": "Stock packet steering puts internet traffic on a slow core, which tops out around 600 Mbit/s.",
  "odhcpd-ra-restart": "The IPv6 announcer can start too early and go silent, so devices lose IPv6.",
  "ubihealthd-config": "The flash health monitor's settings are only written at first boot, so an apply would lose them.",
  "leases-to-ram": "Moves leases from where older setups kept them, without losing devices' names.",
  "mt76-survey-counters": "The radio's load counters can be the other band's: devices are told the fast band is full, and move to the slower one.",
  "ft-key-race": "Devices can fail to roam when fast roaming and WPA3 are both on.",
  "usteer-nudge-requests": "The steering service disconnects devices that were only meant to be asked to move.",
  "nwa50ax-eee-off": "The 2.5G port drops its link now and then with Energy Efficient Ethernet on.",
  "wpad-swap-restart": "After a Wi-Fi package is swapped, the old program keeps running until a reboot.",
  "miniupnpd-firewall-reload": "A firewall reload closes ports opened by UPnP, and they never come back.",
  "nlbwmon-rmem": "With thousands of connections, the traffic counter's buffer overflows and counts nothing.",
  "https-dns-proxy-line-restart": "Encrypted DNS can stay down for a minute or more after the internet comes back.",
  "wifi-duplicate-broadcasts": "What one Wi-Fi device broadcasts (looking for printers, speakers) reaches the others on its Wi-Fi twice.",
  "wifi-ports": "A Wi-Fi network moved to another network stays in the old one too, until the access point restarts: its devices hear it and can send into it. Turning on Isolate clients does not keep all devices apart until then; turning on Answer ARP for its devices cuts them off from each other.",
  "usteer-off-ssids": "Access points send each other what they hear through every Wi-Fi network too, each second, even when there is only one: it takes airtime, and sleeping devices wake for it.",
};

export const fixesPage = () => {
  const gone = Object.keys(reasons).filter((id) => !patches.some((p) => p.id === id));
  if (gone.length) throw new Error(`scripts/docs.ts describes fixes that are gone: ${gone.join(", ")}`);
  const rows = patches.map(({ id, title, target, required, references }) => {
    if (!reasons[id]) throw new Error(`The fix ${id} has no reason in scripts/docs.ts.`);
    return [
      `**${title}**<br>\`${id}\``,
      reasons[id],
      targetParts(target).map((part) => part.words).join(", ").replace(/access-points/g, "access points") || "every device",
      required ? "no" : "yes",
      `[link](${references[0].url})`,
    ];
  });
  return `${[
    generated,
    "# Fixes over OpenWrt",
    "Some things in OpenWrt are broken or badly tuned on certain hardware or releases. The app carries a fix for each one below and applies it only where the device and your settings need it. A fix is dropped once OpenWrt has its own.",
    "To turn an optional one off, add its id to [`system.patches.off`](configuration.md#system). In the web UI, a setting that a fix overrides is marked.",
    table(["Fix", "Without it", "Applies", "Optional", "Source"], rows),
    "Each fix's full reasoning, references and what will let it go are in [`src/intent/patches/`](../src/intent/patches/).",
  ].join("\n\n")}\n`;
};

export const pages: Record<string, () => string> = { "docs/configuration.md": configurationPage, "docs/fixes.md": fixesPage };

if (require.main === module) {
  checkExamples();
  Object.entries(pages).forEach(([path, page]) => writeFileSync(join(__dirname, "..", path), page()));
  console.log(`Wrote ${Object.keys(pages).join(" and ")}.`);
}
