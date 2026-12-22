// Your own names: each an address, each name once and no device's (each
// device, reserved address included, is already name.<domain>).
import { hostIn, isIpAddress } from "../addresses";
import type { FeatureModule } from "../feature";
import { gatewayOf } from "../fragment";

export const dnsChecks: FeatureModule["check"] = (intent, issue) => {
  // The router asking itself: dnsmasq leaves such a server out, and with no other refuses every name.
  const { upstream } = intent.dns;
  const remote = intent.vpn.remote_access;
  const own = [...intent.networks.map(gatewayOf), ...(remote.enabled ? [hostIn(remote.subnet, 1)] : [])];
  (upstream.type === "custom" ? upstream.servers : []).forEach((server, i) => {
    if (own.includes(server) || server.startsWith("127.") || /^[0:]+:0*1$/.test(server)) issue(["dns", "upstream", "servers", i], "the router itself: a server it can ask");
  });
  const devices = [...intent.hardware.map((d) => d.name), ...intent.networks.flatMap((n) => n.dhcp.reservations.map((r) => r.name))];
  intent.dns.hosts.forEach((record, i) => {
    if (!isIpAddress(record.address)) {
      issue(["dns", "hosts", i, "address"], "an IP address, like 10.0.0.20");
    }
    if (intent.dns.hosts.slice(0, i).some((r) => r.name === record.name)) {
      issue(["dns", "hosts", i, "name"], "already used");
    } else if (devices.includes(record.name)) {
      issue(["dns", "hosts", i, "name"], "already a device's name");
    }
  });
};
