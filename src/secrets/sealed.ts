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
import { fileErrorCode, Platform, Vault } from "../platform";

const mark = "$encrypted";

/** Whether a file's text holds sealed values: told without parsing, as every read asks. */
const holdsSealed = (text: string) => text.includes(`"${mark}"`);

const isSealed = (value: unknown): value is Record<string, unknown> => isPlainObject(value) && Object.prototype.hasOwnProperty.call(value, mark);

/** As a vault writes one: a version, then base64url of at least a nonce and a tag. Anything else could be plain text under the mark. */
const isWellSealed = (value: Record<string, unknown>) => {
  const sealed = value[mark];
  return Object.keys(value).length === 1 && typeof sealed === "string" && /^v\d+:[A-Za-z0-9_-]{38,}$/.test(sealed);
};

/** The secret setting at a path, as its pattern (`wifi.networks.*.password`): what its ciphertext is bound to. */
const secretAt = (path: readonly string[]) => {
  const info = fieldInfo(path);
  return info?.secret ? info.path : undefined;
};

/** A value with `change` made to each secret in it, or to each sealed value wherever it is. */
const mapSecrets = (value: unknown, change: (value: unknown, path: string[]) => unknown, path: string[] = []): unknown => {
  if (value !== null && value !== undefined && (isSealed(value) || secretAt(path) !== undefined)) return change(value, path);
  if (Array.isArray(value)) return value.map((item, i) => mapSecrets(item, change, [...path, String(i)]));
  if (!isPlainObject(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, mapSecrets(child, change, [...path, key])]));
};

const noVault = "These settings hold encrypted passwords, which this machine cannot read: use the app on the computer they are kept on.";

const opened = (value: unknown, path: string[], vault: Vault | undefined): unknown => {
  if (!isSealed(value)) return value;
  const at = path.join(".");
  // Only where a secret goes: anywhere else (a Wi-Fi's name, say) it would be shown to all.
  const setting = secretAt(path);
  if (setting === undefined) throw new Error(`${at}: an encrypted value is only allowed for a password or key.`);
  if (!isWellSealed(value)) throw new Error(`${at}: not an encrypted value.`);
  if (!vault) throw new Error(noVault);
  return JSON.parse(vault.open(value[mark] as string, setting, at));
};

/** An intent with its sealed secrets opened; a plain secret is left as it is. */
export const openIntent = (json: unknown, vault: Vault | undefined) => mapSecrets(json, (value, path) => opened(value, path, vault));

/** An intent with its secrets sealed: one `from` (the sealed file it replaces) holds already, as it is there. */
export const sealIntent = (json: unknown, vault: Vault | undefined, from?: unknown) => {
  if (!vault) throw new Error(noVault);
  // By setting and value, each used once: two alike are not shown to be.
  const keyOf = (path: string[], plain: string) => `${secretAt(path)}\n${plain}`;
  const known = new Map<string, unknown[]>();
  mapSecrets(from, (value, path) => {
    if (isSealed(value)) {
      const key = keyOf(path, JSON.stringify(opened(value, path, vault)));
      known.set(key, [...(known.get(key) ?? []), value]);
    }
    return value;
  });
  return mapSecrets(json, (value, path) => {
    // One sealed already is kept, once it opens: never a mark over plain text.
    if (isSealed(value)) return opened(value, path, vault), value;
    const plain = JSON.stringify(value);
    return known.get(keyOf(path, plain))?.shift() ?? { [mark]: vault.seal(plain, secretAt(path)!) };
  });
};

/** An intent's secrets by path: those sealed, and those not (a mark where none goes, or over something else, included). */
export const secretsByPath = (json: unknown) => {
  const found = { sealed: [] as string[], plain: [] as string[] };
  mapSecrets(json, (value, path) => {
    const sealed = isSealed(value) && isWellSealed(value) && secretAt(path) !== undefined;
    found[sealed ? "sealed" : "plain"].push(path.join("."));
    return value;
  });
  return found;
};

/** An intent file's text, as the app writes one. */
export const intentText = (json: unknown) => JSON.stringify(json, null, 2) + "\n";

/** The intents a path may belong to: itself, or the one it is a copy beside (`<intent>.state/…`, `<name>.<time>.bak`, its .json dropped). */
const intentsOf = (path: string) => {
  const own = path.replace(/\.state\/[^/]+$/, "");
  const stem = own.replace(/\.\d{8}T\d{6}\.\d{3}Z\.bak$/, "");
  return stem === own ? [own] : [`${stem}.json`, stem];
};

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
    } catch (thrown) {
      // Not there: not sealed. There but unreadable: not known, so nothing is written as if it were plain.
      if (fileErrorCode(thrown) === "ENOENT" || fileErrorCode(thrown) === "ENOTDIR") return undefined;
      throw thrown;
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
      const beside = intentsOf(path).map(sealedText).find((text) => text !== undefined);
      const json = beside === undefined ? undefined : intentIn(data);
      disk.writeFileAtomic(path, json === undefined ? data : intentText(sealIntent(json, disk.vault, intentIn(beside!))), mode);
    },
    isSealedFile: (path) => sealedText(path) !== undefined,
  };
};
