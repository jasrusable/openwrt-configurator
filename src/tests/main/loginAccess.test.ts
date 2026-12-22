import test from "ava";
import { sampleIntent, sampleIntentJson } from "../helpers/fixtures";
import { tempDir } from "../helpers/tempDir";
import { writeFileSync } from "fs";
import { join } from "path";
import { printPlan } from "../../lowLevel/print";
import { compileIntent } from "../../intent/compile";
import { Intent, intentSchema } from "../../intent/schema";
import { lockoutReason } from "../../loginAccess";
import { nodePlatform } from "../../platforms/node";

const sample = (): Intent =>
  sampleIntent();
const key = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA you@mac";
const other = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB someone@else";

test("keys and password login compile to dropbear's authorized_keys and options", (t) => {
  const intent = sample();
  intent.system = { ...intent.system, ssh: { authorized_keys: [key], password_login: false } };
  const compiled = printPlan(compileIntent(intent)) as any;
  t.like(compiled.config.dropbear.dropbear[0], { PasswordAuth: "off", RootPasswordAuth: "off" });
  t.deepEqual(
    compiled.files.find((f: any) => f.path === "/etc/dropbear/authorized_keys"),
    { ".if": "*", path: "/etc/dropbear/authorized_keys", mode: "0600", content: `${key}\n` }
  );
  const none = printPlan(compileIntent(sample())) as any;
  t.like(none.config.dropbear.dropbear[0], { PasswordAuth: "on" }, "the default: as before");
  t.false(none.files.some((f: any) => f.path === "/etc/dropbear/authorized_keys"), "no keys: a device's own file is left alone");
});

test("password login off needs a key; a key must look like one", (t) => {
  const issues = (ssh: object) => {
    const sample = sampleIntentJson();
    const r = intentSchema.safeParse({ ...sample, system: { ...sample.system, ssh } });
    return r.success ? [] : r.error.issues.map((i) => i.path.join("."));
  };
  t.deepEqual(issues({ password_login: false }), ["system.ssh.password_login"]);
  t.deepEqual(issues({ password_login: false, authorized_keys: [key] }), []);
  t.deepEqual(issues({ authorized_keys: ["not a key"] }), ["system.ssh.authorized_keys.0"]);
});

test("an apply that would lock this app out is refused, and says why", async (t) => {
  const dir = tempDir("key");
  const keyPath = join(dir, "id_ed25519");
  writeFileSync(`${keyPath}.pub`, `${key}\n`);
  // A key (this app's login) and the login rules, as one flat set for the cases below.
  const intent = ({ ssh_key_path, password, ...ssh }: { ssh_key_path?: string; password?: string; authorized_keys?: string[]; password_login?: boolean }) => {
    const s = sample();
    return {
      ...s,
      system: { ...s.system, app_login: { key: ssh_key_path, password }, ssh: { authorized_keys: [], password_login: true, ...ssh } },
    } as Intent;
  };
  t.is(await lockoutReason(intent({ ssh_key_path: keyPath, password: "pw" }), nodePlatform), undefined, "password login on, with a password: nothing to lose");
  t.regex((await lockoutReason(intent({ ssh_key_path: keyPath }), nodePlatform))!, /no password to log in with/, "no keys listed is not counted on");
  t.is(await lockoutReason(intent({ ssh_key_path: keyPath, password_login: false, authorized_keys: [key.replace("you@mac", "a different comment")] }), nodePlatform), undefined, "the comment does not matter");
  t.regex((await lockoutReason(intent({ ssh_key_path: keyPath, password_login: false, authorized_keys: [other] }), nodePlatform))!, /not among the authorized keys/);
  t.regex((await lockoutReason(intent({ password_login: false, authorized_keys: [other] }), nodePlatform))!, /no SSH key/);
  t.regex(
    (await lockoutReason(intent({ ssh_key_path: keyPath, authorized_keys: [other] }), nodePlatform))!,
    /no password to log in with, and this app's key is not among/,
    "password login on is no way in without a password to send"
  );
  t.is(await lockoutReason(intent({ password: "pw", authorized_keys: [other] }), nodePlatform), undefined);
});

test("a password too long for OpenWrt's SSH is no way in: refused without a key of this app's, fine with one", async (t) => {
  const dir = tempDir("long-password");
  const keyPath = join(dir, "id_ed25519");
  writeFileSync(`${keyPath}.pub`, `${key}\n`);
  const why = (password: string, own?: { key: string; authorized: string[] }) => {
    const s = sample();
    return lockoutReason(
      { ...s, system: { ...s.system, app_login: { key: own?.key, password }, ssh: { authorized_keys: own?.authorized ?? [], password_login: true } } } as Intent,
      nodePlatform
    );
  };
  t.is(await why("a".repeat(100)), undefined);
  t.regex((await why("a".repeat(101)))!, /over 100 bytes/);
  t.is(await why("é".repeat(50)), undefined);
  t.regex((await why("é".repeat(51)))!, /over 100 bytes/);
  t.is(await why("a".repeat(101), { key: keyPath, authorized: [key] }), undefined, "the key gets it in");
  const alone = sample();
  const long = { ...alone, hardware: alone.hardware.slice(0, 1), system: { ...alone.system, app_login: { password: "a".repeat(101) }, ssh: { authorized_keys: [], password_login: true } } } as Intent;
  t.is(await lockoutReason(long, { ...nodePlatform, isOwnAddress: () => true }), undefined, "on the only device itself, no SSH is used");
  t.regex((await lockoutReason({ ...long, hardware: alone.hardware } as Intent, { ...nodePlatform, isOwnAddress: () => true }))!, /over 100 bytes/, "the others are still reached by it");
});
