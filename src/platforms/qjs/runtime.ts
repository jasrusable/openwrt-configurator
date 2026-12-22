// QuickJS's built-in modules, typed. @types/node owns the name "os", so
// QuickJS's `os` is described by the global QuickJsOs interface and cast here.
import * as osModule from "os";
import * as std from "std";

export const os = osModule as unknown as QuickJsOs;

export const sleep = (ms: number) =>
  new Promise<void>((resolve) => os.setTimeout(resolve, ms));

export const fileExists = (path: string) => os.stat(path)[0] !== null;

/** Seconds since the device started, which nothing sets; none where there is no /proc (a Mac, in tests). */
const uptimeMs = () => {
  const file = std.open("/proc/uptime", "r");
  if (!file) return undefined;
  const text = file.readAsString();
  file.close();
  return Number(text.split(" ")[0]) * 1000;
};
const startedAt = Date.now() - (uptimeMs() ?? 0);
/** Platform.steadyNow: the clock as this program started, and the uptime since. */
export const steadyNow = () => {
  const up = uptimeMs();
  return up === undefined ? Date.now() : startedAt + up;
};
