// What this app takes off a device, so an extra package may not ask for it
// back: the run would remove and install it at once.
import type { Intent } from "../schema";

/** An access point routes nothing: no firewall, DHCP/DNS or PPPoE. */
export const accessPointRemoves = ["firewall4", "dnsmasq", "odhcpd-ipv6only", "ppp-mod-pppoe"];

/** Every package some feature removes on a role (hardware.test.ts holds it to what is compiled): the full wpad replaces the basic one. */
export const removedOn = (role: Intent["hardware"][number]["role"]) => [
  "wpad-basic-mbedtls",
  ...(role === "access-point" ? accessPointRemoves : []),
];
