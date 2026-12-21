// A port forward over IPv6: a rule to the device by how its address ends.
import test from "ava";
import { isIpv6Ending } from "../../intent/addresses";
import { compileIntent } from "../../intent/compile";
import { Intent, intentSchema } from "../../intent/schema";
import { sampleIntent } from "../helpers/fixtures";

const withForward = (to: object, rest: object = {}): Intent => {
  const intent = sampleIntent();
  const [forward] = intent.firewall.port_forwards;
  return { ...intent, firewall: { ...intent.firewall, port_forwards: [{ ...forward, ...rest, to: { ...forward.to, ...to } }] } };
};
const rules = (intent: Intent) => compileIntent(intent).config.firewall.rule.map((r) => r.options).filter((r) => String(r.name).endsWith("(IPv6)"));
const issues = (intent: Intent) => (intentSchema.safeParse(intent).error?.issues ?? []).map((i) => `${i.path.join(".")}: ${i.message}`);

test("an ending: the last half of an IPv6 address, and nothing else", (t) => {
  for (const good of ["::1234", "::a", "::5054:ff:fe12:3456", "::1:0:0:2"]) t.true(isIpv6Ending(good), good);
  for (const bad of ["", "::", "::0", "1234", "2001:db8::1", "::1:2:3:4:5", "::1234/64", "::12345", "::1::2", "::g", "::ffff:1.2.3.4"]) t.false(isIpv6Ending(bad), bad);
});

test("the internet may reach the device on its own port, whatever the prefix; without an ending, IPv4 only", (t) => {
  t.deepEqual(rules(withForward({})), []);
  const intent = withForward({ ipv6_ending: "::1234", port: "443" }, { protocol: "tcp+udp" });
  t.deepEqual(issues(intent), []);
  t.like(rules(intent)[0], { src: "wan", dest: "lan", dest_ip: ["::1234/-64"], dest_port: "443", proto: ["tcp", "udp"], family: "ipv6", target: "ACCEPT" });
  t.like(rules(withForward({ ipv6_ending: "::1234" }))[0], { dest_port: "27015" });
  t.is(rules(withForward({ ipv6_ending: "::1234" }, { enabled: false }))[0].enabled, false, "off with its forward");
});

test("never where it would open more than was asked: not with Only from, nor to the router", (t) => {
  t.regex(issues(withForward({ ipv6_ending: "::1234" }, { from_addresses: ["203.0.113.7"] })).join(), /ipv6_ending: not with Only from/);
  t.regex(issues(withForward({ ipv6_ending: "::1" })).join(), /the router's own/);
});

test("on a network without IPv6 it is kept, and nothing is compiled", (t) => {
  const intent = withForward({ ipv6_ending: "::1234" });
  const without = { ...intent, internet: { ...intent.internet, lines: intent.internet.lines.map((l) => ({ ...l, ipv6: { ...l.ipv6, enabled: false } })) } };
  t.deepEqual(issues(without), []);
  t.deepEqual(rules(without), []);
  const limited = { ...without, firewall: { ...without.firewall, port_forwards: without.firewall.port_forwards.map((f) => ({ ...f, from_addresses: ["203.0.113.7"] })) } };
  t.deepEqual(issues(limited), [], "ignored, so no bar to Only from: its field is greyed out");
});
