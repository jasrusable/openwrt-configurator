// A release's paperwork (internal/releasing.md). It touches files only:
// committing, tagging and pushing are done by hand, on purpose.
//   npm run release -- 0.1.8          set the version, date the changelog
//   npm run release -- notes 0.1.8    what the GitHub release will say
const { readFileSync, writeFileSync } = require("fs");
const { join } = require("path");

const repository = "https://github.com/jasrusable/openwrt-configurator";
const versionPattern = /^\d+\.\d+\.\d+$/;

/** The changelog's parts, newest first: each version's date (none while unreleased) and text. */
const sectionsOf = (changelog) =>
  changelog
    .split(/^## /m)
    .slice(1)
    .map((part) => {
      const [heading, ...rest] = part.split("\n");
      const [, version, date] = /^(\S+)(?: - (\d{4}-\d{2}-\d{2}))?$/.exec(heading.trim()) ?? [];
      return { version, date, text: rest.join("\n").trim() };
    });

/** The changelog with what is unreleased dated as `version`, and an empty "Unreleased" above it. */
const dated = (changelog, version, date) => {
  if (!versionPattern.test(version)) throw new Error(`${version}: not a version, like 0.1.8`);
  const sections = sectionsOf(changelog);
  if (sections.some((s) => s.version === version)) throw new Error(`${version} is in CHANGELOG.md already`);
  if (!sections.find((s) => s.version === "Unreleased")?.text) throw new Error("CHANGELOG.md says nothing under Unreleased");
  return changelog.replace(/^## Unreleased$/m, `## Unreleased\n\n## ${version} - ${date}`);
};

/** A version's text for GitHub, where the repository's own links would not lead anywhere; a missing one is refused. */
const notesFor = (changelog, version) => {
  const sections = sectionsOf(changelog);
  const index = sections.findIndex((s) => s.version === version);
  if (index < 0 || !sections[index].date || !sections[index].text) throw new Error(`CHANGELOG.md has no dated entry for ${version}`);
  // The last entry is followed by the file's closing words.
  const text = sections[index].text.replace(/\n+Older versions are on the[\s\S]*$/, "");
  const before = sections[index + 1]?.version;
  return [
    text.replace(/\]\((?!https?:|#)([^)]+)\)/g, `](${repository}/blob/v${version}/$1)`),
    `**To update:** Update in the app's sidebar on a router, or \`brew upgrade openwrt-configurator\` on macOS ([other ways](${repository}/blob/v${version}/docs/install.md)). Nothing changes on your devices until you apply.`,
    ...(before ? [`[Every change since ${before}](${repository}/compare/v${before}...v${version})`] : []),
  ].join("\n\n");
};

const root = join(__dirname, "..");
const edit = (file, change) => {
  const path = join(root, file);
  const before = readFileSync(path, "utf8");
  writeFileSync(path, change(before));
};

const main = ([command, argument]) => {
  if (command === "notes" && argument) return console.log(notesFor(readFileSync(join(root, "CHANGELOG.md"), "utf8"), argument));
  if (!command || argument) throw new Error("Usage: npm run release -- <X.Y.Z> | notes <X.Y.Z>");
  const now = new Date();
  const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
  // First, as it is what refuses.
  edit("CHANGELOG.md", (text) => dated(text, command, today));
  edit("package.json", (text) => text.replace(/^( {2}"version": ")[^"]+/m, `$1${command}`));
  // The file's own version, then its root package's.
  edit("package-lock.json", (text) => text.replace(/^( {2}"version": ")[^"]+/m, `$1${command}`).replace(/^( {6}"version": ")[^"]+/m, `$1${command}`));
  edit("src/cli/index.ts", (text) => text.replace(/(version: ")\d+\.\d+\.\d+/, `$1${command}`));
  console.log(`Version ${command} set. Next: internal/releasing.md, from "Commit".`);
};

module.exports = { dated, notesFor, sectionsOf };

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
