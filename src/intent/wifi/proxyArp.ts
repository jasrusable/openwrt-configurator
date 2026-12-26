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
 * device it names, for an address of the network's own that no other device
 * here holds, a few a device, and never for the router's. The kernel believes
 * more (arp_accept, which hostapd sets), so what it took from any other claim
 * is dropped, and all it has for a device as that joins. An address first
 * claimed by the wrong device stays so until that one leaves: as without this.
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
const most = 8; // addresses a device
const routers = {};
for (let a in ARGV) { a = split(a, "="); routers[a[0]] = a[1]; }

const holders = {}; // of each network's addresses: { mac, wifi }

const table = (family) => rtnl.request(c.RTM_GETNEIGH, c.NLM_F_DUMP, { family }) ?? [];
const drop = (dev, dst) => rtnl.request(c.RTM_DELNEIGH, 0, { family: AF_INET, dev, dst });
const bytes = (s, from, n, format, separator) => join(separator, map(split(substr(s, from, n), ""), (b) => sprintf(format, ord(b))));

const port_of = (mac) => filter(table(AF_BRIDGE), (f) => f.lladdr == mac)[0]?.dev;
const is_wifi = (port) => !!match(port ?? "", /^(phy.*-ap|wlan)/);

// Whether this device may have the address: another network's never, nor
// 0.0.0.0 (a device checking that an address is free).
function free_for(mac, wifi, dev, dst) {
	const router = routers[dev], held = holders[dev], holder = held[dst];
	if (dst == router || index(dst, substr(router, 0, rindex(router, ".") + 1)) != 0) return false;
	if (holder && holder.mac != mac && (holder.wifi || port_of(holder.mac))) return false;
	return !wifi || length(filter(keys(held), (a) => a != dst && held[a].mac == mac)) < most;
}

function learn(dev, dst, mac, sender) {
	const known = rtnl.request(c.RTM_GETNEIGH, 0, { family: AF_INET, dev, dst });
	if (sender == mac && holders[dev][dst]?.mac == mac && known?.lladdr == mac && known.flags & NTF_EXT_LEARNED) return;
	const port = port_of(mac), wifi = is_wifi(port);
	if (sender == mac && port && free_for(mac, wifi, dev, dst)) {
		holders[dev][dst] = { mac, wifi };
		if (wifi) rtnl.request(c.RTM_NEWNEIGH, c.NLM_F_CREATE | c.NLM_F_REPLACE,
			{ family: AF_INET, dev, dst, lladdr: mac, state: NUD_STALE, flags: NTF_EXT_LEARNED });
	}
	// A wired device's is never answered with, and the access point may need it.
	else if (known?.lladdr == mac && (wifi || !port)) drop(dev, dst);
}

function forget(mac) {
	for (let dev, held in holders)
		for (let dst in keys(held))
			if (held[dst].mac == mac) delete held[dst];
	for (let n in table(AF_INET))
		if (n.lladdr == mac && routers[n.dev]) drop(n.dev, n.dst);
}

function listen(dev) {
	const s = socket.create(socket.AF_PACKET, socket.SOCK_RAW | socket.SOCK_NONBLOCK);
	// Not there (yet): procd starts this again.
	if (!s?.bind({ family: socket.AF_PACKET, protocol: ETH_P_ARP, interface: dev, address: "00:00:00:00:00:00" })) exit(1);
	const handle = uloop.handle(s, () => {
		for (let p = s.recv(64); p != null; p = s.recv(64))
			if (length(p) >= 42) learn(dev, bytes(p, 28, 4, "%d", "."), bytes(p, 22, 6, "%02x", ":"), bytes(p, 6, 6, "%02x", ":"));
		// Its device went down: with a network restart it is another one.
		if (s.error(true) != EAGAIN) exit(1);
	}, uloop.ULOOP_READ);
	return [ s, handle ];
}

for (let dev in keys(routers)) holders[dev] = {};
// Who holds what is learnt afresh, so nothing from before is answered with.
for (let n in table(AF_INET)) {
	if (!routers[n.dev] || !n.lladdr) continue;
	const port = port_of(n.lladdr);
	if (is_wifi(port) || !port) drop(n.dev, n.dst);
}

uloop.init();
// Held, or they are collected and stop.
const moves = nl80211.listener((m) => { if (m.msg?.mac) forget(m.msg.mac); },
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
  // A changed script, or other networks: procd is not told by a reload.
  const runAfterReload = `/etc/init.d/${service} restart`;
  return {
    services: [{ when: broadcasting, name: service, running: true }],
    files: [
      { when: broadcasting, path: script, mode: "0755", content: proxyArpScript, runAfterReload },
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
	# However often it stops: a network restart takes its devices away.
	procd_set_param respawn 3600 5 0
	procd_close_instance
}
`,
        runAfterReload,
      },
    ],
  };
};
