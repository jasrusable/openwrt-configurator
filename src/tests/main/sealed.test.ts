// An intent whose passwords are encrypted in the file (src/secrets/sealed.ts):
// the app works on it as on any, nothing it writes beside it holds one in
// plain text, an unchanged one keeps its ciphertext, and without the key
// (or with a changed file) it fails rather than writing anything.
import test from "ava";
import { readdirSync, readFileSync, statSync, writeFileSync, chmodSync } from "fs";
import { join } from "path";
import { z } from "zod";
import { beginRun, jobPaths } from "../../apply/job";
import { checkSecretsCommand, encryptCommand } from "../../cli/secrets";
import { confirmTiming } from "../../apply/reconnect";
import { fieldInfo } from "../../intent/fields";
import { intentSchema } from "../../intent/schema";
import { loadConfig } from "../../loadConfig";
import { Platform } from "../../platform";
import { nodePlatform } from "../../platforms/node";
import { nodeVault } from "../../platforms/nodeVault";
import { isSecretOption } from "../../secretOptions";
import { intentText, secretsByPath, withSealedFiles } from "../../secrets/sealed";
import { uiHandler } from "../../server/app";
import { backupPath } from "../../settings";
import { sampleIntent } from "../helpers/fixtures";
import { tempDir } from "../helpers/tempDir";

const memoryVault = (key?: string) => nodeVault({ place: "the test's memory", read: () => key, add: (made) => void (key = made) });

const secretIntent = () => {
  const intent = sampleIntent();
  const [first, ...rest] = intent.wifi.networks;
  return intentSchema.parse({
    ...intent,
    system: { ...intent.system, app_login: { ...intent.system.app_login, password: "root-SECRET-é" } },
    wifi: { ...intent.wifi, networks: [{ ...first, password: "wifi-SECRET-1" }, ...rest] },
  });
};

/** A sealed intent in a directory of its own, as `secrets encrypt` makes it. */
const sealed = async () => {
  const dir = tempDir("sealed");
  const path = join(dir, "net.intent.json");
  writeFileSync(path, JSON.stringify(secretIntent()), { mode: 0o600 });
  const disk: Platform = { ...nodePlatform, vault: memoryVault() };
  const platform = withSealedFiles(disk);
  const context = { disk, platform, uiDir: dir, timing: confirmTiming(undefined) };
  await encryptCommand(context).action([path], {});
  const handle = uiHandler({ intentPath: path, uiRoot: dir, platform });
  const call = async (method: string, url: string, body?: unknown) => {
    const response = await handle({ method, path: url, body: body === undefined ? "" : JSON.stringify(body), headers: { "x-onc": "1" } });
    return { status: response.status, body: JSON.parse(response.body) };
  };
  return { dir, path, disk, platform, context, call, stored: () => JSON.parse(readFileSync(path, "utf8")) };
};

const filesUnder = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => (statSync(join(dir, name)).isDirectory() ? filesUnder(join(dir, name)) : [join(dir, name)]));

const noPlainText = (dir: string) => filesUnder(dir).filter((file) => readFileSync(file, "utf8").includes("SECRET"));

test("encrypted: every secret, nothing else, and it loads as it was", async (t) => {
  const { dir, path, platform, context, stored } = await sealed();
  t.deepEqual(noPlainText(dir), []);
  t.deepEqual(secretsByPath(stored()).plain, []);
  t.is(stored().system.name, secretIntent().system.name);
  await t.notThrowsAsync(checkSecretsCommand(context).action([path], {}));
  const loaded = await loadConfig({ path, platform });
  t.deepEqual(loaded.ok && loaded.value.intent, secretIntent());
  // Again: the same file, to the byte.
  const before = readFileSync(path, "utf8");
  await encryptCommand(context).action([path], {});
  t.is(readFileSync(path, "utf8"), before);
});

test("edited in the UI: plain to the page, sealed on disk, and only what changed is changed", async (t) => {
  const { dir, call, stored } = await sealed();
  const before = stored();
  const { body: intent } = await call("GET", "/api/intent");
  t.is(intent.system.app_login.password, "root-SECRET-é");
  intent.system.timezone = "Europe/London";
  intent.wifi.networks[0].password = "wifi-SECRET-2";
  t.is((await call("PUT", "/api/intent", intent)).status, 200);
  const after = stored();
  t.is(after.system.timezone, "Europe/London");
  t.deepEqual(after.system.app_login.password, before.system.app_login.password);
  t.notDeepEqual(after.wifi.networks[0].password, before.wifi.networks[0].password);
  t.is((await call("GET", "/api/intent")).body.wifi.networks[0].password, "wifi-SECRET-2");
  t.deepEqual(noPlainText(dir), []);
});

test("the copies kept beside it are sealed: a restore's, an apply's, and those from before it was encrypted", async (t) => {
  const { dir, path, platform, context, call } = await sealed();
  const backup = secretIntent();
  backup.system.timezone = "Europe/London";
  t.is((await call("POST", "/api/backup/restore", { source: { from: "file", text: JSON.stringify(backup) } })).status, 200);
  t.true(readdirSync(dir).some((name) => name.endsWith(".bak")));
  t.true((await beginRun({ intentPath: path, files: platform, now: Date.now })).ok);
  t.deepEqual(noPlainText(dir), []);
  writeFileSync(jobPaths(path).live, JSON.stringify(secretIntent()));
  t.is(noPlainText(dir).length, 1);
  await encryptCommand(context).action([path], {});
  t.deepEqual(noPlainText(dir), []);
  // Read back as any copy is.
  t.deepEqual(intentSchema.parse(JSON.parse(platform.readTextFile(jobPaths(path).live))), secretIntent());
});

test("without its key, with another, or changed: it does not load, and a save writes nothing", async (t) => {
  const { path, disk, stored } = await sealed();
  const before = readFileSync(path, "utf8");
  const other = memoryVault();
  other.ensureKey();
  for (const [vault, why] of [[undefined, /cannot read/], [memoryVault(), /is not in the test's memory/], [other, /app_login\.password cannot be decrypted/]] as const) {
    const platform = withSealedFiles({ ...disk, vault });
    const loaded = await loadConfig({ path, platform });
    t.regex(loaded.ok ? "" : loaded.error.message, why);
    const handle = uiHandler({ intentPath: path, uiRoot: ".", platform });
    const saved = await handle({ method: "PUT", path: "/api/intent", body: JSON.stringify(secretIntent()), headers: { "x-onc": "1" } });
    t.not(saved.status, 200);
    t.is(readFileSync(path, "utf8"), before);
  }
  const changed = stored();
  const value: string = changed.system.app_login.password.$encrypted;
  changed.system.app_login.password.$encrypted = value.slice(0, 20) + (value[20] === "A" ? "B" : "A") + value.slice(21);
  writeFileSync(path, JSON.stringify(changed));
  const loaded = await loadConfig({ path, platform: withSealedFiles(disk) });
  t.regex(loaded.ok ? "" : loaded.error.message, /cannot be decrypted/);
});

test("a sealed value is opened only where a secret goes: never into a name all can see", async (t) => {
  const { path, platform, stored } = await sealed();
  const moved = stored();
  moved.wifi.networks[0].ssid = moved.system.app_login.password;
  writeFileSync(path, JSON.stringify(moved));
  const loaded = await loadConfig({ path, platform });
  t.regex(loaded.ok ? "" : loaded.error.message, /wifi\.networks\.0\.ssid: an encrypted value is only allowed/);
});

test("a password written in by hand: the check names it, not its value, and the next change saved seals it", async (t) => {
  const { dir, path, context, call, stored } = await sealed();
  const edited = stored();
  edited.wifi.networks[0].password = "by-hand-SECRET";
  writeFileSync(path, JSON.stringify(edited));
  const error = await t.throwsAsync(checkSecretsCommand(context).action([path], {}));
  t.regex(error!.message, /wifi\.networks\.0\.password/);
  t.false(error!.message.includes("SECRET"));
  const { body: intent } = await call("GET", "/api/intent");
  intent.system.timezone = "Europe/London";
  t.is((await call("PUT", "/api/intent", intent)).status, 200);
  t.deepEqual(noPlainText(dir), []);
});

test("the check refuses settings it does not know: a password there would go unseen", async (t) => {
  const { path, context, stored } = await sealed();
  const good = stored();
  for (const [bad, at] of [
    [{ ...good, root_password: "x-SECRET" }, "root_password"],
    [{ ...good, system: { ...good.system, login: { password: "x-SECRET" } } }, "system.login"],
    [{ ...good, wifi: { ...good.wifi, networks: [{ ...good.wifi.networks[0], passwrod: "x-SECRET" }] } }, "wifi.networks.0.passwrod"],
  ] as const) {
    writeFileSync(path, JSON.stringify(bad));
    const error = await t.throwsAsync(checkSecretsCommand(context).action([path], {}));
    t.true(error!.message.includes(at), error!.message);
    t.false(error!.message.includes("SECRET"));
  }
});

test("the check reads all a file could hide one in: a mark over plain text, a union's option, a comment, a repeated key", async (t) => {
  const { path, context, stored } = await sealed();
  const good = stored();
  const password = good.system.app_login.password;
  const provider = { id: "p", name: "P", type: "wireguard", private_key: password, address: ["10.9.0.2/32"], peer: { public_key: "x", endpoint: "vpn.example:51820" } };
  const withLogin = (login: unknown) => intentText({ ...good, system: { ...good.system, app_login: { ...good.system.app_login, password: login } } });
  for (const bad of [
    withLogin({ $encrypted: "x-SECRET" }),
    withLogin({ ...password, note: "x-SECRET" }),
    intentText({ ...good, vpn: { ...good.vpn, providers: [{ ...provider, pasword: "x-SECRET" }] } }),
    intentText(good).replace("{", "{ // x-SECRET"),
    intentText(good).replace('"system": {', '"system": { "name": "x-SECRET",'),
  ]) {
    writeFileSync(path, bad);
    const error = await t.throwsAsync(checkSecretsCommand(context).action([path], {}), undefined, bad.slice(0, 80));
    t.false(error!.message.includes("SECRET"));
  }
  // What only the text holds, encrypting drops.
  writeFileSync(path, intentText(good).replace("{", "{ // x-SECRET"));
  await encryptCommand(context).action([path], {});
  t.is(readFileSync(path, "utf8"), intentText(good));
  // A mark over plain text is refused, never kept as if sealed.
  writeFileSync(path, withLogin({ $encrypted: "x-SECRET" }));
  await t.throwsAsync(encryptCommand(context).action([path], {}), { message: /not an encrypted value/ });
});

test("a sealed value opens only for its own setting: root's password moved to a Wi-Fi's does not", async (t) => {
  const { path, platform, stored } = await sealed();
  const moved = stored();
  moved.wifi.networks[0].password = moved.system.app_login.password;
  writeFileSync(path, JSON.stringify(moved));
  const loaded = await loadConfig({ path, platform });
  t.regex(loaded.ok ? "" : loaded.error.message, /wifi\.networks\.0\.password cannot be decrypted/);
});

test("a copy is sealed whatever the file's name, and not written at all when the file cannot be read", async (t) => {
  const { dir, path, disk, platform } = await sealed();
  const bare = join(dir, "network");
  writeFileSync(bare, readFileSync(path));
  platform.writeFileAtomic(backupPath(bare, 0), JSON.stringify(secretIntent()), 0o600);
  t.deepEqual(noPlainText(dir), []);
  const denied = withSealedFiles({ ...disk, readTextFile: () => { throw Object.assign(new Error("denied"), { code: "EACCES" }); } });
  t.throws(() => denied.writeFileAtomic(backupPath(path, 1), JSON.stringify(secretIntent()), 0o600), { message: "denied" });
  t.deepEqual(noPlainText(dir), []);
});

test("two secrets alike do not show as alike", async (t) => {
  const { call, stored } = await sealed();
  const { body: intent } = await call("GET", "/api/intent");
  intent.wifi.networks[0].password = intent.system.app_login.password = "same-SECRET";
  await call("PUT", "/api/intent", intent);
  intent.system.timezone = "Europe/London";
  await call("PUT", "/api/intent", intent);
  t.notDeepEqual(stored().wifi.networks[0].password, stored().system.app_login.password);
});

test("an encrypted file may be readable by others, as git checks one out", async (t) => {
  const { path, platform } = await sealed();
  chmodSync(path, 0o644);
  t.true(platform.isSealedFile!(path));
});

/** Every value's path in a schema, * for a list's items. */
const leaves = (schema: z.ZodTypeAny, path: string[] = []): string[][] => {
  if (schema instanceof z.ZodObject) return Object.entries(schema.shape).flatMap(([key, child]) => leaves(child as z.ZodTypeAny, [...path, key]));
  if (schema instanceof z.ZodArray) return leaves(schema.element, [...path, "*"]);
  if (schema instanceof z.ZodRecord) return leaves(schema.valueSchema, [...path, "*"]);
  if (schema instanceof z.ZodEffects) return leaves(schema.innerType(), path);
  if (schema instanceof z.ZodDefault) return leaves(schema.removeDefault(), path);
  if (schema instanceof z.ZodOptional || schema instanceof z.ZodNullable) return leaves(schema.unwrap(), path);
  if (schema instanceof z.ZodUnion || schema instanceof z.ZodDiscriminatedUnion) return [...schema.options].flatMap((option: z.ZodTypeAny) => leaves(option, path));
  return [path];
};

test("every setting named like a secret is marked one, or known not to be: an unmarked one would be committed in plain text", (t) => {
  const marked = (path: string[]) => path.some((_, i) => fieldInfo(path.slice(0, i + 1))?.secret);
  const unmarked = leaves(intentSchema).filter((path) => isSecretOption(path.filter((step) => step !== "*").pop()!) && !marked(path));
  t.deepEqual([...new Set(unmarked.map((path) => path.join(".")))].sort(), [
    "internet.lines.*.pppoe.username",
    // The SSH key's path, not the key.
    "system.app_login.key",
    "system.ssh.authorized_keys.*",
    "system.ssh.password_login",
    "vpn.providers.*.peer.public_key",
    "vpn.providers.*.username",
    "vpn.remote_access.clients.*.public_key",
    "vpn.sites.peers.*.public_key",
  ]);
});
