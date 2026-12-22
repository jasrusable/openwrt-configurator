// The docs say what the code does: the generated pages (scripts/docs.ts) are
// as they would be made now, every whole file shown compiles, and every link
// between pages leads somewhere.
import test from "ava";
import { execFileSync } from "child_process";
import { existsSync, readdirSync, readFileSync } from "fs";
import { dirname, join } from "path";
import { checkExamples, pages } from "../../../scripts/docs";
import { deviceSchemaSchema } from "../../deviceSchema";
import { getOpenWrtState } from "../../engine/getOpenWrtState";
import { compileIntent } from "../../intent/compile";
import { intentSchema } from "../../intent/schema";
import { planText } from "../../applyPlanText";
import { examplePlan } from "../helpers/examplePlan";
import { readRepoJson, repoRoot } from "../helpers/fixtures";

const text = (path: string) => readFileSync(join(repoRoot, path), "utf8");
const pagesIn = (folder: string) => readdirSync(join(repoRoot, folder)).filter((f) => f.endsWith(".md")).map((f) => `${folder}/${f}`);
/** For those who work on the app: AGENTS.md (CLAUDE.md is a link to it) and internal/, its plans (design/) left as they were made. */
const internalDocuments = ["AGENTS.md", ...pagesIn("internal")];
const documents = ["README.md", "CHANGELOG.md", ...pagesIn("docs"), ...internalDocuments];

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

test("every file the internal docs name is there", (t) => {
  const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: repoRoot, encoding: "utf8" }).split("\n").filter((f) => f && existsSync(join(repoRoot, f)));
  const known = (named: string) => files.some((f) => f === named || f.endsWith(`/${named}`) || f.startsWith(`${named.replace(/\/$/, "")}/`));
  internalDocuments.forEach((path) => {
    const named = [...text(path).replace(/```[\s\S]*?```/g, "").matchAll(/`([\w./-]+)`/g)].map(([, name]) => name);
    named
      .filter((name) => /\.(ts|tsx|js|sh|yml)$/.test(name) || /^(src|ui|scripts|packaging|bin|internal)\//.test(name))
      .forEach((name) => t.true(known(name), `${path}: ${name}`));
  });
});

/** The README's network file, read anew. */
const readmeExample = () => intentSchema.parse(JSON.parse(/```json\n(\{\n {2}"schema"[\s\S]*?)```/.exec(text("README.md"))![1]));

/** What the README's guest network is compiled to on a captured board, as its table says it. */
const guestOn = (role: string, board: string) => {
  const plan = compileIntent(readmeExample());
  const deviceConfig = plan.devices.find((d) => d.tags?.role === role)!;
  const deviceSchema = deviceSchemaSchema.parse(readRepoJson("deviceSchemas", `${board}.json`));
  const { config } = getOpenWrtState({ plan, deviceConfig, deviceSchema });
  const sections = (name: string, type: string) => config[name]?.[type] ?? [];
  const vlan = ["bridge-vlan", "switch_vlan"].flatMap((type) => sections("network", type).filter((s) => s.vlan === 20).map((s) => ({ type, ports: s.ports })));
  const network = sections("network", "interface").find((s) => s[".name"] === "guest")!;
  const radios = sections("wireless", "wifi-iface").filter((s) => s.network === "guest").length;
  return [
    vlan.map(({ type, ports }) => `\`${type}\`<br>\`${[ports].flat().join(" ")}\``).join(),
    `\`${network.proto}\`${network.ipaddr ? `<br>\`${network.ipaddr}\`` : ""}`,
    sections("dhcp", "dhcp").some((s) => s.interface === "guest" && s.dhcpv4 === "server" && s.ra === "server") ? "served" : "none",
    sections("firewall", "zone").some((s) => s.name === "guest")
      ? `own zone, to ${sections("firewall", "forwarding").filter((s) => s.src === "guest").map((s) => `\`${s.dest}\``).join(" and ")} only`
      : "none",
    radios === 0 ? "no radios" : radios === 2 ? "both radios" : `${radios} radios`,
  ];
};

test("the README's table of one network on three boards is what the engine makes", (t) => {
  const columns = [
    guestOn("router", "friendlyarm,nanopi-r6s"),
    guestOn("router", "tplink,archer-c50-v4"),
    guestOn("access-point", "zyxel,nwa50ax-pro"),
  ];
  const rows = ["VLAN 20", "Interface", "DHCP and RA", "Firewall", "Wi-Fi"].map((name, i) => `| **${name}** | ${columns.map((c) => c[i]).join(" | ")} |`);
  rows.forEach((row) => t.true(text("README.md").includes(row), row));
});

test("the README's change plan is what --plan prints: guests isolated, and a channel changed by hand", (t) => {
  const after = readmeExample();
  after.wifi.networks[1].isolate_clients = true;
  const printed = planText(
    examplePlan({
      before: readmeExample(),
      after,
      boards: { router: "friendlyarm,nanopi-r6s", office: "zyxel,nwa50ax-pro" },
      drift: (hostname, now) =>
        hostname !== "office"
          ? now
          : { ...now, config: { ...now.config, wireless: now.config.wireless.map((s) => (s.name === "radio1" ? { ...s, options: { ...s.options, channel: "100" } } : s)) } },
    })
  );
  const shown = /```text\n([\s\S]*?)```/.exec(text("README.md"))?.[1].trim();
  // Its items only: the verdict and what to know first come before them.
  t.is(shown, printed.slice(printed.indexOf("\n[") + 1));
});
