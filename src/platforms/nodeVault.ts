// The vault under Node: AES-256-GCM, a random nonce per value, each bound to
// its setting (so one moved to another, a token's say, does not open), one key
// kept where `$secret` values are (the macOS keychain, else the 0600 secrets
// file). Synchronous, as reading a file is; the key is read once.
import { execFileSync, spawnSync } from "child_process";
import { createCipheriv, createDecipheriv, randomBytes } from "crypto";
import { readFileSync, statSync } from "fs";
import type { Vault } from "../platform";
import { DEFAULT_SECRETS_FILE, KEYCHAIN_SERVICE, parseSecurityPassword, SECURITY_PATH } from "../secrets";

/** The key's name among the secrets. */
export const vaultKeyName = "intent-key";

const version = "v1:";
const nonceBytes = 12;
const tagBytes = 16;

export type KeyStore = {
  read: () => string | undefined;
  /** Keeps a new key; never called over one already there. */
  add: (key: string) => void;
  /** Where it is, for a message. */
  place: string;
};

const keychain: KeyStore = {
  place: `the macOS keychain (service ${KEYCHAIN_SERVICE}, account ${vaultKeyName})`,
  read: () => {
    const found = spawnSync(SECURITY_PATH, ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", vaultKeyName, "-g"], { encoding: "utf8" });
    if (found.status === 44) return undefined;
    // Never what it printed: the key is on stderr.
    if (found.status !== 0) throw new Error(`The encryption key could not be read from the keychain (security exited ${found.status ?? "without a status"}).`);
    return parseSecurityPassword(found.stderr);
  },
  // Through stdin: an argument would show in the process list.
  add: (key) => {
    execFileSync(SECURITY_PATH, ["-i"], { input: `add-generic-password -s ${KEYCHAIN_SERVICE} -a ${vaultKeyName} -w ${key}\n`, stdio: ["pipe", "ignore", "ignore"] });
  },
};

const secretsFile = (path: string): KeyStore => ({
  place: path,
  read: () => {
    const mode = statSync(path, { throwIfNoEntry: false })?.mode;
    if (mode === undefined) return undefined;
    if (mode & 0o077) throw new Error(`${path} is accessible to other users; run: chmod 600 ${path}`);
    let key: unknown;
    try {
      key = JSON.parse(readFileSync(path, "utf8"))?.[vaultKeyName];
    } catch {
      throw new Error(`${path} is not valid JSON.`);
    }
    return typeof key === "string" ? key : undefined;
  },
  add: () => {
    throw new Error(`Add "${vaultKeyName}" to ${path} (mode 0600): the key from the computer that encrypted the settings, or 32 random bytes as base64url.`);
  },
});

export const nodeVault = (store: KeyStore): Vault => {
  let kept: Buffer | undefined;
  const read = () => {
    if (kept) return kept;
    const text = store.read();
    if (text === undefined) return undefined;
    const key = Buffer.from(text.trim(), "base64url");
    if (key.length !== 32) throw new Error(`The encryption key in ${store.place} is not one of this app's.`);
    return (kept = key);
  };
  const key = () => {
    const found = read();
    if (!found) throw new Error(`The key to these settings' passwords is not in ${store.place}. Restore it from your backup of it: openwrt-configurator secrets set ${vaultKeyName}`);
    return found;
  };
  return {
    ensureKey: () => {
      if (read()) return { made: false, place: store.place };
      const made = randomBytes(32).toString("base64url");
      store.add(made);
      // Nothing is encrypted with a key that was not kept.
      if (store.read() !== made) throw new Error(`The new encryption key could not be kept in ${store.place}.`);
      return { made: true, place: store.place };
    },
    seal: (text, setting) => {
      const nonce = randomBytes(nonceBytes);
      const cipher = createCipheriv("aes-256-gcm", key(), nonce, { authTagLength: tagBytes }).setAAD(Buffer.from(version + setting));
      const sealed = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
      return version + Buffer.concat([nonce, sealed, cipher.getAuthTag()]).toString("base64url");
    },
    open: (sealed, setting, at) => {
      if (!sealed.startsWith(version)) throw new Error(`${at}: encrypted by a newer version of this app.`);
      const secret = key();
      const bytes = Buffer.from(sealed.slice(version.length), "base64url");
      try {
        const decipher = createDecipheriv("aes-256-gcm", secret, bytes.subarray(0, nonceBytes), { authTagLength: tagBytes });
        decipher.setAAD(Buffer.from(version + setting));
        decipher.setAuthTag(bytes.subarray(-tagBytes));
        return decipher.update(bytes.subarray(nonceBytes, -tagBytes), undefined, "utf8") + decipher.final("utf8");
      } catch {
        throw new Error(`${at} cannot be decrypted: it was changed, moved from another setting, or encrypted with another key than the one in ${store.place}.`);
      }
    },
  };
};

export const defaultVault = nodeVault(
  process.platform === "darwin" ? keychain : secretsFile(process.env.ONC_SECRETS_FILE ?? DEFAULT_SECRETS_FILE)
);
