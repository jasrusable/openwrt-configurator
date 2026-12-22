import { z } from "zod";
import { attempt, messageOf } from "./result";
import { downloadsUrl, findProfile } from "./firmware/profiles";
import { dirname } from "./posixPath";
import { HttpResponse, NetworkError, Platform } from "./platform";

type Http = Pick<Platform, "http" | "sleep">;

/** ASU's answer when its queue is full: nothing was queued, and places open all the time. */
const queueFullStatus = 529;

/**
 * How long one image may take, waiting for a place in ASU's queue and in it
 * included: when it is full (200 builds) it is half an hour long or more.
 */
export const buildPatienceMs = 90 * 60_000;
/** How long the server may go without a usable answer: past it, this is no blip. */
const troublePatienceMs = 15 * 60_000;
const queueFullRetryMs = 15_000;
const queuedPollMs = 10_000;
const buildingPollMs = 3_000;
const troubleRetryMaxMs = 30_000;
/** How often a wait says how far it is. */
const sayEveryMs = 60_000;
/** A wait is slept in naps this long, so one asked to stop does at once. */
const napMs = 2_000;
/** The most one turn of a wait counts for: the machine slept through the rest (or its clock was set). */
const turnMaxMs = 120_000;

const minutes = (ms: number) => Math.round(ms / 60_000);

const parseBody = (body: string): unknown => {
  try {
    return JSON.parse(body);
  } catch {
    return body;
  }
};

/** One HTTP call. A status outside `accept` throws. */
const request = async ({
  method,
  url,
  json,
  accept,
  platform,
}: {
  method: "GET" | "POST";
  url: string;
  json?: unknown;
  accept: number[];
  platform: Http;
}): Promise<HttpResponse & { data: unknown }> => {
  const response = await platform.http.request({ method, url, json });
  const data = parseBody(response.body);
  if (!accept.includes(response.status)) {
    throw new Error(`${method} ${url} failed with status ${response.status}`);
  }
  return { ...response, data };
};

const ASU_BASE = "https://sysupgrade.openwrt.org";

/** Where ASU serves a built image: what a device upgrading itself downloads. */
export const asuImageUrl = (binDir: string, name: string) => `${ASU_BASE}/store/${binDir}/${name}`;

const overviewSchema = z.object({
  profiles: z.array(
    z.object({
      id: z.string(),
      target: z.string(),
    })
  ),
});

let overviewCache: Record<string, { id: string; target: string }[]> = {};

/**
 * A board's target and image profile at a release, for a config that names
 * only its model (an intent's facts give the target: firmware/builds.ts).
 * The release's overview narrows the targets to those with a profile named
 * like the board (linksys,e8450: linksys_e8450, linksys_e8450-ubi); the
 * profile is then the one whose supported boards name it, as for an intent
 * (firmware/profiles.ts findProfile).
 */
export const getProfileTarget = async ({
  version,
  modelId,
  platform,
}: {
  version: string;
  modelId: string;
  platform: Http;
}): Promise<{ profile: string; target: string }> => {
  if (!overviewCache[version]) {
    const response = await request({
      method: "GET",
      url: `${downloadsUrl(version)}/.overview.json`,
      platform,
      accept: [200],
    });
    overviewCache[version] = overviewSchema.parse(response.data).profiles;
  }
  const named = modelId.replace(",", "_");
  const targets = [...new Set(overviewCache[version].filter((p) => p.id === named || p.id.startsWith(`${named}-`)).map((p) => p.target))];
  for (const target of targets) {
    const found = await attempt(() => findProfile({ version, target, board: modelId, platform }), messageOf);
    if (found.ok) return { profile: found.value, target };
  }
  throw new Error(`No profile for ${modelId} found in OpenWrt ${version}. Check the model_id and version.`);
};

const buildImageSchema = z.object({
  name: z.string(),
  sha256: z.string(),
  type: z.string(),
  size: z.number().optional(),
});

const buildResultSchema = z.object({
  bin_dir: z.string(),
  images: z.array(buildImageSchema),
});

export type BuildResult = z.infer<typeof buildResultSchema>;

export type BuildRequest = {
  version: string;
  target: string;
  profile: string;
  packages: string[];
  defaults: string;
};

/** Where a build not done yet is: how many are ahead of it, while it is queued. */
const queuedSchema = z.object({ detail: z.literal("queued"), queue_position: z.number().optional() });

/** ASU's own words for a failure: what it was, and the end of the image builder's output (not of ASU's traceback after it). */
const asuWords = (data: unknown): string => {
  if (!data || typeof data !== "object") return String(data);
  const { detail, stderr } = data as { detail?: unknown; stderr?: unknown };
  if (typeof detail !== "string") return JSON.stringify(data);
  const output = typeof stderr === "string" ? stderr.split("Traceback (most recent call last)")[0] : "";
  return [detail, ...output.split("\n").filter((line) => line.trim()).slice(-8)].join("\n");
};

/** Why an answer is none (a proxy's or a crash's, or asked too often), if so: asked again. ASU's own failures say a `detail`. */
const notAnswered = ({ status }: HttpResponse, data: unknown): string | undefined =>
  [429, 502, 503, 504].includes(status) || (status >= 500 && status !== queueFullStatus && !(data as { detail?: unknown } | null)?.detail)
    ? `status ${status}`
    : undefined;

/** What a wait that was asked to stop ends with. */
export const stoppedWaiting = "no longer waited for";

/**
 * One image built on ASU, waited for: a place in its queue, its turn, and the
 * build. Whatever goes wrong meanwhile that may pass (this machine asleep or
 * offline, the server restarting) is asked again: ASU names a build by what
 * went into it, so asking anew finds the same one, or its place in the queue.
 */
export const buildOnServer = async ({
  req,
  platform,
  log = () => {},
  now = Date.now,
  stopped = () => false,
}: {
  req: BuildRequest;
  platform: Http;
  log?: (line: string) => void;
  now?: () => number;
  /** Asked throughout: once true, the wait ends (`stoppedWaiting`). */
  stopped?: () => boolean;
}): Promise<BuildResult> => {
  /** The build asked for; none until ASU took it, or once it forgot it. */
  let requestHash: string | undefined;
  let waited = 0;
  let turnFrom = now();
  let trouble: { since: number; tries: number } | undefined;
  let said: { at: number; what: string; line: string } | undefined;

  /** What it waits for, said as that changes; how far it is, once a minute. */
  const say = (what: string, line: string) => {
    if (line === said?.line || (what === said?.what && waited - said.at < sayEveryMs)) return;
    log(line);
    said = { at: waited, what, line };
  };
  const pause = async (ms: number) => {
    for (let left = ms; left > 0 && !stopped(); left -= napMs) await platform.sleep(Math.min(napMs, left));
  };
  const ask = async () => {
    const url = `${ASU_BASE}/api/v1/build`;
    const answer = await attempt(
      () => platform.http.request(requestHash ? { method: "GET", url: `${url}/${requestHash}` } : { method: "POST", url, json: req }),
      (e) => ({ transient: (e as Partial<NetworkError>)?.transient === true, why: messageOf(e) })
    );
    if (!answer.ok) {
      if (!answer.error.transient) throw new Error(`ASU could not be asked: ${answer.error.why}`);
      return { status: 0, data: undefined, headers: {} as Record<string, string>, unanswered: answer.error.why };
    }
    const data = parseBody(answer.value.body);
    return { ...answer.value, data, unanswered: notAnswered(answer.value, data) };
  };

  for (;;) {
    if (stopped()) throw new Error(stoppedWaiting);
    const { status, data, headers, unanswered } = await ask();
    const at = now();
    waited += Math.min(Math.max(at - turnFrom, 0), turnMaxMs);
    turnFrom = at;
    const late = waited >= buildPatienceMs;

    if (unanswered) {
      trouble = { since: trouble?.since ?? waited, tries: (trouble?.tries ?? 0) + 1 };
      if (late || waited - trouble.since >= troublePatienceMs) throw new Error(`the build server does not answer (${unanswered}): try again later`);
      say("trouble", `the build server did not answer (${unanswered}): asking again`);
      await pause(Math.min(1000 * 2 ** (trouble.tries - 1), troubleRetryMaxMs));
      continue;
    }
    trouble = undefined;

    if (status === queueFullStatus) {
      if (late) throw new Error("the build server's queue stayed full: try again later");
      say("full", `the build server's queue is full: asking again for up to ${minutes(buildPatienceMs - waited)} minutes`);
      await pause(queueFullRetryMs);
      continue;
    }

    if (!requestHash) {
      if (status !== 200 && status !== 202) {
        const words = asuWords(data);
        const hint =
          status === 400 && words.toLowerCase().includes("defaults")
            ? " The server may have allow_defaults=false; if you control it, enable that setting."
            : "";
        throw new Error(`ASU refused the build (status ${status}): ${words}${hint}`);
      }
      requestHash = (data as { request_hash?: string } | null)?.request_hash || headers["x-request-hash"];
      if (!requestHash) throw new Error(`ASU build response missing request_hash: ${JSON.stringify(data)}`);
      continue;
    }

    if (status === 200) return buildResultSchema.parse(data);
    if (status !== 202 && status !== 404) throw new Error(`ASU build failed (status ${status}): ${asuWords(data)}`);
    if (late) throw new Error(`ASU did not finish the build in time (request ${requestHash}): its queue may be long, try again later`);
    if (status === 404) {
      // Done and forgotten (it keeps one with a first-boot script for half an hour), or the server started afresh.
      say("forgotten", "the build server no longer knows the build: asking for it again");
      requestHash = undefined;
      await pause(queuedPollMs);
      continue;
    }
    const queued = queuedSchema.safeParse(data);
    if (!queued.success) say("building", "being built");
    else {
      const ahead = queued.data.queue_position;
      say("queued", ahead === undefined ? "queued on the build server" : `queued on the build server, ${ahead} ahead of it`);
    }
    await pause(queued.success ? queuedPollMs : buildingPollMs);
  }
};

const HEAD_BYTES = 512;

const KNOWN_IMAGE_MAGICS: { name: string; offset: number; bytes: number[] }[] =
  [
    { name: "gzip", offset: 0, bytes: [0x1f, 0x8b] },
    { name: "uImage", offset: 0, bytes: [0x27, 0x05, 0x19, 0x56] },
    { name: "FIT/DTB", offset: 0, bytes: [0xd0, 0x0d, 0xfe, 0xed] },
    { name: "squashfs", offset: 0, bytes: [0x68, 0x73, 0x71, 0x73] },
    { name: "ELF", offset: 0, bytes: [0x7f, 0x45, 0x4c, 0x46] },
    // POSIX tar: "ustar" at offset 257. Sysupgrade for NAND/UBI targets ships .tar.
    { name: "tar", offset: 257, bytes: [0x75, 0x73, 0x74, 0x61, 0x72] },
  ];

const identifyMagic = (head: Uint8Array): string | undefined => {
  for (const { name, offset, bytes } of KNOWN_IMAGE_MAGICS) {
    if (
      head.length >= offset + bytes.length &&
      bytes.every((b, i) => head[offset + i] === b)
    ) {
      return name;
    }
  }
  return undefined;
};

export const downloadImage = async ({
  binDir,
  name,
  outPath,
  expectedSha256,
  expectedSize,
  platform,
}: {
  binDir: string;
  name: string;
  outPath: string;
  expectedSha256: string;
  expectedSize?: number;
  platform: Pick<
    Platform,
    "http" | "mkdirp" | "sha256File" | "readFileHead" | "removeFile"
  >;
}): Promise<{ sha256: string; size: number; magic: string }> => {
  platform.mkdirp(dirname(outPath));
  const url = asuImageUrl(binDir, name);

  try {
    const { bytes, contentLength } = await platform.http.download(url, outPath);
    const declaredSize = expectedSize ?? contentLength;

    if (declaredSize !== undefined && bytes !== declaredSize) {
      throw new Error(
        `size mismatch for ${name}: expected ${declaredSize} bytes, got ${bytes}`
      );
    }

    const sha256 = await platform.sha256File(outPath);
    if (sha256 !== expectedSha256) {
      throw new Error(
        `sha256 mismatch for ${name}: expected ${expectedSha256}, got ${sha256}`
      );
    }

    const head = platform.readFileHead(outPath, HEAD_BYTES);
    const magic = identifyMagic(head);
    if (!magic) {
      const firstHex = Array.from(head.subarray(0, 16))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join(" ");
      console.warn(
        `[downloadImage] ${name}: unrecognized format (first 16 bytes = ${firstHex}). sha256 verified, keeping file.`
      );
    }

    return { sha256, size: bytes, magic: magic ?? "unknown" };
  } catch (e) {
    platform.removeFile(outPath);
    throw e;
  }
};

export const verifyImageFile = async ({
  path,
  expectedSha256,
  platform,
}: {
  path: string;
  expectedSha256: string;
  platform: Pick<Platform, "sha256File">;
}): Promise<{ ok: boolean; actualSha256: string }> => {
  const actualSha256 = await platform.sha256File(path);
  return { ok: actualSha256 === expectedSha256, actualSha256 };
};

export const pickSysupgradeImage = (result: BuildResult) => {
  const sysupgrades = result.images.filter((i) => i.type === "sysupgrade");
  if (sysupgrades.length === 0) {
    throw new Error(
      `Build result has no sysupgrade image. Available types: ${result.images
        .map((i) => i.type)
        .join(", ")}`
    );
  }
  const squashfs = sysupgrades.find((i) => /squashfs/i.test(i.name));
  if (squashfs) return squashfs;
  if (sysupgrades.length > 1) {
    console.warn(
      `[pickSysupgradeImage] no squashfs sysupgrade found; falling back to ${
        sysupgrades[0].name
      }. Available: ${sysupgrades.map((i) => i.name).join(", ")}`
    );
  }
  return sysupgrades[0];
};
