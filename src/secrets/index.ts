// Secrets: `$secret` refs resolved from where this host keeps them (the
// macOS keychain, else a 0600 file), and hidden again in what is printed.
import type { Platform } from "../platform";
import { DEFAULT_SECRETS_FILE, secretsFileSource, setFileSecret } from "./file";
import { keychainLookup, keychainMissing, setKeychainSecret } from "./keychain";
import type { SecretSource } from "./refs";

export { DEFAULT_SECRETS_FILE, secretsFileSource, setFileSecret } from "./file";
export { KEYCHAIN_SERVICE, SECURITY_PATH, keychainLookup, parseSecurityPassword, setKeychainSecret, stripOneTrailingNewline } from "./keychain";
export { findPlaintextSecrets } from "./plaintext";
export { redactSecretFields, redactValue } from "./redact";
export { SECRET_NAME_PATTERN, assertSecretName, resolveSecrets, secretRefNames } from "./refs";
export type { SecretLookup, SecretSource } from "./refs";

const secretsPath = (platform: Pick<Platform, "env">) => platform.env("ONC_SECRETS_FILE") ?? DEFAULT_SECRETS_FILE;

/** The macOS keychain on macOS; elsewhere a 0600 JSON file. */
export const defaultSecretSource = (platform: Platform): SecretSource =>
  platform.os === "darwin"
    ? { lookup: keychainLookup(platform), describeMissing: keychainMissing }
    : secretsFileSource({
        path: secretsPath(platform),
        platform,
      });

/** Prompt for a value and keep it where defaultSecretSource looks for it. */
export const setSecret = ({ name, platform }: { name: string; platform: Platform }) =>
  platform.os === "darwin" ? setKeychainSecret({ name, platform }) : setFileSecret({ name, path: secretsPath(platform), platform });
