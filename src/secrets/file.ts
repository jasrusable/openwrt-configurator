// A 0600 JSON file of `{ "name": "value" }`: where secrets live on a host
// without a keychain, such as an OpenWrt device.
import { fileErrorCode, Platform } from "../platform";
import { dirname } from "../posixPath";
import { assertSecretName, SecretSource } from "./refs";

/** Where secrets live on a host without a keychain, such as an OpenWrt device. */
export const DEFAULT_SECRETS_FILE = "/etc/onc/secrets.json";

/** Every name and value in the file; none when it does not exist. */
const readSecrets = (path: string, platform: Pick<Platform, "fileMode" | "readTextFile">): Record<string, unknown> => {
  const mode = platform.fileMode(path);
  if (mode === undefined) return {};
  if ((mode & 0o077) !== 0) {
    throw new Error(
      `${path} is accessible to other users (mode ${mode.toString(
        8
      )}); run: chmod 600 ${path}`
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(platform.readTextFile(path));
  } catch (e) {
    if (fileErrorCode(e)) throw new Error(`${path} could not be read (${fileErrorCode(e)}).`);
    // Deliberately no position or excerpt: the offending line is a secret.
    throw new Error(`${path} is not valid JSON.`);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${path} must be a JSON object of secret name to value.`);
  }
  return parsed as Record<string, unknown>;
};

/**
 * Secrets from a JSON file of `{ "name": "value" }`, which must not be readable
 * by anyone but its owner (like an SSH private key).
 */
export const secretsFileSource = ({
  path,
  platform,
}: {
  path: string;
  platform: Pick<Platform, "fileMode" | "readTextFile">;
}): SecretSource => {
  let cache: Record<string, unknown> | undefined;
  const load = () => (cache ??= readSecrets(path, platform));
  return {
    lookup: async (name) => {
      const secrets = load();
      if (!Object.prototype.hasOwnProperty.call(secrets, name))
        return undefined;
      const value = secrets[name];
      if (typeof value !== "string") {
        throw new Error(`Secret "${name}" in ${path} must be a string.`);
      }
      return value;
    },
    describeMissing: (names) =>
      `Missing secrets in ${path}:\n` +
      names.map((name) => `  - ${name}`).join("\n") +
      `\nSet with: openwrt-configurator secrets set <name>`,
  };
};

/**
 * Asks on the terminal itself, twice, showing nothing typed: standard output
 * is the answer, so the value is never in a command line or a file of its
 * own. busybox may have no stty, but its `read` has -s.
 */
const askScript = `
exec 3<>/dev/tty || exit 3
if saved=$(stty -g <&3 2>/dev/null); then
  trap 'stty "$saved" <&3' EXIT
  trap 'exit 130' INT TERM HUP
  stty -echo <&3
  hide=
else
  hide=-s
fi
ask() { printf '%s: ' "$1" >&3; IFS= read -r $hide value <&3 || exit 1; echo >&3; }
ask "Value for $1"; first=$value
ask "Again"
[ "$first" = "$value" ] || exit 4
printf %s "$value"
`;

const askHidden = async (name: string, platform: Pick<Platform, "run">) => {
  const { code, stdout } = await platform.run(["sh", "-c", askScript, "sh", name]);
  if (code === 4) throw new Error("The two values differ: nothing was stored.");
  if (code !== 0) throw new Error("No value was given (this asks on a terminal): nothing was stored.");
  if (!stdout) throw new Error("An empty value: nothing was stored.");
  return stdout;
};

/** Prompt for a value and keep it in the file, made if need be, beside the others. */
export const setFileSecret = async ({
  name,
  path,
  platform,
  ask = askHidden,
}: {
  name: string;
  path: string;
  platform: Pick<Platform, "fileMode" | "readTextFile" | "writeFileAtomic" | "mkdirp" | "run">;
  ask?: (name: string, platform: Pick<Platform, "run">) => Promise<string>;
}) => {
  assertSecretName(name);
  // Refused before the prompt, not after.
  readSecrets(path, platform);
  const value = await ask(name, platform);
  try {
    platform.mkdirp(dirname(path));
    // Read again: the prompt may have waited long.
    platform.writeFileAtomic(path, `${JSON.stringify({ ...readSecrets(path, platform), [name]: value }, null, 2)}\n`, 0o600);
  } catch (e) {
    if (fileErrorCode(e) !== "EACCES") throw e;
    throw new Error(`${path} cannot be written by this user. Name a file of your own in ONC_SECRETS_FILE, set whenever this app runs.`);
  }
  console.log(`Stored secret "${name}" in ${path}.`);
};
