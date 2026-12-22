// The intent file: read it (in the current format, with the schema's
// defaults filled in) and save it (validated, compiled, versioned). The
// saved file's version (its sha256) travels with a page: a save or an apply
// naming another version (the file changed in another tab, or by the CLI,
// since) is refused rather than undoing that change.
import { keepSiteSeed } from "../../intent/edits";
import { Intent, intentSchema } from "../../intent/schema";
import { HttpRequest, HttpResponse, Platform } from "../../platform";
import { renameFacts } from "../../deviceFacts";
import { withLock } from "../../lock";
import { problem } from "../../problem";
import { stateLayout } from "../../store";
import { checkedIntent, intentFileOrNothing, readIntentFile, writeIntentFile } from "../../settings";
import { ApiContext, json, problemResponse, respond, Route, withBody } from "../router";

type Files = Pick<Platform, "readTextFile" | "sha256">;

export const versionHeader = "x-onc-version";

export const versionOf = (files: Files, path: string) => {
  try {
    return files.sha256(files.readTextFile(path));
  } catch {
    return "";
  }
};

export const withVersion = (response: HttpResponse, version: string): HttpResponse => ({
  ...response,
  headers: { ...response.headers, [versionHeader]: version },
});

/** The request names a version of the file other than the one saved now. */
export const changedElsewhere = (files: Files, path: string, request: HttpRequest) =>
  request.headers[versionHeader] !== undefined && request.headers[versionHeader] !== versionOf(files, path);

/**
 * A device renamed keeps its facts, pinned host key and all: when it is the
 * save's only change of names, in place. With another removed or added in
 * the same save, which became which is a guess, and a wrong one would have
 * an apply reach one device by another's address and key: then none keep
 * theirs, and the renamed one is confirmed on its page.
 */
const keepRenamedFacts = (files: Parameters<typeof renameFacts>[0], intentPath: string, before: Intent, after: Intent) => {
  const oldNames = before.hardware.map((d) => d.name);
  const newNames = after.hardware.map((d) => d.name);
  const gone = oldNames.filter((name) => !newNames.includes(name));
  const fresh = newNames.filter((name) => !oldNames.includes(name));
  if (gone.length === 1 && fresh.length === 1 && oldNames.indexOf(gone[0]) === newNames.indexOf(fresh[0])) {
    renameFacts(files, intentPath, gone[0], fresh[0]);
  }
};

/** A save: refused over a file changed since the page read it, or with settings that do not hold. */
const save = ({ intentPath, platform, now }: ApiContext, input: unknown, request: HttpRequest): HttpResponse => {
  if (changedElsewhere(platform, intentPath, request)) {
    return problemResponse(
      problem("conflict", "The settings were changed elsewhere since this page read them: yours are kept, check them, then save again.", {
        details: { changedElsewhere: true },
      })
    );
  }
  // Valid and compiling, as every write of the settings is (checkedIntent).
  const checked = checkedIntent(input);
  if (!checked.ok) return problemResponse(checked.error);
  const before = intentSchema.safeParse(intentFileOrNothing(platform, intentPath));
  const intent = before.success ? keepSiteSeed(before.data, checked.value) : checked.value;
  const written = writeIntentFile(platform, intentPath, intent, { keepOld: "older-format", at: now() });
  if (!written.ok) return problemResponse(written.error);
  if (before.success) keepRenamedFacts(platform, intentPath, before.data, intent);
  return withVersion(json(200, intent), versionOf(platform, intentPath));
};

export const intentRoutes = ({ intentPath, platform, now, ...context }: ApiContext): Route[] => [
  {
    path: "/api/intent",
    // In the current format, the only one the UI knows, and with the
    // schema's defaults filled in: a setting a file leaves out must show as
    // its default, or saving would write whatever the control showed. An
    // invalid file comes back as written, for the UI to flag.
    GET: async () => respond(readIntentFile(platform, intentPath), (intent) => withVersion(json(200, intent), versionOf(platform, intentPath))),
    // One save at a time: checked against the saved file, then written over
    // it, two at once would both pass and the first be lost.
    PUT: withBody(async (input, request) => {
      const saved = await withLock(platform, stateLayout(intentPath).saveLock, 1, async () => save({ intentPath, platform, now, ...context }, input, request));
      return saved === "busy" ? problemResponse(problem("busy", "Another save is under way: try again.")) : saved;
    }),
  },
];
