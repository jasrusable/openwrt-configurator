// Bundled and run under qjs by fullDisk.test.ts: a save where there is no room for it.
import "../../platforms/qjsGlobals";
import { qjsPlatform } from "../../platforms/qjs";

const [path, size] = scriptArgs.slice(-2);
try {
  qjsPlatform.writeFileAtomic(path, "n".repeat(Number(size)), 0o600);
  console.log("saved");
} catch (e) {
  console.log(`refused: ${(e as Error).message}`);
}
qjsPlatform.exit(0);
