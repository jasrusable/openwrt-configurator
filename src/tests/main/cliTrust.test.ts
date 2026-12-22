// From a terminal, `provision` of an intent finds its devices as the web UI
// does (src/locate.ts): an access point known only by name, never pinned, is
// refused before anything connects to that name, and nothing is applied.
// `trust` is how such a device is met there: by address, its key confirmed.
import test from "ava";
import { join } from "path";
import { readFileSync, writeFileSync } from "fs";
import { main } from "../../cli";
import { nodePlatform } from "../../platforms/node";
import { sampleIntentJson } from "../helpers/fixtures";
import { tempDir } from "../helpers/tempDir";
import { stock, stockKey } from "../helpers/stockDevice";
import { readFacts, withLocatedAddresses, writeFacts } from "../../deviceFacts";
import { fingerprintOf } from "../../sshFingerprint";
import { loadConfigOrThrow } from "../../loadConfig";

test("provision of an intent refuses an access point never pinned, before connecting to its name", async (t) => {
  const dir = tempDir("cli-trust");
  const intent = sampleIntentJson();
  // An address no network here uses, though nothing is reached anyway.
  const intentPath = join(dir, "intent.json");
  writeFileSync(intentPath, JSON.stringify(intent).replace(/10\.0\.0\./g, "10.254.0."), { mode: 0o600 });
  const tried: string[] = [];
  const platform = {
    ...nodePlatform,
    env: (name: string) => (name === "ONC_KNOWN_HOSTS" ? join(dir, "known_hosts") : nodePlatform.env(name)),
    connect: async (target: { host?: string }) => {
      tried.push(target.host ?? "");
      throw new Error("unreachable in this test");
    },
  };
  const error = await t.throwsAsync(() => main({ argv: ["provision", intentPath], platform }));
  t.regex(error!.message, /Not applied: [\s\S]*could not be found safely[\s\S]*not tried, no host key on record/);
  t.false(tried.some((host) => /\.lan$/.test(host)), "the name was never connected to");
});

/** Settings written by hand, their access point (home-ap-1) never met; what is answered to the question, and what was asked. */
const byHand = (answer = 1) => {
  const { platform, targets } = stock({ key: false });
  const intentPath = join(tempDir("cli-trust"), "intent.json");
  writeFileSync(intentPath, JSON.stringify(sampleIntentJson()), { mode: 0o600 });
  const asked: string[] = [];
  const asking = { ...platform, runInteractive: async (argv: string[]) => (asked.push(argv[argv.length - 1]), answer) };
  const trust = (...more: string[]) => main({ argv: ["trust", intentPath, "home-ap-1", "10.0.0.143", ...more], platform: asking });
  const pinned = () => readFileSync(platform.env("ONC_KNOWN_HOSTS")!, "utf8");
  return { platform, targets, intentPath, asked, trust, pinned };
};
const fingerprint = fingerprintOf(stockKey)!;

test.serial("trust: a device listed by hand is pinned once agreed to, and an apply then finds it, held to that key", async (t) => {
  const { platform, targets, intentPath, asked, trust, pinned } = byHand(0);
  await trust();
  t.deepEqual(asked, ["Trust it as home-ap-1?"]);
  t.is(pinned(), `10.0.0.143 ssh-ed25519 ${stockKey}\n`);
  targets.length = 0;
  const { plan } = await loadConfigOrThrow({ path: intentPath, platform });
  const located = await withLocatedAddresses(plan, intentPath, platform);
  t.is(located.unreached.find((u) => u.hostname === "home-ap-1")?.error, undefined);
  t.is(located.plan.devices.find((d) => d.hostname === "home-ap-1")?.ipaddr, "10.0.0.143");
  t.is(targets.find((target) => target.host === "10.0.0.143")?.hostKey?.key, stockKey);
});

test.serial("trust: declined, or not the fingerprint given, trusts nothing", async (t) => {
  const { platform, intentPath, asked, trust, pinned } = byHand(1);
  await t.throwsAsync(() => trust(), { message: /Nothing was trusted/ });
  await t.throwsAsync(() => trust("--fingerprint", "SHA256:another"), { message: /not the key it showed/ });
  t.is(pinned(), "");
  t.is(readFacts(platform, intentPath, ["home-ap-1"])["home-ap-1"], undefined);
  t.is(asked.length, 1, "a fingerprint given is not asked about");
});

test.serial("trust --fingerprint: replaced hardware takes its name; a box that is another device does not", async (t) => {
  const { platform, intentPath, trust, pinned } = byHand();
  const facts = { readAt: 1, schema: { name: "x", version: "25.12.5" } };
  writeFacts(platform, intentPath, { ...facts, hostname: "home-router", macs: ["aa:00:00:00:00:43"] });
  await t.throwsAsync(() => trust("--fingerprint", fingerprint), { message: /This is home-router, not home-ap-1/ });
  t.is(pinned(), "");
  writeFacts(platform, intentPath, { ...facts, hostname: "home-router", macs: ["aa:00:00:00:00:01"] });
  writeFacts(platform, intentPath, { ...facts, hostname: "home-ap-1", macs: ["aa:00:00:00:00:02"] });
  await trust("--fingerprint", fingerprint);
  t.is(readFacts(platform, intentPath, ["home-ap-1"])["home-ap-1"]?.hostKey?.key, stockKey);
});

test.serial("trust: by address only, for a device in the file", async (t) => {
  const { platform, targets, intentPath } = byHand();
  const run = (name: string, address: string) => main({ argv: ["trust", intentPath, name, address], platform });
  await t.throwsAsync(() => run("nobody", "10.0.0.143"), { message: /nobody is not in Hardware/ });
  await t.throwsAsync(() => run("home-ap-1", "home-ap-1.lan"), { message: /Give its IP address/ });
  t.is(targets.length, 0, "nothing was connected to");
});

test.serial("the device the app runs on, its address changed in the settings: found where it is, to be followed to the new one", async (t) => {
  const { platform } = stock({ key: false });
  const intentPath = join(tempDir("cli-trust"), "intent.json");
  writeFileSync(intentPath, JSON.stringify(sampleIntentJson()), { mode: 0o600 });
  writeFacts(platform, intentPath, { hostname: "home-ap-1", readAt: 1, address: "192.0.2.1", schema: { name: "zyxel,nwa50ax-pro", version: "25.12.5" } });
  // A shell on itself shows no host key, so none is on record.
  const elsewhere = join(tempDir("cli-trust"), "none");
  const here: typeof platform = {
    ...platform,
    isOwnAddress: (address) => address === "192.0.2.1",
    connect: (target) => platform.connect({ ...target, knownHostsFile: elsewhere }),
  };
  const { plan } = await loadConfigOrThrow({ path: intentPath, platform: here });
  const moved = { ...plan, devices: plan.devices.filter((d) => d.hostname === "home-ap-1").map((d) => ({ ...d, ipaddr: "192.0.2.9" })) };
  const located = await withLocatedAddresses(moved, intentPath, here);
  t.deepEqual(located.unreached, []);
  t.is(located.plan.devices[0].ipaddr, "192.0.2.1");
  t.deepEqual([located.hostKeys, located.alsoAt], [{}, { "home-ap-1": ["192.0.2.9"] }]);
});
