// The app's own services on a device (src/intent/service.ts): whichever
// feature or patch has one, a changed script or argument reaches the process.
import test from "ava";
import { compileIntent } from "../../intent/compile";
import { sampleIntent } from "../helpers/fixtures";

test("every service of the app's that stays running is started again when its script or arguments change, and only then", (t) => {
  const intent = sampleIntent();
  intent.wifi.mesh.enabled = true;
  intent.hardware.filter((d) => d.role === "access-point").forEach((d) => (d.uplink = "mesh"));
  intent.wifi.networks.forEach((ssid) => (ssid.proxy_arp = true));
  const { files, services } = compileIntent(intent);
  const kept = files.filter((f) => f.path.startsWith("/etc/init.d/") && f.content.includes("procd_set_param command"));
  t.deepEqual(kept.map((f) => f.path.replace("/etc/init.d/", "")).sort(), ["onc-bss-load", "onc-mesh-rescue", "onc-odhcpd-watch", "onc-proxy-arp"]);
  kept.forEach(({ path, content, runAfterReload }) => {
    const script = /procd_set_param command (\S+)/.exec(content)![1];
    // procd keeps a process whose command line is the same, unless a file it watches differs.
    t.true(content.includes(`procd_set_param file ${script}\n`), `${path}: its script watched`);
    t.is(runAfterReload, `${path} start`, "procd is told, as a reload does not");
    t.true(files.some((f) => f.path === script && f.mode === "0755"));
    t.true(services.some((s) => s.running && path.endsWith(`/${s.name}`)));
  });
});
