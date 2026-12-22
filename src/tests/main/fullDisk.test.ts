// A save with no room for it, on a router (QuickJS): refused, and what was
// there kept. A limit on a file's size stands in for the full disk: both
// make the write itself fail.
import test from "ava";
import { spawnSync } from "child_process";
import { readdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { repoRoot } from "../helpers/fixtures";
import { tempDir } from "../helpers/tempDir";

const { bundleForQjs } = require(join(repoRoot, "scripts", "bundle.js"));
const qjsTest = spawnSync("sh", ["-c", "command -v qjs"]).status === 0 ? test : test.skip;

qjsTest("a save that does not fit is refused and leaves the settings as they were; one that fits is saved", (t) => {
  const dir = tempDir("full-disk");
  const entry = join(dir, "write.mjs");
  bundleForQjs(join(repoRoot, "src/tests/helpers/qjsWriteEntry.ts"), entry);
  const settings = join(dir, "intent.json");
  writeFileSync(settings, "the old settings");
  const save = (size: number) =>
    spawnSync("sh", ["-c", `trap '' XFSZ; ulimit -f 16; exec qjs --module "$@"`, "sh", entry, settings, String(size)], { encoding: "utf8" }).stdout;
  t.regex(save(200_000), /^refused/);
  t.is(readFileSync(settings, "utf8"), "the old settings");
  t.deepEqual(readdirSync(dir).filter((f) => f.includes("onc-tmp")), [], "nothing half-written left behind");
  t.regex(save(5000), /^saved/);
  t.is(readFileSync(settings, "utf8").length, 5000);
});
