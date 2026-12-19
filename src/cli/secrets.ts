// `secrets set`: a value for `{ "$secret": "name" }` refs, kept in the macOS
// keychain. `secrets encrypt` and `secrets check`: an intent whose passwords
// are encrypted in the file (src/secrets/sealed.ts), made, and told from one
// that is not.
import { jobPaths } from "../apply/job";
import { CommandSpec } from "../args";
import { isIntent } from "../intent/compile";
import { parseConfigJson } from "../parseJson";
import { setKeychainSecret } from "../secrets";
import { intentShape } from "../intent/schema";
import { intentText, plainSecrets, sealIntent } from "../secrets/sealed";
import { backupsOf } from "../settings";
import { CliContext } from "./context";

const intentArg = { name: "intent-file", description: "the intent file" };

export const secretsCommand = ({ platform }: CliContext): CommandSpec => ({
  name: "secrets set",
  description:
    'prompt for a value and store it in the macOS keychain for { "$secret": "name" } refs (the value is never printed)',
  args: [
    {
      name: "name",
      description: "secret name matching the $secret field in the config",
    },
  ],
  action: async ([name]) => {
    await setKeychainSecret({ name, platform });
  },
});

/** The file as it is on disk, nothing opened. */
const storedIntent = ({ disk }: CliContext, path: string) => {
  const json = parseConfigJson(disk.readTextFile(path), path);
  if (!isIntent(json)) throw new Error(`${path} is not an intent file.`);
  return json;
};

export const encryptCommand = (context: CliContext): CommandSpec => ({
  name: "secrets encrypt",
  description: "encrypt an intent file's passwords and keys in place, so it can be kept in git; the app keeps them so from then on",
  args: [intentArg],
  action: async ([path]) => {
    const { disk, platform } = context;
    const stored = storedIntent(context, path);
    if (!disk.vault) throw new Error("Encrypting needs the app on a computer: a router's would keep the key beside the file.");
    const { made, place } = disk.vault.ensureKey();
    const count = plainSecrets(stored).length;
    if (count) disk.writeFileAtomic(path, intentText(sealIntent(stored, disk.vault, stored)), 0o600);
    // The copies kept beside it, from before: read and written again, sealed as it now is.
    const { snapshot, live, previous } = jobPaths(path);
    for (const copy of [...backupsOf(disk, path), snapshot, live, previous]) {
      if (disk.fileMode(copy) !== undefined) platform.writeFileAtomic(copy, platform.readTextFile(copy), 0o600);
    }
    console.log(count ? `Encrypted ${count} value${count === 1 ? "" : "s"} in ${path}.` : `${path} is already encrypted.`);
    if (made) console.log(`Made the key, in ${place}. Back it up (a password manager): without it these passwords cannot be read again.`);
  },
});

/** Settings the intent's shape does not have, by path; each sealed value stands for one that fits. */
const unknownSettings = (stored: unknown) => {
  const shaped = intentShape.safeParse(stored);
  return shaped.success
    ? []
    : shaped.error.issues.flatMap((issue) => (issue.code === "unrecognized_keys" ? issue.keys.map((key) => [...issue.path, key].join(".")) : []));
};

export const checkSecretsCommand = (context: CliContext): CommandSpec => ({
  name: "secrets check",
  description: "fail if an intent file holds a password or key in plain text (needs no key: for a commit hook)",
  args: [intentArg],
  action: async ([path]) => {
    const stored = storedIntent(context, path);
    const plain = plainSecrets(stored);
    if (plain.length) throw new Error(`${path} holds plain text at:\n${plain.map((p) => `  - ${p}`).join("\n")}\nRun: openwrt-configurator secrets encrypt ${path}`);
    // Secrets are known by where they are: in a file of another shape (a mistyped or older setting), one could go unseen.
    const unknown = unknownSettings(stored);
    if (unknown.length) throw new Error(`${path} has settings this app does not know, which could hold a password: ${unknown.join(", ")}`);
    console.log(`${path}: every password and key is encrypted.`);
  },
});
