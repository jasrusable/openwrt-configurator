// `trust`: meet a device the settings list, from the command line (Hardware ›
// Add's read and pin, src/discover.ts). An access point is found by name, and
// anyone can claim a name in DHCP, so an apply refuses one whose host key was
// never confirmed: here its address is given by the user, its key's
// fingerprint shown, and exactly that key pinned once they agree.
import { CommandSpec } from "../args";
import { inspectReset, readopt } from "../discover";
import { dropbearKeyName } from "../sshFingerprint";
import { CliContext } from "./context";

/** What the device says of itself, safe for a terminal: it is not trusted yet, and an escape could redraw the fingerprint. */
const plain = (text: string) => text.replace(/[^\x20-\x7e]/g, "?");

/** Asked in the terminal; with none (a script), the answer is no. */
const agreed = async ({ platform }: CliContext, question: string) =>
  (await platform.runInteractive(["sh", "-c", 'printf "%s [y/N] " "$1"; read -r a && case "$a" in y|Y|yes) ;; *) exit 1 ;; esac', "sh", question])) === 0;

export const trustCommand = (context: CliContext): CommandSpec => ({
  name: "trust",
  description: "trust a device listed in an intent file: reads it (changing nothing), shows its SSH key's fingerprint, and remembers it once confirmed",
  args: [
    { name: "intent-file", description: "the intent file" },
    { name: "device", description: "its name in the file's hardware" },
    { name: "address", description: "its IP address now" },
  ],
  options: [
    {
      flags: "--fingerprint <sha256>",
      description: "trust it only if this is its key's fingerprint (SHA256:…), without asking: for scripts",
    },
  ],
  action: async ([intentPath, name, address], options) => {
    const { platform } = context;
    const read = await inspectReset({ intentPath, platform, address, name });
    if (!read.ok) throw new Error(read.error.message);
    const { schema, fingerprint, hostKey } = read.value;
    if (!fingerprint || !hostKey) throw new Error(`${address} showed no host key that could be read: nothing was trusted.`);
    console.log(
      [
        `${address} is a ${plain(schema.model ?? schema.name)}, OpenWrt ${plain(schema.version)}.`,
        `Its SSH key: ${fingerprint}`,
        `To be sure it is your device, compare that with what its own console prints for:`,
        `  dropbearkey -y -f /etc/dropbear/dropbear_${dropbearKeyName(hostKey.type)}_host_key`,
      ].join("\n")
    );
    if (!options.fingerprint && !(await agreed(context, `Trust it as ${name}?`))) throw new Error("Nothing was trusted.");
    const trusted = await readopt({ intentPath, platform, address, name, fingerprint: options.fingerprint ?? fingerprint, replace: true });
    if (!trusted.ok) throw new Error(trusted.error.message);
    console.log(`${name} is trusted at ${address}. See what an apply would change: openwrt-configurator provision ${intentPath} --plan`);
  },
});
