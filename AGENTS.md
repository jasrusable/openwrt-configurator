# AGENTS.md

Guidance for coding agents (and people) working in this repository: the
rules, the commands, and a map. `CLAUDE.md` is a link to this file: edit this
one. The detail is in `internal/`, read when the work needs it, beside the
code it explains (comments), and in the tests that guard it.

## Never read secrets from config files

**This is the highest-priority rule in this file. It overrides convenience, debugging, and "I just need to see the shape of it."**

Real network config files in this repo may still contain live credentials: SSH root passwords (`provisioning_config.ssh_auth.password`), Wi-Fi PSKs (`key` on `wifi-iface` sections), PPPoE credentials (`username`/`password` on `interface` sections), and DDNS/VPN tokens. An intent file holds them as plain values (it is owner-only, mode `0600`); `{ "$secret": "wifi/home" }` refs (resolved from the macOS keychain at load) are for hand-written low-level files only, and an intent holding one is refused.

Do **not** open, `cat`, `grep`, print, or otherwise pull the contents of:

- `*.config.json` at the repo root (e.g. `home.config.json`) — gitignored, mode `0600`, real.
- Anything under `configs/` — gitignored, and a separate nested git repo of the user's live network configs.
- Any file the user points at as "my config" / "my network config", wherever it lives.

If you need to understand config *structure*, use the committed fixtures instead — they contain only placeholder secrets:

- `sampleConfigs/basic.json`
- `src/tests/main/config.json`, `src/tests/main/config2.json`
- `sampleConfigs/intent.json`
- `docs/configuration.md` (every intent setting) and `docs/low-level-config.md`

An intent may have its secrets encrypted in the file (`{ "$encrypted": … }`, `src/secrets/sealed.ts`): the CLI's platform opens and seals files, so everything past it sees plain text. A new secret setting must be marked `secret: true` in its feature's `fields.ts`, or it is written in plain text (`sealed.test.ts` guards this). Never open one, or read its key.

If a task genuinely cannot proceed without something in a real config file, stop and ask the user to paste the specific non-secret value. Never dump the file to find it.

Corollaries: don't echo a secret you happened to encounter, don't write one into a test fixture, commit message, log line, or scratch file, and don't add code that logs `ssh_auth` or wireless `key` values. Do not resolve `$secret` refs or pass `--show-secrets` just to inspect values. Do not dump UCI `wireless`/`network` password fields off a live device either — after provision those values live in UCI because OpenWrt needs them.

## Never provision without being asked

`provision` connects over SSH to real routers and access points and rewrites their UCI config. A bad config can drop the network or lock the user out of a device mid-run.

- Never run `npm run provision`, `build-images` (non-dry-run), or the built binary against real devices unless the user explicitly asks in that message.
- `print-uci-commands` is read-only *on the device*, but it still opens an SSH connection to introspect it (see "Facts, status, store" in `internal/architecture.md`). Treat it as a network action, not a local one.
- The only fully offline commands are `npm test`, `npm run build`, and `build-images --dry-run` (which only reaches out to the OpenWrt ASU API for profile resolution, and tolerates that failing).

## What this project is

One JSON file describes a whole home network; the app provisions it to
OpenWrt routers and access points over SSH, with commit-confirm rollback. The
normal input is an *intent* file (decisions in the user's terms: networks,
Wi-Fi, internet lines, VPN, DNS, devices by role), edited in a web UI (React;
Node on a Mac, or a QuickJS CGI on the router) and compiled per device. A
hand-written low-level JSON format (UCI-like, `.if`/`.overrides`) is still
accepted at the CLI edge. Shipped as `pkg` binaries, a QuickJS bundle, an
OpenWrt feed and a Homebrew formula. It is public, and strangers run it on
the router their home depends on.

## Where to read

| Before you… | Read |
|---|---|
| work with Jason here: decisions, reviews, what to ask first | [internal/working-together.md](internal/working-together.md) |
| change how a part works | [internal/architecture.md](internal/architecture.md), its section |
| touch `src/apply/`, `src/agent/`, an SSH client or the router's login | [internal/apply-contracts.md](internal/apply-contracts.md) |
| add a setting, a feature, a fix over OpenWrt, a probe, a route, a verb | [internal/changing-things.md](internal/changing-things.md) |
| test, or wonder which test guards something | [internal/testing.md](internal/testing.md) |
| rely on, or simplify away, something OpenWrt does | [internal/openwrt-behaviour.md](internal/openwrt-behaviour.md) |
| release, or write the changelog | [internal/releasing.md](internal/releasing.md) |

`docs/` is for the app's users, in their words; `internal/` is for whoever
works on it. Both are public: no names of networks, no addresses, no secrets.

## The code in one look

Dependencies point one way: **intent → plan → engine → apply → agent** (on
the device), and everything reaches the runtime only through a **platform**.

| Folder | What |
|---|---|
| `bin/`, `src/cli/` | entry points (Node, QuickJS) and commands |
| `src/intent/` | the settings: one folder per feature (schema, checks, rules, fields, compile); `patches/`: fixes over stock OpenWrt |
| `src/plan/`, `src/lowLevel/` | the typed value a compile gives; the hand-written JSON read into the same |
| `src/engine/` | a plan fitted to one device's hardware, as UCI |
| `src/apply/`, `src/applyPlan.ts` | every device as one change, rolled back unless confirmed; the review before it |
| `src/agent/` | the one sh script that runs on a device |
| `src/firmware/` | releases, images from OpenWrt's build server, upgrades |
| `src/status/`, `src/deviceFacts.ts`, `src/locate.ts` | what devices are, do, and where they are |
| `src/server/`, `ui/` | the API (Node, or CGI on a router) and the React UI |
| `src/platforms/` | the only code that touches Node or QuickJS |

## Commands

```sh
npm test                 # ava; all offline
npm run test:watch
npm run build            # tsc -> ./dist (excludes *.test.ts)
npm run typecheck        # tsc over src, bin, the tests and the UI
npm run bundle           # QuickJS bundle -> dist/qjs; with dist/ui built, the Node build
                         # and its UI -> dist/node (Homebrew's). Run ui:build first: it
                         # packs whatever UI was built last
scripts/rig-test.sh      # end-to-end provision against OpenWrt in Docker, ~1.5 min
npm run docs             # docs/configuration.md and docs/fixes.md from the schema, fields and patches
npm run equivalence -- [<git-ref>] [--state]
                         # a refactor's guard: every device's script (or, --state, its
                         # engine state) for seeded intents × captured boards, against
                         # <git-ref> (default HEAD); changes made on purpose are listed
                         # in scripts/equivalence.expected.json (--expect <file>)
npm run release -- <X.Y.Z>
                         # version and changelog for a release: only when asked (internal/releasing.md)
npm run package          # pkg -> ./artifacts (needs npm run build first)
npm run ui -- <intent>   # build the web UI and serve it on http://127.0.0.1:8080
npm run dev -- <intent>  # the same, with hot reload: UI rebuilds and reloads, backend restarts
npx ts-node --transpile-only scripts/status-preview.ts [--port 8090]
                         # the Status pages over a made-up day, offline (unused 172.31.250.x addresses,
                         # a frozen clock): for looking at them; build the UI first

# Against real devices — only on explicit request:
npm run provision          <config-file>
npm run print-uci-commands <config-file>   # the plan's summary, then each script
npm run provision -- <intent> --plan        # the change plan only: reads devices, applies nothing
npm run build-images       <config-file> [--dry-run] [--out ./images] [--concurrency 3]
scripts/router-install.sh  <host> [--intent <file>]   # this checkout as the apk, installed on the device
scripts/router-intent.sh   pull|push <host> <file>    # the router's intent is the source of truth; a Mac edits a copy
                           # (each refuses to overwrite the other's changes; by hash). A router logs in with its
                           # own key, /etc/onc/id_ed25519, where the settings' key is another machine's (loginKeyOn)
npm run provision          <intent> --upgrade <devices|all>   # firmware first, then apply
```

Node 24 (`.node-version`), TypeScript 6, CommonJS. Devices must run **OpenWrt 25.12 or later** (or a snapshot): the engine drives apk, and `src/release.ts` refuses an older release before planning, in `provision` and `print-uci-commands` (not `capture-device-schema`). Supporting older releases would be an engine change (detect apk/opkg live, map logical package names per release, an opkg path for offline rollback), not a compiler one; package names currently live in the compiler's features. `ts-node --transpile-only` for the dev scripts, so type errors do **not** surface there: run `npm run typecheck`.

## Rules for the code

- **Style:** heavy functional composition: `reduce`/spread over mutation, arrow-function exports, object-destructured named parameters (`({ plan, deviceConfig })`). Match it. Comments are sparse and explain *why*, usually a device-level quirk worth preserving.
- **Expected failures are `Result<T, Problem>`** (`src/result.ts`, `src/problem.ts`); throwing is for bugs.
- **Nothing outside `src/platforms/`** imports a Node built-in or touches `process`: the same code runs under QuickJS on a router.
- **Every config value reaching a shell or `uci batch`** goes through `shellQuote` (`src/shell.ts`).
- **A page's name in a text** comes from `where(…)` (`src/intent/places.ts`), never written out.
- **The intent holds decisions, never device facts,** and facts never refuse a setting.
- **No escape hatch:** everything not declared is wiped, so the features and their defaults must make a complete working device.

## Finishing a change

1. A test that fails without it. Then `npm test` and `npm run typecheck`; the rig for the apply path; a browser for a page.
2. `npm run docs` if a setting, its words or a fix changed.
3. **`CHANGELOG.md`:** a line under "Unreleased" if a user would notice, in their words ([how](internal/releasing.md#the-changelog)).
4. `TODO.md`: what was found and deferred goes in, what is finished comes out.
5. This file or `internal/`, if what it says is no longer so. `docs.test.ts` fails on a file or link named here that is gone.

Commit on a branch. Pushing, merging, tagging, releasing and replying on GitHub wait for Jason to ask.

## Gotchas

- **Node's stdout into a pipe is asynchronous, and `process.exit` drops what the pipe has not taken**, which cut `compile | jq` off at 64 KiB. The entry point (`bin/index.ts`) makes stdout and stderr blocking first (`blockingStdio`), so `platform.exit` stays synchronous (`never`: callers rely on it); QuickJS flushes in its own `exit`. `cliOutput.test.ts` pipes 200 KB+ through.
- **A JSON parse error says line and column only**, never the line's text: a password could be on it (`src/parseJson.ts`).
- **`$secret` refs are resolved once at load** (`loadConfig`), before schema parse, and only in low-level files. The rest of the pipeline still sees plaintext strings. `secrets set` prompts for a value and stores it; there is no `get`.
- **`images/` is gitignored** — built sysupgrade images bake hostnames and LAN IPs into the artifact.
- **The `installedPackages` probe uses `apk info --no-network`**, which prints bare names (without the flag, a snapshot's apk fetches the indexes first: 40 s and more with no internet). It previously parsed `apk list --installed` by splitting on the last `-`, which mangled 86% of names (`curl-8.19.0-r2` → `curl-8.19.0`) so nothing ever matched: removals were silently dropped and installs re-ran every provision.
