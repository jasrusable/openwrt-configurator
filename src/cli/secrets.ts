// `secrets set`: a value for `{ "$secret": "name" }` refs, kept in the macOS
// keychain, or elsewhere the 0600 secrets file. `secrets encrypt` and `secrets check`: an intent whose passwords
// are encrypted in the file (src/secrets/sealed.ts), made, and told from one
// that is not.
import { jobPaths } from "../apply/job";
import { CommandSpec } from "../args";
import { isIntent } from "../intent/compile";
import { parseConfigJson } from "../parseJson";
import { setSecret } from "../secrets";
import { intentShape } from "../intent/schema";
import { intentText, sealIntent, secretsByPath } from "../secrets/sealed";
import { backupsOf } from "../settings";
import type { ZodError } from "zod";
import { CliContext } from "./context";

const intentArg = { name: "intent-file", description: "the intent file" };

export const secretsCommand = ({ platform }: CliContext): CommandSpec => ({
  name: "secrets set",
  description:
    'prompt for a value and store it (in the macOS keychain; elsewhere in /etc/onc/secrets.json, or the file ONC_SECRETS_FILE names) for { "$secret": "name" } refs (the value is never printed)',
  args: [
    {
      name: "name",
      description: "secret name matching the $secret field in the config",
    },
  ],
  action: async ([name]) => {
    await setSecret({ name, platform });
  },
});

/** The file as it is on disk, nothing opened, and whether its text says only that (no comment or repeated key holding more). */
const storedIntent = ({ disk }: CliContext, path: string) => {
  const text = disk.readTextFile(path);
  const json = parseConfigJson(text, path);
  if (!isIntent(json)) throw new Error(`${path} is not an intent file.`);
  return { json, asWritten: text === intentText(json) };
};

export const encryptCommand = (context: CliContext): CommandSpec => ({
  name: "secrets encrypt",
  description: "encrypt an intent file's passwords and keys in place, so it can be kept in git; the app keeps them so from then on",
  args: [intentArg],
  action: async ([path]) => {
    const { disk, platform } = context;
    const { json, asWritten } = storedIntent(context, path);
    if (!disk.vault) throw new Error("Encrypting needs the app on a computer: a router's would keep the key beside the file.");
    const { made, place } = disk.vault.ensureKey();
    const count = secretsByPath(json).plain.length;
    if (count || !asWritten) disk.writeFileAtomic(path, intentText(sealIntent(json, disk.vault, json)), 0o600);
    // The copies kept beside it, from before: read and written again, sealed as it now is.
    const { snapshot, live, previous } = jobPaths(path);
    for (const copy of [...backupsOf(disk, path), snapshot, live, previous]) {
      if (disk.fileMode(copy) !== undefined) platform.writeFileAtomic(copy, platform.readTextFile(copy), 0o600);
    }
    console.log(count ? `Encrypted ${count} value${count === 1 ? "" : "s"} in ${path}.` : `${path} is already encrypted.`);
    if (made) console.log(`Made the key, in ${place}. Back it up (a password manager): without it these passwords cannot be read again.`);
  },
});

/**
 * What in a stored intent does not fit its shape, by path: a sealed value
 * never does, and is left out. In a union, the option nearest to fitting says.
 */
const misfits = (error: ZodError, sealed: string[]): string[] =>
  error.issues.flatMap((issue) => {
    const at = issue.path.join(".");
    if (sealed.includes(at)) return [];
    if (issue.code === "invalid_union") return issue.unionErrors.map((option) => misfits(option, sealed)).sort((a, b) => a.length - b.length)[0];
    return issue.code === "unrecognized_keys" ? issue.keys.map((key) => [...issue.path, key].join(".")) : [at || "(top)"];
  });

export const checkSecretsCommand = (context: CliContext): CommandSpec => ({
  name: "secrets check",
  description: "fail if an intent file holds a password or key in plain text (needs no key: for a commit hook)",
  args: [intentArg],
  action: async ([path]) => {
    const { json, asWritten } = storedIntent(context, path);
    const run = `Run: openwrt-configurator secrets encrypt ${path}`;
    const { sealed, plain } = secretsByPath(json);
    if (plain.length) throw new Error(`${path} holds plain text at:\n${plain.map((p) => `  - ${p}`).join("\n")}\n${run}`);
    // Secrets are known by where they are: in a file of another shape (a mistyped or older setting), one could go unseen.
    const shaped = intentShape.safeParse(json);
    const unknown = shaped.success ? [] : misfits(shaped.error, sealed);
    if (unknown.length) throw new Error(`${path} has settings this app does not know, which could hold a password: ${unknown.join(", ")}`);
    if (!asWritten) throw new Error(`${path} is not as this app writes it: a comment or a repeated setting could hold a password.\n${run}`);
    console.log(`${path}: every password and key is encrypted.`);
  },
});
