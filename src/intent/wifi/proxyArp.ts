// Wi-Fi › SSIDs › Answer ARP for its devices: OpenWrt's proxy_arp
// (compile.ts), and the service that fills what it answers from.
import { Feature, gatewayOf, onBroadcasting } from "../fragment";
import { deviceOf } from "../networks";
import type { Intent } from "../schema";
import { procdService } from "../service";

/**
 * The kernel answers for an address only from the table of the network's own
 * device (br-lan.20). hostapd fills it from DHCP, but on the bridge
 * (openwrt#25936), and only from replies the access point itself sees: one
 * sent straight to the device is bridged past it. So a device's address is
 * learnt here from the first ARP broadcast it sends, each of which names its
 * sender.
 *
 * It fails safe: for an address not in the table, or a device not on this
 * access point's Wi-Fi, the question goes out as it would without it.
 *
 * Entries are STALE, not permanent, so the kernel itself corrects one from a
 * new holder's ARP; and externally learnt, or it would drop them after a
 * minute on a network of more than 128 devices (gc_thresh1).
 *
 * ARP proves nothing, and the access point repeats what it learns, to guests
 * kept apart from the one who said it. So a claim is believed only from the
 * device it names, for an address of the network's own, and never for the
 * router's. An address two devices here claim is answered with neither, until
 * one leaves or takes another; one claimed by the wrong device alone is
 * answered with that one until its own device speaks. The kernel believes more
 * (arp_accept, which hostapd sets), so what it took from any other claim is
 * dropped, and what it has for a device as that joins.
 *
 * A Wi-Fi device has one address, the last it named: an old one still
 * answered with would fail the next holder's check that it is free. One with
 * several is asked for the others.
 */
export const proxyArpScript = `#!/usr/bin/ucode
// Wi-Fi devices' addresses, for the kernel to answer ARP with (proxy_arp).
// Arguments: each network's device and router, br-lan.20=192.168.20.1.
import * as nl80211 from "nl80211";
import * as rtnl from "rtnl";
import * as socket from "socket";
import * as uloop from "uloop";

const c = rtnl.const, AF_INET = 2, AF_BRIDGE = 7, ETH_P_ARP = 0x0806;
const NUD_STALE = 0x04, NTF_EXT_LEARNED = 0x10, EAGAIN = 11;
const batch = 32; // frames before other events get their turn
const routers = {};
for (let network in map(ARGV, (a) => split(a, "="))) routers[network[0]] = network[1];

// Of each network's addresses: { mac, wifi, rival }, the rival another that claims it.
const holders = {};
// By network: who has left since all it had heard was last read. What they said
// before is still to be read, and would have them learnt again.
const gone = {};
for (let dev in keys(routers)) holders[dev] = {}, gone[dev] = {};

const table = (family) => rtnl.request(c.RTM_GETNEIGH, c.NLM_F_DUMP, { family }) ?? [];
const bytes = (s, from, n, format, separator) => join(separator, map(split(substr(s, from, n), ""), (b) => sprintf(format, ord(b))));

// Each network's: the bridge can know a device on several, from another access
// point's Wi-Fi or an SSID it was on before.
let ports; // by network and MAC, read once an event
function read_ports() {
	const found = {};
	for (let f in table(AF_BRIDGE)) {
		const dev = f.master in routers ? f.master : f.master + "." + f.vlan;
		if (dev in routers) found[dev + " " + f.lladdr] = f.dev;
	}
	return found;
}
const port_of = (dev, mac) => (ports ??= read_ports())[dev + " " + mac];
const is_wifi = (port) => !!match(port ?? "", /^(phy.*-ap|wlan)/);
// A Wi-Fi device is here until it leaves, a wired one while the bridge knows it.
const if_here = (dev, device) => device && (device.wifi || port_of(dev, device.mac)) ? device : null;
const is_own = (dev, dst) => dst != routers[dev] && index(dst, substr(routers[dev], 0, rindex(routers[dev], ".") + 1)) == 0;

const forget = (entry) => rtnl.request(c.RTM_DELNEIGH, 0, { family: AF_INET, dev: entry.dev, dst: entry.dst });
// A wired device's is never answered with, and the access point may need it.
function drop(entry) {
	const port = entry?.lladdr && port_of(entry.dev, entry.lladdr);
	if (entry?.lladdr && (!port || is_wifi(port))) forget(entry);
}

// What a device has or claims, but where it is kept (by network and address).
function release(mac, is_kept) {
	for (let dev, held in holders)
		for (let dst in filter(keys(held), (dst) => !is_kept(dev, dst)))
			if (held[dst].mac == mac) delete held[dst];
			else if (held[dst].rival?.mac == mac) held[dst] = { ...held[dst], rival: null };
	for (let n in table(AF_INET))
		if (n.lladdr == mac && n.dev in routers && !is_kept(n.dev, n.dst)) drop(n);
}

// Who holds an address, once a device here claims it.
function claimed(dev, holder, by) {
	if (holder?.mac == by.mac) return { ...by, rival: if_here(dev, holder.rival) };
	return if_here(dev, holder) ? { ...holder, rival: by } : { ...by, rival: null };
}

function learn(dev, dst, mac, sender) {
	if (sender in gone[dev]) return;
	const holder = holders[dev][dst];
	const known = rtnl.request(c.RTM_GETNEIGH, 0, { family: AF_INET, dev, dst });
	if (sender == mac && holder?.mac == mac &&
	    (!holder.wifi || (!holder.rival && known?.lladdr == mac && known.flags & NTF_EXT_LEARNED))) return;
	const port = port_of(dev, mac), wifi = is_wifi(port);
	// Not another network's address, nor 0.0.0.0 (a device checking that one is free).
	if (sender != mac || !port || !is_own(dev, dst)) return drop(known);
	const now = holders[dev][dst] = claimed(dev, holder, { mac, wifi });
	if (now.mac != mac) return drop(known);
	if (!wifi) return;
	release(mac, (d, a) => d == dev && a == dst);
	if (now.rival) return drop(known);
	rtnl.request(c.RTM_NEWNEIGH, c.NLM_F_CREATE | c.NLM_F_REPLACE,
		{ family: AF_INET, dev, dst, lladdr: mac, state: NUD_STALE, flags: NTF_EXT_LEARNED });
}

function left(mac, from) {
	// Gone from one band, as it is on the other.
	const stays = (dev) => { const port = port_of(dev, mac); return is_wifi(port) && port != from; };
	for (let dev in keys(routers)) if (!stays(dev)) gone[dev][mac] = true;
	release(mac, stays);
}

// Known from elsewhere until now: learnt again as a device here.
function joined(mac) {
	for (let dev in keys(routers)) delete gone[dev][mac];
	for (let dev, held in holders)
		for (let dst in filter(keys(held), (dst) => held[dst].mac == mac && !held[dst].wifi)) delete held[dst];
	for (let n in table(AF_INET))
		if (n.lladdr == mac && n.dev in routers && holders[n.dev][n.dst]?.mac != mac) forget(n);
}

function listen(dev) {
	const s = socket.create(socket.AF_PACKET, socket.SOCK_RAW | socket.SOCK_NONBLOCK);
	// Not there (yet): procd starts this again.
	if (!s?.bind({ family: socket.AF_PACKET, protocol: ETH_P_ARP, interface: dev, address: "00:00:00:00:00:00" })) exit(1);
	const handle = uloop.handle(s, () => {
		ports = null;
		for (let i = 0; i < batch; i++) {
			const p = s.recv(64);
			// Its device went down: with a network restart it is another one.
			if (p == null && s.error(true) != EAGAIN) exit(1);
			if (p == null) {
				gone[dev] = {};
				return;
			}
			if (length(p) >= 42) learn(dev, bytes(p, 28, 4, "%d", "."), bytes(p, 22, 6, "%02x", ":"), bytes(p, 6, 6, "%02x", ":"));
		}
	}, uloop.ULOOP_READ);
	return [ s, handle ];
}

// Who holds what is learnt afresh, so nothing from before is answered with.
for (let n in table(AF_INET)) if (n.dev in routers) drop(n);

uloop.init();
// Held, or they are collected and stop.
// Asked to stop while still starting: run() forgets that, but not this.
const stop = uloop.signal("SIGTERM", () => uloop.end());
const came = nl80211.const.NL80211_CMD_NEW_STATION, went = nl80211.const.NL80211_CMD_DEL_STATION;
const moves = nl80211.listener((m) => {
	if (!m.msg?.mac) return;
	ports = null;
	if (m.cmd == came) joined(m.msg.mac);
	else left(m.msg.mac, m.msg.dev);
}, [ came, went ]);
const heard = map(keys(routers), listen);
uloop.run();
`;

/** The networks of the SSIDs that have it on: the device each is on, and its router. */
const networksOf = ({ networks, wifi }: Intent) => {
  const answered = new Set(wifi.networks.filter((ssid) => ssid.enabled && ssid.proxy_arp).map((ssid) => ssid.network));
  return networks.filter((n) => answered.has(n.id)).map((n) => `${deviceOf(n)}=${gatewayOf(n)}`);
};

export const proxyArp: Feature = (intent) => {
  const networks = networksOf(intent);
  if (!networks.length) return {};
  return procdService({
    when: onBroadcasting(intent),
    name: "onc-proxy-arp",
    about: "Learns Wi-Fi devices' addresses for proxy ARP",
    script: { path: "/usr/libexec/onc/proxy-arp", content: proxyArpScript },
    args: networks,
    // However often it stops: a network restart takes its devices away.
    keepTrying: true,
    nice: 10,
  });
};
