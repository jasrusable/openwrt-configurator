// Wi-Fi › SSIDs › Answer ARP for its devices: OpenWrt's proxy_arp
// (compile.ts), and the service that fills what it answers from.
import { Feature, gatewayOf, onBroadcasting } from "../fragment";
import { deviceOf } from "../networks";
import type { Intent } from "../schema";

const script = "/usr/libexec/onc/proxy-arp";
const service = "onc-proxy-arp";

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
for (let a in ARGV) { a = split(a, "="); routers[a[0]] = a[1]; }

// Of each network's addresses: { mac, wifi, rival }, the rival another that claims it.
const holders = {};
for (let dev in keys(routers)) holders[dev] = {};

const table = (family) => rtnl.request(c.RTM_GETNEIGH, c.NLM_F_DUMP, { family }) ?? [];
const bytes = (s, from, n, format, separator) => join(separator, map(split(substr(s, from, n), ""), (b) => sprintf(format, ord(b))));

let ports; // by MAC, read once an event
function port_of(mac) {
	if (!ports) {
		ports = {};
		for (let f in table(AF_BRIDGE)) ports[f.lladdr] ??= f.dev;
	}
	return ports[mac];
}
const is_wifi = (port) => !!match(port ?? "", /^(phy.*-ap|wlan)/);
// A Wi-Fi device is here until it leaves, a wired one while the bridge knows it.
const here = (device) => device && (device.wifi || port_of(device.mac));

// A wired device's is never answered with, and the access point may need it.
function drop(entry) {
	const port = entry?.lladdr && port_of(entry.lladdr);
	if (entry?.lladdr && (!port || is_wifi(port)))
		rtnl.request(c.RTM_DELNEIGH, 0, { family: AF_INET, dev: entry.dev, dst: entry.dst });
}

// What the device has, but for one address of one network.
function release(mac, dev, dst) {
	for (let d, held in holders)
		for (let a in keys(held)) {
			if (d == dev && a == dst) continue;
			if (held[a].mac == mac) delete held[a];
			else if (held[a].rival?.mac == mac) held[a].rival = null;
		}
	for (let n in table(AF_INET))
		if (n.lladdr == mac && holders[n.dev] && !(n.dev == dev && n.dst == dst)) drop(n);
}

function learn(dev, dst, mac, sender) {
	const held = holders[dev], holder = held[dst], router = routers[dev];
	const known = rtnl.request(c.RTM_GETNEIGH, 0, { family: AF_INET, dev, dst });
	if (sender == mac && holder?.mac == mac &&
	    (!holder.wifi || (!holder.rival && known?.lladdr == mac && known.flags & NTF_EXT_LEARNED))) return;
	const port = port_of(mac), wifi = is_wifi(port);
	// Not another network's address, nor 0.0.0.0 (a device checking that one is free).
	if (sender == mac && port && dst != router && index(dst, substr(router, 0, rindex(router, ".") + 1)) == 0) {
		if (holder && holder.mac != mac && here(holder)) holder.rival = { mac, wifi };
		else {
			const rival = holder?.mac == mac && here(holder.rival) ? holder.rival : null;
			held[dst] = { mac, wifi, rival };
			if (!wifi) return;
			release(mac, dev, dst);
			if (!rival) {
				rtnl.request(c.RTM_NEWNEIGH, c.NLM_F_CREATE | c.NLM_F_REPLACE,
					{ family: AF_INET, dev, dst, lladdr: mac, state: NUD_STALE, flags: NTF_EXT_LEARNED });
				return;
			}
		}
	}
	drop(known);
}

function moved(mac, dev, joined) {
	ports = null;
	const port = port_of(mac);
	if (!joined) {
		// Gone from one band, as it is on the other.
		if (!is_wifi(port) || port == dev) release(mac);
		return;
	}
	// Known from elsewhere until now: learnt again as a device here.
	for (let d, held in holders)
		for (let a in keys(held))
			if (held[a].mac == mac && !held[a].wifi) delete held[a];
	for (let n in table(AF_INET))
		if (n.lladdr == mac && holders[n.dev] && holders[n.dev][n.dst]?.mac != mac)
			rtnl.request(c.RTM_DELNEIGH, 0, { family: AF_INET, dev: n.dev, dst: n.dst });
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
			if (p == null) return;
			if (length(p) >= 42) learn(dev, bytes(p, 28, 4, "%d", "."), bytes(p, 22, 6, "%02x", ":"), bytes(p, 6, 6, "%02x", ":"));
		}
	}, uloop.ULOOP_READ);
	return [ s, handle ];
}

// Who holds what is learnt afresh, so nothing from before is answered with.
for (let n in table(AF_INET)) if (holders[n.dev]) drop(n);

uloop.init();
// Held, or they are collected and stop.
// Asked to stop while still starting: run() forgets that, but not this.
const stop = uloop.signal("SIGTERM", () => uloop.end());
const moves = nl80211.listener((m) => { if (m.msg?.mac) moved(m.msg.mac, m.msg.dev, m.cmd == nl80211.const.NL80211_CMD_NEW_STATION); },
	[ nl80211.const.NL80211_CMD_NEW_STATION, nl80211.const.NL80211_CMD_DEL_STATION ]);
const heard = map(keys(routers), listen);
uloop.run();
`;

/** The networks of the SSIDs that have it on: the device each is on, and its router. */
const networksOf = (intent: Intent) => [
  ...new Set(
    intent.wifi.networks.flatMap((ssid) => (ssid.enabled && ssid.proxy_arp ? intent.networks.filter((n) => n.id === ssid.network).map((n) => `${deviceOf(n)}=${gatewayOf(n)}`) : []))
  ),
];

export const proxyArp: Feature = (intent) => {
  const networks = networksOf(intent);
  if (!networks.length) return {};
  const broadcasting = onBroadcasting(intent);
  return {
    services: [{ when: broadcasting, name: service, running: true }],
    files: [
      { when: broadcasting, path: script, mode: "0755", content: proxyArpScript },
      {
        when: broadcasting,
        path: `/etc/init.d/${service}`,
        mode: "0755",
        content: `#!/bin/sh /etc/rc.common
# Learns Wi-Fi devices' addresses for proxy ARP (${script}), kept running by procd.
START=99
USE_PROCD=1

start_service() {
	procd_open_instance
	procd_set_param command ${script} ${networks.join(" ")}
	# A changed script: started again, and only then, as what it knows goes.
	procd_set_param file ${script}
	procd_set_param nice 10
	# However often it stops: a network restart takes its devices away.
	procd_set_param respawn 3600 5 0
	procd_close_instance
}
`,
        // Other networks or a changed script: a reload does not tell procd.
        runAfterReload: `/etc/init.d/${service} start`,
      },
    ],
  };
};
