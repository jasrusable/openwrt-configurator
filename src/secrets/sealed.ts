// An intent's secrets encrypted where they are in the file, so it can be kept
// in git: `"password": { "$encrypted": "v1:…" }`. The whole app works on plain
// text: `withSealedFiles` wraps the platform's file reads and writes, so a
// sealed intent, and every copy of it (a replaced file, an apply's snapshots),
// is opened as it is read and sealed as it is written, and nothing else knows.
// A file is sealed once `secrets encrypt` made it so, and stays so.
//
// Which values are secret is the settings' own mark (fields.ts `secret`). A
// secret that did not change keeps its ciphertext, so a diff shows only what
// did. The key is the platform's (`vault`); without one, nothing is guessed:
// reading or writing a sealed file fails.
import { fieldInfo } from "../intent/fields";
import { isIntent } from "../intent/compile";
import { isPlainObject } from "../json";
import { parseConfigJson } from "../parseJson";
import type { Platform, Vault } from "../platform";

const mark = "$encrypted";

/** Whether a file's text holds sealed values: told without parsing, as every read asks. */
const holdsSealed = (text: string) => text.includes(`"${mark}"`);

const isSealed = (value: unknown): value is Record<string, unknown> => isPlainObject(value) && Object.prototype.hasOwnProperty.call(value, mark);

const isSecretPath = (path: readonly string[]) => fieldInfo(path)?.secret === true;

/** A value with `change` made to each secret in it, or to each sealed value wherever it is. */
const mapSecrets = (value: unknown, change: (value: unknown, path: string[]) => unknown, path: string[] = []): unknown => {
  if (value !== null && value !== undefined && (isSealed(value) || isSecretPath(path))) return change(value, path);
  if (Array.isArray(value)) return value.map((item, i) => mapSecrets(item, change, [...path, String(i)]));
  if (!isPlainObject(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, mapSecrets(child, change, [...path, key])]));
};

const noVault = "These settings hold encrypted passwords, which this machine cannot read: use the app on the computer they are kept on.";

const opened = (value: unknown, path: string[], vault: Vault | undefined): unknown => {
  if (!isSealed(value)) return value;
  const at = path.join(".");
  // Only where a secret goes: anywhere else (a Wi-Fi's name, say) it would be shown to all.
  if (!isSecretPath(path)) throw new Error(`${at}: an encrypted value is only allowed for a password or key.`);
  const sealed = value[mark];
  if (Object.keys(value).length !== 1 || typeof sealed !== "string") throw new Error(`${at}: not an encrypted value.`);
  if (!vault) throw new Error(noVault);
  return JSON.parse(vault.open(sealed, at));
};

/** An intent with its sealed secrets opened; a plain secret is left as it is. */
export const openIntent = (json: unknown, vault: Vault | undefined) => mapSecrets(json, (value, path) => opened(value, path, vault));

/** An intent with its secrets sealed: one `from` (the sealed file it replaces) holds already, as it is there. */
export const sealIntent = (json: unknown, vault: Vault | undefined, from?: unknown) => {
  if (!vault) throw new Error(noVault);
  // Each used once: two alike are not shown to be.
  const known = new Map<string, unknown[]>();
  mapSecrets(from, (value, path) => {
    if (isSealed(value)) {
      const plain = JSON.stringify(opened(value, path, vault));
      known.set(plain, [...(known.get(plain) ?? []), value]);
    }
    return value;
  });
  return mapSecrets(json, (value) => {
    if (isSealed(value)) return value;
    const plain = JSON.stringify(value);
    return known.get(plain)?.shift() ?? { [mark]: vault.seal(plain) };
  });
};

/** The secrets an intent keeps in plain text, by path: none, in a file fit to commit. */
export const plainSecrets = (json: unknown) => {
  const paths: string[] = [];
  mapSecrets(json, (value, path) => {
    if (!isSealed(value)) paths.push(path.join("."));
    return value;
  });
  return paths;
};

/** An intent file's text, as the app writes one. */
export const intentText = (json: unknown) => JSON.stringify(json, null, 2) + "\n";

/** The intent a path belongs to: itself, or the one it is a copy beside (`<intent>.state/…`, `<name>.<time>.bak`). */
const intentOf = (path: string) =>
  path.replace(/\.state\/[^/]+$/, "").replace(/\.\d{8}T\d{6}\.\d{3}Z\.bak$/, ".json");

const intentIn = (text: string) => {
  try {
    const json = parseConfigJson(text);
    return isIntent(json) ? json : undefined;
  } catch {
    return undefined;
  }
};

/** The platform, its sealed intents read as plain ones and written sealed. */
export const withSealedFiles = (disk: Platform): Platform => {
  const sealedText = (path: string) => {
    try {
      const text = disk.readTextFile(path);
      return holdsSealed(text) ? text : undefined;
    } catch {
      return undefined;
    }
  };
  return {
    ...disk,
    readTextFile: (path) => {
      const text = disk.readTextFile(path);
      const json = holdsSealed(text) ? intentIn(text) : undefined;
      return json === undefined ? text : intentText(openIntent(json, disk.vault));
    },
    writeFileAtomic: (path, data, mode) => {
      const beside = sealedText(intentOf(path));
      const json = beside === undefined ? undefined : intentIn(data);
      disk.writeFileAtomic(path, json === undefined ? data : intentText(sealIntent(json, disk.vault, intentIn(beside!))), mode);
    },
    isSealedFile: (path) => sealedText(path) !== undefined,
  };
};
