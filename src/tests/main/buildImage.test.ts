// The firmware download path, against a fake HTTP: which image is picked, that
// transient answers are retried and others not, and that a file whose size or
// sha256 is not what the build said is never kept.
import test from "ava";
import { buildOnServer, buildPatienceMs, BuildResult, downloadImage, pickSysupgradeImage } from "../../buildImage";
import { HttpResponse } from "../../platform";

const image = (name: string, type: string) => ({ name, type, sha256: "s", size: 1 });
const result = (...images: BuildResult["images"]): BuildResult => ({ bin_dir: "b", images });

test("the squashfs sysupgrade image is picked over the others", (t) => {
  const picked = pickSysupgradeImage(
    result(image("x-factory.bin", "factory"), image("x-ext4-sysupgrade.bin", "sysupgrade"), image("x-squashfs-sysupgrade.bin", "sysupgrade"))
  );
  t.is(picked.name, "x-squashfs-sysupgrade.bin");
});

test("a build with no sysupgrade image is refused, naming what it has", (t) => {
  t.throws(() => pickSysupgradeImage(result(image("x-factory.bin", "factory"))), { message: /factory/ });
});

/** A build server giving these answers in turn (the last one again and again), on a clock only sleeping moves. */
const server = (...answers: { status: number; body?: unknown }[]) => {
  const calls: string[] = [];
  const said: string[] = [];
  let clock = 0;
  const platform = {
    sleep: async (ms: number) => void (clock += ms),
    http: {
      request: async ({ method }: { method: string }): Promise<HttpResponse> => {
        const { status, body = { detail: "x" } } = answers[Math.min(calls.length, answers.length - 1)];
        calls.push(`${method} ${status}`);
        return { status, headers: {}, body: JSON.stringify(body) };
      },
      download: async () => ({ bytes: 0 }),
    },
  };
  const build = () => buildOnServer({ req: {} as never, platform, log: (line) => said.push(line), now: () => clock });
  return { build, calls, said, elapsed: () => clock, sleep: platform.sleep };
};
const accepted = { status: 202, body: { request_hash: "h" } };
const queued = (ahead: number) => ({ status: 202, body: { detail: "queued", queue_position: ahead } });
const started = { status: 202, body: { detail: "started" } };
const done = { status: 200, body: result(image("x-squashfs-sysupgrade.bin", "sysupgrade")) };
const full = { status: 529, body: { detail: "server overload" } };

const quietly = (t: { teardown: (fn: () => void) => void }) => {
  const warn = console.warn;
  console.warn = () => {};
  t.teardown(() => (console.warn = warn));
};

test.serial("a transient answer from the build server is retried", async (t) => {
  quietly(t);
  const { build, calls } = server({ status: 503 }, { status: 502 }, accepted, done);
  t.is((await build()).bin_dir, "b");
  t.deepEqual(calls, ["POST 503", "POST 502", "POST 202", "GET 200"]);
});

test("a refusal is not retried", async (t) => {
  const { build, calls } = server({ status: 400 }, accepted, done);
  await t.throwsAsync(build(), { message: /^ASU build request failed: 400 / });
  t.is(calls.length, 1);
});

test("a full queue is asked again until there is a place, said once", async (t) => {
  const { build, calls, said } = server(...Array(40).fill(full), accepted, done);
  t.is((await build()).bin_dir, "b");
  t.is(calls.filter((c) => c === "POST 529").length, 40);
  t.deepEqual(said, ["the build server's queue is full: asking again for up to 90 minutes"]);
});

test("a queue that stays full is given up on when the time is up, saying so", async (t) => {
  const { build, elapsed } = server(full);
  await t.throwsAsync(build(), { message: /^ASU build request failed: its queue stayed full: try again later$/ });
  t.true(elapsed() >= buildPatienceMs && elapsed() < buildPatienceMs + 60_000);
});

test("a build queued far longer than ten minutes is waited for, saying how far it is once a minute at most", async (t) => {
  // 180 answers, ten seconds apart: half an hour.
  const { build, said, elapsed } = server(accepted, ...Array.from({ length: 180 }, (_, i) => queued(180 - i)), started, done);
  t.is((await build()).bin_dir, "b");
  t.true(elapsed() >= 30 * 60_000);
  t.is(said[0], "queued on the build server, 180 ahead of it");
  t.is(said[1], "queued on the build server, 174 ahead of it");
  t.is(said[said.length - 1], "being built");
  t.is(said.length, 31);
});

test("a build never done is given up on when the time is up; the wait for a place counts", async (t) => {
  const { build, elapsed } = server(...Array(100).fill(full), accepted, queued(5));
  await t.throwsAsync(build(), { message: /did not finish the build in time \(request h\)/ });
  t.true(elapsed() >= buildPatienceMs && elapsed() < buildPatienceMs + 60_000);
});

test("a build done while this machine slept past the time is still taken", async (t) => {
  const s = server(accepted, done);
  const building = s.build();
  await s.sleep(buildPatienceMs * 2);
  t.is((await building).bin_dir, "b");
});

test.serial("a connection lost for a minute does not lose the place in the queue", async (t) => {
  quietly(t);
  const { build, calls } = server(accepted, queued(9), ...Array(6).fill({ status: 503 }), done);
  t.is((await build()).bin_dir, "b");
  t.is(calls.filter((c) => c.startsWith("POST")).length, 1);
});

test("a build that fails is said, not waited for", async (t) => {
  const { build } = server(accepted, queued(1), { status: 500, body: { detail: "no such package" } });
  await t.throwsAsync(build(), { message: /^ASU build failed \(status 500\): .*no such package/ });
});

const downloading = ({ bytes, sha256 }: { bytes: number; sha256: string }) => {
  const removed: string[] = [];
  const platform = {
    mkdirp: () => {},
    http: { request: async () => ({}) as HttpResponse, download: async () => ({ bytes }) },
    sha256File: async () => sha256,
    readFileHead: () => new Uint8Array([0x68, 0x73, 0x71, 0x73]),
    removeFile: (path: string) => void removed.push(path),
  };
  const download = () =>
    downloadImage({ binDir: "b", name: "x.bin", outPath: "/out/x.bin", expectedSha256: "good", expectedSize: 4, platform });
  return { download, removed };
};

test("a download whose sha256 differs from the build's is removed", async (t) => {
  const { download, removed } = downloading({ bytes: 4, sha256: "bad" });
  await t.throwsAsync(download(), { message: /sha256 mismatch/ });
  t.deepEqual(removed, ["/out/x.bin"]);
});

test("a short download is removed", async (t) => {
  const { download, removed } = downloading({ bytes: 3, sha256: "good" });
  await t.throwsAsync(download(), { message: /size mismatch/ });
  t.deepEqual(removed, ["/out/x.bin"]);
});

test("a download that matches is kept, its format named", async (t) => {
  const { download, removed } = downloading({ bytes: 4, sha256: "good" });
  t.like(await download(), { sha256: "good", magic: "squashfs" });
  t.deepEqual(removed, []);
});
