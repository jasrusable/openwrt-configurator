// The Status pages answer from what the collector kept, at once, and say
// someone is looking. No test here reads a device: the sample's addresses
// may be a real network's.
import test from "ava";
import { join } from "path";
import { nodePlatform } from "../../platforms/node";
import { jobPaths, jobRecordKey } from "../../apply/job";
import { write } from "../../store";
import {
  copyKept,
  currentStatus,
  digest,
  eventsKey,
  markWanted,
  movesKey,
  readEvents,
  readHistory,
  registryKey,
  runCollector,
  snapshotFreshMs,
  State,
} from "../../status/collector";
import type { NetworkStatus } from "../../status/network";
import { uiHandler } from "../../server/app";
import { tempDir } from "../helpers/tempDir";
import { existsSync, mkdirSync, readdirSync, utimesSync, writeFileSync } from "fs";
import { ok } from "../../result";

const get = (path: string) => ({ method: "GET", path, body: "", headers: { "x-onc": "1" } });
const api = (dir: string, now = Date.now) =>
  uiHandler({ intentPath: join(dir, "missing.json"), uiRoot: dir, platform: nodePlatform, statusDir: dir, now });

test("status is answered from a fresh snapshot without reading any device, and marks that someone is looking", async (t) => {
  const dir = tempDir("collector");
  const now = 1_000_000_000;
  const status = { connections: [], devices: [], networks: [], ssids: [], clients: { total: 0, wifi: 0 }, readAt: now - 5000 };
  writeFileSync(join(dir, "status.json"), JSON.stringify({ format: 1, value: { at: now - 5000, status } }));
  // No intent at this path: a read of the devices would fail, not answer.
  const response = await api(dir, () => now)(get("/api/status"));
  t.is(response.status, 200);
  t.deepEqual(JSON.parse(response.body), status);
  t.is(JSON.parse(nodePlatform.readTextFile(join(dir, "wanted"))).value, now);
  // Too old: no collector is running, so the request reads for itself (here, with no settings to read by).
  const stale = await api(dir, () => now + snapshotFreshMs)(get("/api/status"));
  t.is(stale.status, 404);
  t.regex(JSON.parse(stale.body).error, /No settings are saved/);
});

test("history is answered whole, or from a time on", async (t) => {
  const dir = tempDir("collector");
  writeFileSync(join(dir, "history.json"), JSON.stringify({ format: 1, value: { down: [[60_000, 1, 1], [120_000, 2, 1]] } }));
  const handle = api(dir);
  t.deepEqual(JSON.parse((await handle(get("/api/history"))).body).down.length, 2);
  t.deepEqual(JSON.parse((await handle(get("/api/history/130000"))).body), { down: [[120_000, 2, 1]] });
  t.is((await handle(get("/api/history/soon"))).status, 404);
  // 30 days at 15 minutes, beside the day.
  const quarter = 15 * 60_000;
  writeFileSync(join(dir, "history-month.json"), JSON.stringify({ format: 1, value: { down: [[quarter, 1, 4], [2 * quarter, 2, 3]] } }));
  t.deepEqual(JSON.parse((await handle(get("/api/history/month"))).body).down.length, 2);
  t.deepEqual(JSON.parse((await handle(get("/api/history/month/" + (2 * quarter + 60_000)))).body), { down: [[2 * quarter, 2, 3]] }, "the quarter hour still filling comes again");
  t.is((await handle(get("/api/history/month/soon"))).status, 404);
});

test.serial("the collector reads fast only while someone looks, and says a lasting failure once", async (t) => {
  const dir = tempDir("collector");
  let clock = 0;
  const reads: number[] = [];
  const errors: string[] = [];
  const error = console.error;
  console.error = (message: string) => errors.push(message);
  t.teardown(() => (console.error = error));
  // No intent: every read fails at once, which is all this needs to count reads.
  // Each read starts by looking for the settings file: counted there.
  const platform = { ...nodePlatform, fileMode: (path: string) => (path.endsWith("missing.json") && reads.push(clock), nodePlatform.fileMode(path)), sleep: async (ms: number) => void (clock += ms) };
  await runCollector({ intentPath: join(dir, "missing.json"), platform, dir, now: () => clock, stop: () => clock >= 300_000 });
  t.deepEqual(reads, [0, 60_000, 120_000, 180_000, 240_000], "nobody looking: once a minute");
  t.is(errors.length, 1);
  markWanted(platform, dir, 0);
  reads.length = 0;
  clock = 0;
  await runCollector({ intentPath: join(dir, "missing.json"), platform, dir, now: () => clock, stop: () => clock >= 60_000 });
  t.deepEqual(reads, [0, 10_000, 20_000, 30_000, 40_000, 50_000], "someone looking: every ten seconds");
  t.deepEqual(readHistory(platform, dir), {});
});

test("while an apply runs, status is what was read before, marked so, and no device is read", async (t) => {
  const dir = tempDir("collector");
  const intentPath = join(dir, "missing.json");
  // A job starting: its lock taken, its record written, no pid yet (src/apply/job.ts).
  mkdirSync(jobPaths(intentPath).lock, { recursive: true });
  write(nodePlatform, jobRecordKey(jobPaths(intentPath).dir), { runId: "r", startedAt: Date.now() });
  const handle = api(dir);
  const none = await handle(get("/api/status"));
  t.is(none.status, 409, "nothing kept, and nothing read: the apply is why");
  t.regex(JSON.parse(none.body).error, /being applied/);
  const status = { connections: [], devices: [], networks: [], ssids: [], clients: { total: 0, wifi: 0 }, readAt: 1 };
  writeFileSync(join(dir, "status.json"), JSON.stringify({ format: 1, value: { at: 1, status } }));
  const kept = await handle(get("/api/status"));
  t.is(kept.status, 200, "however old");
  t.deepEqual(JSON.parse(kept.body), { ...status, applying: true });
});

test("while an upgrade only waits for its images, status is still read; from its first step on a device, not", async (t) => {
  const dir = tempDir("collector");
  const intentPath = join(dir, "missing.json");
  const paths = jobPaths(intentPath);
  mkdirSync(paths.lock, { recursive: true });
  write(nodePlatform, jobRecordKey(paths.dir), { runId: "r", startedAt: Date.now() });
  const says = (...events: object[]) => writeFileSync(paths.events, events.map((e) => JSON.stringify({ at: 1, ...e })).join("\n") + "\n");
  const handle = api(dir);
  const building = [{ device: "ap", firmware: "building" }, { device: "router", firmware: "building" }];
  says(...building);
  // Read for itself, as with no apply (here, with no settings to read by).
  t.is((await handle(get("/api/status"))).status, 404);
  says(...building, { device: "ap", firmware: "downloading" });
  t.is((await handle(get("/api/status"))).status, 409);
  says(...building, { device: "ap", step: "planning" });
  t.is((await handle(get("/api/status"))).status, 409);
});

test.serial("the collector goes on after a read that throws, and says it once", async (t) => {
  const dir = tempDir("collector");
  let clock = 0;
  let calls = 0;
  const errors: string[] = [];
  const error = console.error;
  console.error = (message: string) => errors.push(message);
  t.teardown(() => (console.error = error));
  const platform = { ...nodePlatform, sleep: async (ms: number) => void (clock += ms) };
  await runCollector({
    intentPath: join(dir, "missing.json"),
    platform,
    dir,
    now: () => clock,
    stop: () => clock >= 180_000,
    collect: async ({ state }) => {
      calls++;
      if (calls < 3) throw new Error("No space left on device");
      return ok(state);
    },
  });
  t.is(calls, 3, "read again each minute");
  t.deepEqual(errors, ["Reading status: No space left on device"]);
});

test("a read knows whether someone is looking: only then is an outside service asked", async (t) => {
  const dir = tempDir("collector");
  let clock = 1_000_000;
  const start = clock;
  const reads: { at: number; watched?: boolean }[] = [];
  await runCollector({
    intentPath: join(dir, "missing.json"),
    platform: { ...nodePlatform, sleep: async (ms: number) => void (clock += ms) },
    dir,
    now: () => clock,
    stop: () => clock - start > 130_000,
    collect: async ({ state, watched }) => {
      reads.push({ at: clock - start, watched });
      if (reads.length === 2) markWanted(nodePlatform, dir, clock);
      return ok(state);
    },
  });
  t.deepEqual(reads.slice(0, 4), [
    { at: 0, watched: false },
    { at: 60_000, watched: false },
    { at: 70_000, watched: true },
    { at: 80_000, watched: true },
  ]);
});

test("a router's history goes to its flash every six hours, not more often", async (t) => {
  const [dir, persistDir] = [tempDir("collector"), tempDir("collector")];
  const hour = 3_600_000;
  let clock = 0;
  const copies: number[] = [];
  const platform = {
    ...nodePlatform,
    onStop: () => {},
    sleep: async (ms: number) => void (clock += ms),
    writeFileAtomic: (path: string, text: string, mode: number) => {
      if (path === `${persistDir}/events.json`) copies.push(clock);
      nodePlatform.writeFileAtomic(path, text, mode);
    },
  };
  write(nodePlatform, eventsKey(dir), []);
  await runCollector({
    intentPath: join(dir, "missing.json"),
    platform,
    dir,
    persistDir,
    now: () => clock,
    tickMs: hour / 2,
    stop: () => clock > 13 * hour,
    collect: async ({ state }) => ok(state),
  });
  t.deepEqual(copies, [6 * hour, 12 * hour]);
});

const network = (over: Partial<NetworkStatus> = {}): NetworkStatus => ({
  internet: { up: true, ipv4: [], ipv6: [] },
  connections: [{ id: "wan", name: "Fibre", up: true, works: true, ipv4: [], ipv6: [], uptime: 100, inUse: true }],
  devices: [{ name: "loft", role: "access-point" }],
  networks: [],
  ssids: [],
  clients: { total: 0, wifi: 0 },
  unexpected: { interfaces: [], ssids: [] },
  deviceViews: [{ name: "loft", role: "access-point", reachable: true, uptime: 100, ports: [] }],
  radios: [{ accessPoint: "loft", ifname: "phy1-ap0", band: "5 GHz", clients: 1, airtime: { active: 1_000_000, busy: 100_000 } }],
  clientList: [],
  reservations: [],
  ...over,
});

const phone = { mac: "a4:83:e7:00:00:01", name: "Phone", ipv6: [], network: "lan", connection: { kind: "wifi" as const, accessPoint: "loft", signal: -60, txRate: 400 }, state: "online" as const, reserved: false, heardBy: [] };

test("a read digested: busy from two reads, clients remembered and the new one told, what changed told, numbers in the history", (t) => {
  const empty: State = { histories: { day: {}, month: {} }, counts: {} };
  const t0 = 10_000_000;
  const first = digest({ read: network(), at: t0, state: empty });
  t.deepEqual(first.snapshot.status.events, []);
  t.is(first.snapshot.status.radios?.[0].busy, undefined, "one read: not yet");
  const second = digest({
    read: network({
      connections: [{ id: "wan", name: "Fibre", up: false, ipv4: [], ipv6: [], inUse: false }],
      // Its clock moved on with the reads: no restart.
      deviceViews: [{ name: "loft", role: "access-point", reachable: true, uptime: 100 + 15 * 60, ports: [] }],
      radios: [{ accessPoint: "loft", ifname: "phy1-ap0", band: "5 GHz", clients: 1, airtime: { active: 1_010_000, busy: 104_000 } }],
      clientList: [phone],
    }),
    at: t0 + 15 * 60_000,
    state: first.state,
    networkName: (id) => (id === "lan" ? "Home" : undefined),
  });
  const status = second.snapshot.status;
  t.is(status.radios?.[0].busy, 40);
  t.deepEqual(status.events?.map((e) => e.text), ["Fibre went down", "New device: Phone on Home"], "both seen by this read");
  t.like(status.clientList?.[0], { mac: phone.mac, new: true, firstSeen: t0 + 15 * 60_000 });
  t.deepEqual(second.state.histories.day["line:wan"]?.map((p) => p[1]), [1, 0]);
  t.deepEqual(second.state.histories.day["busy:loft:5 GHz"]?.map((p) => p[1]), [40]);
  t.deepEqual(Object.keys(second.state.clientHistory ?? {}).sort(), ["rate:a4:83:e7:00:00:01", "signal:a4:83:e7:00:00:01"]);
  // An apply that ended is told once, by when it started.
  const applied = { at: t0, kind: "apply" as const, severity: "ok" as const, subject: "app:apply", text: "Settings applied" };
  const third = digest({
    read: network({ clientList: [phone], deviceViews: [{ name: "loft", role: "access-point", reachable: true, uptime: 100 + 16 * 60, ports: [] }] }),
    at: t0 + 16 * 60_000,
    state: second.state,
    applied,
  });
  t.is(third.state.applyTold, t0);
  t.true(third.snapshot.status.events?.some((e) => e.text === "Settings applied"));
});

test("what is worth keeping is copied from RAM to flash, and back at the next start only where RAM has none", (t) => {
  const ram = tempDir("collector-ram");
  const flash = tempDir("collector-flash");
  const events = [{ at: 1, kind: "line" as const, severity: "problem" as const, subject: "line:wan", text: "Fibre went down" }];
  write(nodePlatform, eventsKey(ram), events);
  writeFileSync(join(ram, "status.json"), JSON.stringify({ format: 1, value: { at: 1, status: {} } }));
  copyKept(nodePlatform, ram, flash);
  t.deepEqual(readEvents(nodePlatform, flash), events);
  t.false(existsSync(join(flash, "status.json")), "the snapshot is read again in seconds: never on flash");
  // After a reboot RAM is empty: taken from flash. A newer RAM copy is left as it is.
  const rebooted = tempDir("collector-ram");
  copyKept(nodePlatform, flash, rebooted, true);
  t.deepEqual(readEvents(nodePlatform, rebooted), events);
  write(nodePlatform, eventsKey(rebooted), []);
  copyKept(nodePlatform, flash, rebooted, true);
  t.deepEqual(readEvents(nodePlatform, rebooted), []);
});

test("events are answered whole or from a time on; one client as remembered, with its own series and moves", async (t) => {
  const dir = tempDir("collector");
  const e = (at: number) => ({ at, kind: "line" as const, severity: "info" as const, subject: "line:wan", text: `at ${at}` });
  write(nodePlatform, eventsKey(dir), [e(3000), e(2000), e(1000)]);
  write(nodePlatform, registryKey(dir), { since: 0, clients: { [phone.mac]: { mac: phone.mac, firstSeen: 5, lastSeen: 9, name: "Phone" } } });
  const roam = { at: 7, kind: "roamed" as const, text: "Roamed from loft to lounge", accessPoint: "lounge" };
  write(nodePlatform, movesKey(dir), { places: {}, byClient: { [phone.mac]: [roam] } });
  writeFileSync(join(dir, "client-history.json"), JSON.stringify({ format: 1, value: { [`signal:${phone.mac}`]: [[0, -60, 1]], "signal:other": [[0, -80, 1]] } }));
  const handle = api(dir);
  t.is(JSON.parse((await handle(get("/api/events"))).body).length, 3);
  t.deepEqual(JSON.parse((await handle(get("/api/events/1500"))).body).map((x: { at: number }) => x.at), [3000, 2000]);
  const one = JSON.parse((await handle(get(`/api/clients/${encodeURIComponent(phone.mac.toUpperCase())}`))).body);
  t.deepEqual(one, { known: { mac: phone.mac, firstSeen: 5, lastSeen: 9, name: "Phone" }, history: { signal: [[0, -60, 1]] }, moves: [roam] });
  t.is((await handle(get("/api/clients/../../etc"))).status, 404);
});

test("the hourly work runs beside the reads: one that never answers holds none of them up", async (t) => {
  const dir = tempDir("collector");
  let clock = 0;
  let calls = 0;
  let asks = 0;
  // The loop's ticks pass; the hourly work's own time limit never does here.
  const platform = { ...nodePlatform, sleep: (ms: number) => (ms > 60_000 ? new Promise<void>(() => {}) : ((clock += ms), Promise.resolve())) };
  await runCollector({
    intentPath: join(dir, "missing.json"),
    platform,
    dir,
    now: () => clock,
    stop: () => clock >= 180_000,
    collect: async ({ state }) => (calls++, ok(state)),
    everyHour: () => (asks++, new Promise(() => {})),
  });
  t.is(calls, 3, "read each minute all the same");
  t.is(asks, 1);
});

test("requests with no collector share one read of the devices, not one each", async (t) => {
  const dir = tempDir("collector");
  const intentPath = join(dir, "missing.json");
  let reads = 0;
  // Each read starts by looking for the settings file: counted there.
  const platform = { ...nodePlatform, fileMode: (path: string) => (path === intentPath && reads++, nodePlatform.fileMode(path)) };
  const answers = await Promise.all([1, 2, 3].map(() => currentStatus({ intentPath, platform, dir })));
  t.is(reads, 1);
  t.deepEqual(new Set(answers.map((a) => (a.ok ? "read" : a.error.message))).size, 1, "each told the one read's answer");
});

test("a device that did not answer once: its clients stay where they were, and it is not yet called unreachable; the router not answering says nothing of anyone", (t) => {
  const t0 = 10_000_000;
  const empty: State = { histories: { day: {}, month: {} }, counts: {} };
  const router = { name: "router", role: "router", reachable: true, uptime: 100, ports: [] };
  const loft = { name: "loft", role: "access-point", reachable: true, uptime: 100, ports: [] };
  const away = { ...loft, reachable: false, uptime: undefined };
  const unreachable = (name: string) => ({ id: `unreachable:${name}`, severity: "problem" as const, title: "", detail: "" });
  const seenByRouter = { ...phone, connection: { kind: "wired" as const } };
  const first = digest({ read: network({ clientList: [phone], deviceViews: [router, loft] }), at: t0, state: empty });
  const missed = digest({ read: network({ clientList: [seenByRouter], deviceViews: [router, away], attention: [unreachable("loft")] }), at: t0 + 60_000, state: first.state });
  t.like(missed.snapshot.status.clientList?.[0].connection, { kind: "wifi", accessPoint: "loft" });
  t.deepEqual(missed.snapshot.status.attention, []);
  const again = digest({ read: network({ clientList: [seenByRouter], deviceViews: [router, away], attention: [unreachable("loft")] }), at: t0 + 120_000, state: missed.state });
  t.is(again.snapshot.status.attention?.length, 1, "twice in a row: said");
  t.deepEqual(again.state.moves?.byClient, {}, "and its clients went nowhere");
  const dark = [1, 2, 3].reduce(
    (state, i) => digest({ read: network({ internet: undefined, clientList: [], deviceViews: [{ ...router, reachable: false }, away] }), at: t0 + i * 60_000, state }).state,
    first.state
  );
  t.deepEqual(dark.moves?.byClient, {}, "nobody left");
  t.is(dark.histories.day.internet?.length, 1, "a gap in the graph, not a zero");
});

test("a restart while no collector ran is told at its first read: this app's own router's, after a power cut", async (t) => {
  const state = (uptimes: Record<string, number>): State => ({ histories: { day: {}, month: {} }, counts: {}, uptimes });
  const told = (kept: number) => digest({ read: network(), at: 10_000_000, state: state({ loft: kept }) }).snapshot.status.events?.map((e) => e.text);
  t.deepEqual(told(86_400), ["loft restarted"]);
  t.deepEqual(told(40), [], "only this app was restarted");
});

test("what a killed write left is removed once old, and nothing else", async (t) => {
  const dir = tempDir("collector-cut");
  const old = new Date(Date.now() - 2 * 3_600_000);
  for (const name of ["history.json.onc-tmp-m1abc-x9f2", "mine.txt"]) {
    writeFileSync(join(dir, name), "x");
    utimesSync(join(dir, name), old, old);
  }
  writeFileSync(join(dir, "events.json.onc-tmp-m1abd-x9f3"), "being written");
  await runCollector({ intentPath: join(dir, "missing.json"), platform: nodePlatform, dir, stop: () => true });
  t.deepEqual(readdirSync(dir).filter((n) => /mine|tmp/.test(n)).sort(), ["events.json.onc-tmp-m1abd-x9f3", "mine.txt"]);
});
