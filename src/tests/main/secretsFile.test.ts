import test from "ava";
import { tempDir } from "../helpers/tempDir";
import { chmodSync, readFileSync, statSync, writeFileSync } from "fs";
import { join } from "path";
import { resolveSecrets, secretsFileSource, setFileSecret } from "../../secrets";
import { nodePlatform } from "../../platforms/node";

const secretsFile = (content: string, mode = 0o600) => {
  const dir = tempDir("secrets");
  const path = join(dir, "secrets.json");
  writeFileSync(path, content);
  chmodSync(path, mode);
  return path;
};

test("resolves refs from a 0600 file", async (t) => {
  const source = secretsFileSource({
    path: secretsFile('{"wifi/home": "pw-123"}'),
    platform: nodePlatform,
  });
  const resolved = await resolveSecrets({ key: { $secret: "wifi/home" } }, source.lookup, source.describeMissing);
  if (!resolved.ok) return t.fail(resolved.error.message);
  const { value } = resolved.value;
  t.deepEqual(value, { key: "pw-123" });
});

test("missing names are listed with the file's own hint", async (t) => {
  const path = secretsFile("{}");
  const source = secretsFileSource({ path: path, platform: nodePlatform });
  const resolved = await resolveSecrets({ a: { $secret: "x" } }, source.lookup, source.describeMissing);
  if (resolved.ok) return t.fail("resolved");
  t.true(resolved.error.message.startsWith(`Missing secrets in ${path}:\n  - x`));
});

test("an absent file means every secret is missing, not an error", async (t) => {
  const source = secretsFileSource({
    path: "/nonexistent/onc/secrets.json",
    platform: nodePlatform,
  });
  t.is(await source.lookup("x"), undefined);
});

test("a file readable by others is refused", async (t) => {
  const source = secretsFileSource({
    path: secretsFile('{"x": "y"}', 0o644),
    platform: nodePlatform,
  });
  await t.throwsAsync(source.lookup("x"), { message: /chmod 600/ });
});

test("invalid JSON is reported without echoing the file", async (t) => {
  const source = secretsFileSource({
    path: secretsFile('{"x": "hunter2",}'),
    platform: nodePlatform,
  });
  const error = await t.throwsAsync(source.lookup("x"));
  t.false(error!.message.includes("hunter2"));
  t.regex(error!.message, /is not valid JSON/);
});

test("non-string values are rejected", async (t) => {
  const source = secretsFileSource({
    path: secretsFile('{"x": 5}'),
    platform: nodePlatform,
  });
  await t.throwsAsync(source.lookup("x"), { message: /must be a string/ });
});

test("a value set is kept beside the others, owner-only, the file made if need be", async (t) => {
  const path = join(tempDir("secrets"), "new", "secrets.json");
  const set = (name: string, value: string) => setFileSecret({ name, path, platform: nodePlatform, ask: async () => value });
  await set("wifi/home", "first");
  await set("wan", " it's \"é\" ");
  await set("wifi/home", "second");
  t.deepEqual(JSON.parse(readFileSync(path, "utf8")), { "wifi/home": "second", wan: " it's \"é\" " });
  t.is(statSync(path).mode & 0o777, 0o600);
  t.is(await secretsFileSource({ path, platform: nodePlatform }).lookup("wan"), " it's \"é\" ");
});

test("a file that cannot be trusted or read is left alone, and nothing is asked", async (t) => {
  const ask = async () => t.fail("asked") as unknown as string;
  for (const [content, mode, message] of [['{"x": "y"}', 0o644, /chmod 600/], ["{not json", 0o600, /not valid JSON/]] as const) {
    const path = secretsFile(content, mode);
    await t.throwsAsync(setFileSecret({ name: "x", path, platform: nodePlatform, ask }), { message });
    t.is(readFileSync(path, "utf8"), content);
  }
});
