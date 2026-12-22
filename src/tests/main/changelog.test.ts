// CHANGELOG.md is what a GitHub release says (scripts/release.js,
// internal/releasing.md): its shape, and one version wherever it is written.
import test from "ava";
import { readFileSync } from "fs";
import { join } from "path";
import { repoRoot } from "../helpers/fixtures";

const { dated, notesFor, sectionsOf } = require("../../../scripts/release.js") as {
  dated: (changelog: string, version: string, date: string) => string;
  notesFor: (changelog: string, version: string) => string;
  sectionsOf: (changelog: string) => { version?: string; date?: string; text: string }[];
};

const text = (path: string) => readFileSync(join(repoRoot, path), "utf8");
const changelog = text("CHANGELOG.md");
const headings = ["Before you update", "Added", "Changed", "Fixed", "On your devices"];
const order = (version: string) => version.split(".").reduce((sum, n) => sum * 1000 + Number(n), 0);

test("Unreleased first, then every version dated, newest first, its headings known and in order", (t) => {
  const [first, ...versions] = sectionsOf(changelog);
  t.is(first.version, "Unreleased");
  versions.forEach(({ version, date, text }, i) => {
    t.regex(version ?? "", /^\d+\.\d+\.\d+$/);
    t.truthy(date, version);
    t.truthy(text, version);
    if (i) t.true(order(versions[i - 1].version!) > order(version!), `${version} after ${versions[i - 1].version}`);
  });
  for (const { version, text } of [first, ...versions]) {
    const used = [...text.matchAll(/^### (.+)$/gm)].map(([, h]) => h);
    t.deepEqual(used, headings.filter((h) => used.includes(h)), version);
  }
});

test("the version is the same wherever it is written", (t) => {
  const { version } = JSON.parse(text("package.json"));
  const lock = JSON.parse(text("package-lock.json"));
  t.is(lock.version, version);
  t.is(lock.packages[""].version, version);
  t.is(/version: "([\d.]+)"/.exec(text("src/cli/index.ts"))?.[1], version);
});

test("a release dates what is unreleased, once, and its notes stand on their own on GitHub", (t) => {
  const before = "# Changelog\n\n## Unreleased\n\n### Fixed\n\n- A bug, see [how](docs/faq.md#a)\n\n## 0.1.0 - 2026-01-01\n\n- First\n";
  const after = dated(before, "0.2.0", "2026-02-03");
  t.deepEqual(sectionsOf(after).map((s) => [s.version, s.date]), [["Unreleased", undefined], ["0.2.0", "2026-02-03"], ["0.1.0", "2026-01-01"]]);
  const notes = notesFor(after, "0.2.0");
  t.true(notes.startsWith("### Fixed\n\n- A bug, see [how](https://github.com/jasrusable/openwrt-configurator/blob/v0.2.0/docs/faq.md#a)"));
  t.true(notes.includes("compare/v0.1.0...v0.2.0"));
  t.throws(() => dated(after, "0.3.0", "2026-02-04"), { message: /nothing under Unreleased/ });
  t.throws(() => dated(before, "0.1.0", "2026-02-04"), { message: /already/ });
  t.throws(() => dated(before, "v1", "2026-02-04"), { message: /not a version/ });
  t.throws(() => notesFor(before, "0.2.0"), { message: /no dated entry/ });
});
