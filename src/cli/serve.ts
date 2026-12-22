// The web UI: served on this machine (`ui`), answered one request at a time
// under uhttpd on a router (`cgi`), and the router's status collector
// (`collect`; `ui` runs its own).
import { refreshAppIndex } from "../appUpdate";
import { intentFileOrNothing } from "../settings";
import { stateLayout } from "../store";
import { CommandSpec, OptionSpec } from "../args";
import { loopbackHosts } from "../platform";
import { readReleases } from "../firmware/releases";
import { finishSelfUpgrade } from "../firmware/self";
import { uiHandler } from "../server/app";
import { rpcdAuth } from "../server/auth";
import { cgiRequest, cgiResponse } from "../server/cgi";
import { routerNames } from "../server/hosts";
import { runCollector } from "../status/collector";
import { CliContext } from "./context";
import { messageOf } from "../result";

/**
 * On a router, in RAM (never flash: rewritten every few seconds): what the
 * collector reads, and the login attempts counted. In /tmp, where any process
 * may take a name first, so each is used only as this app's own (privateDir).
 */
const routerStatusDir = "/tmp/onc-collector";
const routerLoginAttemptsDir = "/tmp/onc-login-attempts";

const uiOptions = (uiDir: string): OptionSpec[] => [
  {
    flags: "--ui-dir <dir>",
    description: "the built web UI (npm run ui:build)",
    default: uiDir,
  },
];

export const uiCommand = ({ platform, uiDir }: CliContext): CommandSpec => ({
  name: "ui",
  description:
    "serve the web UI for an intent file on this machine (on a router, uhttpd runs `cgi` instead)",
  args: [{ name: "intent-file", description: "the intent file to edit" }],
  options: [
    ...uiOptions(uiDir),
    { flags: "--port <port>", description: "port to listen on", default: "8080" },
    {
      flags: "--host <host>",
      description: "loopback address to listen on: 127.0.0.1 or ::1 (the API has no login here)",
      default: "127.0.0.1",
    },
  ],
  action: async ([intentPath], options) => {
    if (!platform.serve) {
      throw new Error(
        "This runtime cannot listen on a port. On a router, have uhttpd run `cgi`."
      );
    }
    // No login on this machine: anyone who can reach it could read every
    // password and apply. A router's own UI (`cgi`) has one.
    if (!loopbackHosts.includes(options.host)) {
      throw new Error(`--host ${options.host}: the UI listens on this machine only (127.0.0.1, ::1 or localhost); it has no login here.`);
    }
    console.log(`Serving ${intentPath} at http://${options.host.includes(":") ? `[${options.host}]` : options.host}:${options.port}/`);
    // The Status pages' reads, kept beside the intent while this serves.
    const statusDir = stateLayout(intentPath).status;
    void runCollector({ intentPath, platform, dir: statusDir, everyHour: () => readReleases({ intentPath, platform }) });
    await platform.serve(
      uiHandler({ intentPath, uiRoot: options.uiDir, platform, statusDir }),
      { host: options.host, port: Number(options.port) }
    );
  },
});

export const collectCommand = ({ platform }: CliContext): CommandSpec => ({
  name: "collect",
  description:
    "keep reading the devices for the web UI's Status pages (a router's service; `ui` does it itself)",
  args: [{ name: "intent-file", description: "the intent file whose devices to read" }],
  options: [
    { flags: "--dir <dir>", description: "where to keep what it reads", default: routerStatusDir },
  ],
  action: async ([intentPath], options) => {
    // The first start after the router flashed itself: finished as that run would have (src/firmware/self.ts).
    const finished = await finishSelfUpgrade({ intentPath, platform }).catch(() => undefined);
    if (finished) console.error(finished.message);
    platform.privateDir(options.dir);
    await runCollector({
      intentPath,
      platform,
      dir: options.dir,
      // What it reads lives in RAM; its history, events and clients are copied beside the intent (flash) every few hours and as it stops.
      persistDir: stateLayout(intentPath).status,
      // OpenWrt's releases, and this app's own (each fetched at most once a day).
      everyHour: () => Promise.all([readReleases({ intentPath, platform }), refreshAppIndex({ intentPath, platform })]),
    });
  },
});

export const cgiCommand = ({ platform, uiDir }: CliContext): CommandSpec => ({
  name: "cgi",
  description:
    "answer one web UI request as a CGI program (what uhttpd runs on a router)",
  args: [{ name: "intent-file", description: "the intent file to edit" }],
  options: uiOptions(uiDir),
  action: async ([intentPath], options) => {
    const hostname = (() => {
      try {
        return platform.readTextFile("/proc/sys/kernel/hostname");
      } catch {
        return undefined;
      }
    })();
    const names = routerNames(intentFileOrNothing(platform, intentPath), hostname);
    const request = cgiRequest(platform.env, names, platform.readStdin);
    const refusal = ({ refused, error }: { refused: number; error: string }) => ({
      status: refused,
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({ error }),
    });
    const statusDirRefused = (() => {
      try {
        platform.privateDir(routerStatusDir);
        return undefined;
      } catch (thrown) {
        return { refused: 500, error: messageOf(thrown) };
      }
    })();
    const response =
      "redirect" in request
        ? { status: 301, headers: { location: request.redirect }, body: "" }
        : "refused" in request
        ? refusal(request)
        : statusDirRefused
        ? refusal(statusDirRefused)
        : await uiHandler({
            intentPath,
            uiRoot: options.uiDir,
            platform,
            // On a router, reachable from the network: log in with its root password.
            auth: rpcdAuth(platform),
            // Counted in RAM, not flash: every attempt is a file.
            loginAttemptsDir: routerLoginAttemptsDir,
            // What the collector service (`collect`) keeps, in RAM.
            statusDir: routerStatusDir,
          })(request);
    console.log(cgiResponse(response));
    // Answered: a timer still pending (a device read's time limit) must not
    // keep this process, and so the response, open. exit flushes first.
    platform.exit(0);
  },
});
