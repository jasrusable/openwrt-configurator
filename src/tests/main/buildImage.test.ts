// The firmware download path, against a fake HTTP: which image is picked, that
// transient answers are retried and others not, and that a file whose size or
// sha256 is not what the build said is never kept.
import test from "ava";
import { buildOnServer, buildPatienceMs, BuildResult, downloadImage, pickSysupgradeImage, stoppedWaiting } from "../../buildImage";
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

test("a transient answer from the build server is retried", async (t) => {
  const { build, calls } = server({ status: 503 }, { status: 502 }, accepted, done);
  t.is((await build()).bin_dir, "b");
  t.deepEqual(calls, ["POST 503", "POST 502", "POST 202", "GET 200"]);
});

test("a refusal is not retried", async (t) => {
  const { build, calls } = server({ status: 400 }, accepted, done);
  await t.throwsAsync(build(), { message: /^ASU refused the build \(status 400\): x$/ });
  t.is(calls.length, 1);
});

test("a full queue is asked again until there is a place, saying how long for, once a minute", async (t) => {
  const { build, calls, said } = server(...Array(40).fill(full), accepted, done);
  t.is((await build()).bin_dir, "b");
  t.is(calls.filter((c) => c === "POST 529").length, 40);
  t.is(said[0], "the build server's queue is full: asking again for up to 90 minutes");
  t.is(said[1], "the build server's queue is full: asking again for up to 89 minutes");
  t.is(said.length, 10, "forty tries, fifteen seconds apart");
});

test("a queue that stays full is given up on when the time is up, saying so", async (t) => {
  const { build, elapsed } = server(full);
  await t.throwsAsync(build(), { message: /^the build server's queue stayed full: try again later$/ });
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

test("a connection lost for a minute does not lose the place in the queue", async (t) => {
  const { build, calls } = server(accepted, queued(9), ...Array(6).fill({ status: 503 }), done);
  t.is((await build()).bin_dir, "b");
  t.is(calls.filter((c) => c.startsWith("POST")).length, 1);
});

test("a build that fails is said, not waited for", async (t) => {
  const { build } = server(accepted, queued(1), { status: 500, body: { detail: "no such package" } });
  await t.throwsAsync(build(), { message: /^ASU build failed \(status 500\): no such package$/ });
});

test("a failed build is said in ASU's words and the end of its output, not its traceback", async (t) => {
  const stderr = "Loading\n\nERROR: unable to select packages:\n  wpad-x (no such package)\nTraceback (most recent call last):\n  File x\nRuntimeError";
  const { build } = server(accepted, { status: 500, body: { detail: "Error: Impossible package selection", stderr } });
  const error = await t.throwsAsync(build());
  t.true(error!.message.endsWith("Error: Impossible package selection\nLoading\nERROR: unable to select packages:\n  wpad-x (no such package)"));
});

test("a build the server forgot (done while this machine slept, or a restart) is asked for again", async (t) => {
  const { build, calls, said } = server(accepted, queued(4), { status: 404 }, accepted, done);
  t.is((await build()).bin_dir, "b");
  t.deepEqual(calls, ["POST 202", "GET 202", "GET 404", "POST 202", "GET 200"]);
  t.is(said[1], "the build server no longer knows the build: asking for it again");
});

test("answers that are none (asked too often, a proxy's error page) are asked again, whether it was asked for or after", async (t) => {
  const crash = { status: 500, body: "Internal Server Error" };
  const { build, said } = server(...Array(6).fill({ status: 503 }), accepted, queued(3), { status: 429 }, crash, queued(2), done);
  t.is((await build()).bin_dir, "b");
  t.is(said[0], "the build server did not answer (status 503): asking again");
  t.is(said[said.length - 1], "queued on the build server, 2 ahead of it", "what is said last is where it is, not old trouble");
});

test("a server that answers nothing for a quarter of an hour is given up on", async (t) => {
  const { build, elapsed } = server(accepted, { status: 503 });
  await t.throwsAsync(build(), { message: /^the build server does not answer \(status 503\): try again later$/ });
  t.true(elapsed() >= 15 * 60_000 && elapsed() < 17 * 60_000);
});

test("time this machine sleeps is not time waited", async (t) => {
  const s = server(accepted, ...Array(20).fill(queued(1)), done);
  const building = s.build();
  await s.sleep(buildPatienceMs * 3);
  t.is((await building).bin_dir, "b");
});

test("a wait asked to stop ends within seconds, asking nothing more", async (t) => {
  let clock = 0;
  const asked: number[] = [];
  const platform = {
    sleep: async (ms: number) => void (clock += ms),
    http: {
      request: async (): Promise<HttpResponse> => (asked.push(clock), { status: 529, headers: {}, body: "{}" }),
      download: async () => ({ bytes: 0 }),
    },
  };
  await t.throwsAsync(buildOnServer({ req: {} as never, platform, now: () => clock, stopped: () => clock >= 16_000 }), { message: stoppedWaiting });
  t.deepEqual(asked, [0, 15_000]);
  t.true(clock <= 18_000);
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
