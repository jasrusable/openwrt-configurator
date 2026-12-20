// The docs say what the code does: the generated pages (scripts/docs.ts) are
// as they would be made now, every whole file shown compiles, and every link
// between pages leads somewhere.
import test from "ava";
import { existsSync, readdirSync, readFileSync } from "fs";
import { dirname, join } from "path";
import { checkExamples, pages } from "../../../scripts/docs";
import { compileIntent } from "../../intent/compile";
import { intentSchema } from "../../intent/schema";
import { repoRoot } from "../helpers/fixtures";

const text = (path: string) => readFileSync(join(repoRoot, path), "utf8");
const documents = ["README.md", ...readdirSync(join(repoRoot, "docs")).filter((f) => f.endsWith(".md")).map((f) => `docs/${f}`)];

Object.entries(pages).forEach(([path, page]) =>
  test(`${path} is as the code makes it (npm run docs)`, (t) => t.is(text(path), page()))
);

test("every example in the configuration reference compiles", (t) => t.notThrows(checkExamples));

test("every whole network file shown compiles", (t) => {
  const files = documents.flatMap((path) => [...text(path).matchAll(/```json\n(\{\n {2}"schema"[\s\S]*?)```/g)].map((m) => ({ path, json: m[1] })));
  t.true(files.some(({ path }) => path === "README.md"));
  files.forEach(({ path, json }) => t.notThrows(() => compileIntent(intentSchema.parse(JSON.parse(json))), path));
});

/** A heading's anchor, as GitHub makes it. */
const anchors = (path: string) =>
  [...text(path).replace(/```[\s\S]*?```/g, "").matchAll(/^#+ (.+)$/gm)].map(([, heading]) =>
    heading.toLowerCase().replace(/[^\p{L}\p{N}_\- ]/gu, "").replace(/ /g, "-")
  );

test("every link between the docs leads to a file, and a heading in it", (t) => {
  documents.forEach((path) =>
    [...text(path).matchAll(/(?:\]\(|src(?:set)?=")([^)"\s]+)/g)].forEach(([, link]) => {
      if (/^[a-z]+:/.test(link)) return;
      const [file, anchor] = link.split("#");
      const target = file ? join(dirname(path), file) : path;
      t.true(existsSync(join(repoRoot, target)), `${path}: ${link}`);
      if (anchor) t.true(anchors(target).includes(anchor), `${path}: ${link}`);
    })
  );
});
