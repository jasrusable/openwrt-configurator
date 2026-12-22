// Hardware added to a device: its driver's package (hardware.*.extra_packages)
// and a USB network adapter as a line's port, which board.json never lists.
import test from "ava";
import { execFileSync } from "child_process";
import { mkdirSync, symlinkSync, writeFileSync } from "fs";
import { join } from "path";
import { deviceSchemaSchema } from "../../deviceSchema";
import { usbPorts } from "../../deviceProbes";
import { getOpenWrtState } from "../../engine/getOpenWrtState";
import { wipeOperations } from "../../engine/uci";
import { parseDeviceFacts } from "../../facts/board";
import { compileIntent } from "../../intent/compile";
import { removedOn } from "../../intent/hardware/constants";
import { Intent, intentSchema } from "../../intent/schema";
import { readRepoJson, sampleIntent, sampleIntentJson } from "../helpers/fixtures";
import { generateIntents } from "../helpers/intentGenerator";
import { tempDir } from "../helpers/tempDir";

const boards = ["src", "tests", "helpers", "boards"];
const facts = (board: string, usb: string[]) =>
  deviceSchemaSchema.parse(
    parseDeviceFacts({ board: readRepoJson(...boards, `${board}.board.json`), system: readRepoJson(...boards, `${board}.system.json`), usbPorts: usb })
  );

const stateFor = (intent: Intent, role: "router" | "access-point", usb: string[] = []) => {
  const plan = compileIntent(intent);
  const deviceConfig = plan.devices.find((d) => d.tags?.role === role)!;
  return getOpenWrtState({ plan, deviceConfig, deviceSchema: facts(role === "router" ? "nanopi-r6s" : "nwa50ax-pro", usb) });
};

test("a device's extra packages go on it alone, beside its role's", (t) => {
  const intent = sampleIntent();
  const before = stateFor(intent, "router").packages;
  intent.hardware.find((d) => d.role === "router")!.extra_packages = ["kmod-usb-net-rtl8152"];
  const after = stateFor(intent, "router").packages;
  t.deepEqual(after.add.filter((p) => !before.add.includes(p)), ["kmod-usb-net-rtl8152"]);
  t.deepEqual(after.remove, before.remove);
  t.false(stateFor(intent, "access-point").packages.add.includes("kmod-usb-net-rtl8152"));
});

test("an extra package the app removes there is refused, as is what is no package name", (t) => {
  const issues = (role: string, name: string) => {
    const json = sampleIntentJson();
    json.hardware.find((d: { role: string }) => d.role === role).extra_packages = [name];
    const parsed = intentSchema.safeParse(json);
    return parsed.success ? [] : parsed.error.issues.map((i) => i.message);
  };
  t.deepEqual(issues("access-point", "dnsmasq"), ["dnsmasq is one this app removes from an access point"]);
  t.deepEqual(issues("router", "dnsmasq"), []);
  t.is(issues("router", "-dnsmasq").length, 1);
  t.is(issues("router", "a; reboot").length, 1);
});

test("what an extra package may not be is exactly what some feature removes on the role", (t) => {
  const removed = (role: "router" | "access-point") => [
    ...new Set(
      generateIntents(20).flatMap((intent) => {
        const plan = compileIntent(intent);
        return plan.devices
          .filter((d) => d.tags?.role === role)
          .flatMap((deviceConfig) => getOpenWrtState({ plan, deviceConfig, deviceSchema: facts("nwa50ax-pro", ["eth1", "eth2", "lan2", "lan3", "lan4", "wan"]) }).packages.remove);
      })
    ),
  ];
  t.deepEqual(removed("access-point").sort(), removedOn("access-point").sort());
});

test("USB adapters are read from the kernel: wired ones only, none of the board's", (t) => {
  const sys = tempDir("sysfs");
  const add = (name: string, { bus, type = "1", uevent = `INTERFACE=${name}\n` }: { bus?: string; type?: string; uevent?: string }) => {
    mkdirSync(join(sys, name, "device"), { recursive: true });
    if (bus) symlinkSync(`../../../../bus/${bus}`, join(sys, name, "device", "subsystem"));
    writeFileSync(join(sys, name, "type"), `${type}\n`);
    writeFileSync(join(sys, name, "uevent"), uevent);
  };
  add("eth0", { bus: "platform" });
  add("eth2", { bus: "usb" });
  add("lo", { type: "772" });
  add("phy1-ap0", { bus: "usb", uevent: "DEVTYPE=wlan\nINTERFACE=phy1-ap0\n" });
  add("wwan0", { bus: "usb", uevent: "DEVTYPE=wwan\nINTERFACE=wwan0\n" });
  const stdout = execFileSync("sh", ["-c", usbPorts.command.replace("/sys/class/net", sys)], { encoding: "utf8" });
  t.deepEqual(usbPorts.parse({ stdout, stderr: "", code: 0 }), ["eth2"]);
  t.deepEqual(facts("nanopi-r6s", ["eth1", "eth3"]).ports!.filter((p) => p.usb), [{ name: "eth3", usb: true }], "eth1 is the board's own");
});

test("a line may use a USB adapter; plugged in and unused, it changes nothing", (t) => {
  const intent = sampleIntent();
  t.deepEqual(stateFor(intent, "router", ["eth3"]), stateFor(intent, "router"), "never joins the home network by itself");
  const [main] = intent.internet.lines;
  const second: Intent = {
    ...intent,
    internet: { ...intent.internet, lines: [main, { ...main, id: "wanb", name: "Second", type: "dhcp", port: "eth3", ipv6: { enabled: false, prefix: "auto" } }] },
  };
  const line = stateFor(second, "router", ["eth3"]).config.network;
  t.true(JSON.stringify(line).includes('"eth3"'));
  t.deepEqual(stateFor(second, "router").config, stateFor(second, "router", ["eth3"]).config, "unplugged, its line is only down: all else still applies");
  const mistyped = { ...second, internet: { ...second.internet, lines: second.internet.lines.map((l) => (l.port ? { ...l, port: "lan7" } : l)) } };
  t.throws(() => stateFor(mistyped, "router"), { message: /has no port lan7/ });
});

test("a second internet port never joins the home network while a line is on the first; an access point keeps them all", (t) => {
  // A Banana Pi BPI-R3's ports, as OpenWrt's board.d gives them: "lan1 lan2 lan3 lan4 sfp2" "sfp1 wan".
  const ports = [
    ...["lan1", "lan2", "lan3", "lan4", "sfp2"].map((name) => ({ name, default_role: "lan" as const })),
    ...["sfp1", "wan"].map((name) => ({ name, default_role: "wan" as const })),
  ];
  const schema = deviceSchemaSchema.parse({ name: "bananapi,bpi-r3", version: "25.12.6", sw_config: false, ports, radios: [] });
  const plan = compileIntent(sampleIntent());
  const bridge = (role: "router" | "access-point") => {
    const { config } = getOpenWrtState({ plan, deviceConfig: plan.devices.find((d) => d.tags?.role === role)!, deviceSchema: schema });
    return (config.network!.device ?? []).filter((d) => d.type === "bridge").flatMap((d) => d.ports ?? []);
  };
  const router = bridge("router");
  t.true(["lan1", "lan2", "lan3", "lan4", "sfp2"].every((p) => router.includes(p)));
  t.false(router.includes("wan"), "a provider's cable in it would be in front of the firewall");
  t.true(bridge("access-point").includes("wan"), "no line there: every port is the network's");
});

test("the wipe keeps the pins that power things, and the signal LEDs", (t) => {
  const plan = compileIntent(sampleIntent());
  const device = plan.devices[0];
  const { keep } = getOpenWrtState({ plan, deviceConfig: device, deviceSchema: deviceSchemaSchema.parse({ name: "x,y", version: "25.12.6", ports: [{ name: "eth0", default_role: "lan" }, { name: "eth1", default_role: "wan" }], radios: [] }) });
  const section = (type: string) => ({ type, name: `${type}1`, options: { name: "x" } });
  const gone = wipeOperations({ system: ["gpio_switch", "rssid", "led", "timeserver"].map(section) } as any, keep);
  t.notRegex(JSON.stringify(gone), /gpio_switch|rssid|led1/);
  t.regex(JSON.stringify(gone), /timeserver1/, "the rest still goes");
});
