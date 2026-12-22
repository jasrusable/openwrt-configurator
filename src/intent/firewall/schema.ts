// The firewall's own settings: the exceptions to what each network's access
// says (access.ts), your rules, and port forwards from the internet to a
// device. The compiler derives fw4's zones, policies and forwardings from the
// access, and adds OpenWrt's stock rules (firewall/compile.ts).
import { z } from "zod";
import { isAddressOrRange, isIpv6Ending, isPortRange, parseIpv4 } from "../addresses";
import { utf8ByteLength } from "../../utf8";

/** A port or a range: "443", "8000-8100". */
const port = z.string().refine(isPortRange, "a port (1 to 65535) or a range like 8000-8100");

/** For rules, several too: "80 443", "80, 443". */
const ports = z
  .string()
  .refine(
    (value) => value.trim().split(/\s*[\s,]\s*/).every(isPortRange),
    "ports 1 to 65535: one, a range like 8000-8100, or several like 80 443"
  );

/**
 * Several ports as fw4 takes them: separated by spaces only. A comma makes it
 * call the value invalid and skip the whole rule (verified on 25.12.5), so a
 * block rule would block nothing.
 */
export const fw4Ports = (value: string) => value.trim().split(/[\s,]+/).join(" ");

const address = z.string().refine(isAddressOrRange, "an IP address or a range like 10.0.0.0/24");

/**
 * A rule's or forward's name, which fw4 writes into nftables as a comment
 * with words of its own around it. One over 128 bytes, and nft refuses
 * every rule: the router starts with no firewall.
 */
const ruleName = z
  .string()
  .min(1, "required")
  .max(64)
  .refine((text) => utf8ByteLength(text) <= 96, "too long: at most 96 bytes, and a letter like 中 counts as 3, an emoji as 4");

export const ruleProtocols = ["tcp+udp", "tcp", "udp", "icmp", "any"] as const;

/** Ports only mean something for TCP and UDP. */
export const portsApply = (protocol: string | undefined) =>
  ["tcp+udp", "tcp", "udp"].includes(protocol ?? "tcp+udp");

export const ruleSchema = z
  .object({
    name: ruleName,
    enabled: z.boolean().default(true),
    /** A network id, "internet", or "*". */
    from: z.string(),
    /** A network id, "router", "internet", or "*". */
    to: z.string(),
    /** Only from these devices or ranges; their IP version sets the rule's. */
    from_addresses: z.array(address).optional(),
    /** Only to these devices or ranges. */
    to_addresses: z.array(address).optional(),
    protocol: z.enum(ruleProtocols).default("tcp+udp"),
    /** The ports it goes to, for TCP and UDP. */
    ports: ports.optional(),
    action: z.enum(["allow", "block"]),
  })
  .strict();

export const portForwardSchema = z
  .object({
    name: ruleName,
    enabled: z.boolean().default(true),
    protocol: z.enum(["tcp+udp", "tcp", "udp"]),
    /** The port (or range) on the internet side. */
    port,
    /** The device it goes to, and its port there (unset, the same). */
    to: z
      .object({
        address: z.string().refine((a) => parseIpv4(a) !== undefined, "an IPv4 address on one of your networks"),
        port: port.optional(),
        /** How the device's IPv6 address ends: set, the forward is over IPv6 too. */
        ipv6_ending: z.string().refine(isIpv6Ending, "how its IPv6 address ends, like ::1234").optional(),
      })
      .strict(),
    /** Only from these addresses, if set. */
    from_addresses: z.array(address).optional(),
    /** Also reachable from inside, by the public address (NAT loopback). */
    reflection: z.boolean().default(true),
  })
  .strict();

export const firewallSchema = z
  .object({
    rules: z.array(ruleSchema).default([]),
    port_forwards: z.array(portForwardSchema).default([]),
  })
  .strict()
  .default({});

export type Rule = z.input<typeof ruleSchema>;

