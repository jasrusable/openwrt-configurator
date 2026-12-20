// The change plan docs show: the README's network, as applied to captured
// boards, then one setting edited and one thing changed by hand on a device.
import { deviceDiff } from "../../applyDiff";
import { originsOf, stampOf } from "../../applyChanges";
import { buildApplyPlan } from "../../applyPlan";
import { provisionableDevices } from "../../apply/provisionConfig";
import { deviceSchemaSchema } from "../../deviceSchema";
import { DeviceNow, stateHash, uciLines } from "../../deviceState";
import { getOpenWrtState } from "../../engine/getOpenWrtState";
import { declaredConfigs } from "../../engine/uci";
import { compileIntent } from "../../intent/compile";
import { diffIntent } from "../../intent/diff";
import { Intent } from "../../intent/schema";
import { nodePlatform } from "../../platforms/node";
import { ok } from "../../result";
import { readRepoJson } from "./fixtures";

const { sha256 } = nodePlatform;
const written = (content: string) => sha256(content.endsWith("\n") ? content : `${content}\n`);

export const examplePlan = ({ before, after, boards, drift }: {
  before: Intent;
  after: Intent;
  /** Each device's board, by name (deviceSchemas/). */
  boards: Record<string, string>;
  drift: (hostname: string, now: DeviceNow) => DeviceNow;
}) =>
  buildApplyPlan({
    reads: Object.entries(boards).map(([hostname, board]) => {
      const schema = deviceSchemaSchema.parse(readRepoJson("deviceSchemas", `${board}.json`));
      const compiled = (intent: Intent) => {
        const plan = compileIntent(intent);
        const deviceConfig = provisionableDevices(plan).ready.find((d) => d.hostname === hostname)!;
        return { state: getOpenWrtState({ plan, deviceConfig, deviceSchema: schema }), origins: originsOf(plan, deviceConfig, schema) };
      };
      const last = compiled(before).state;
      const { state, origins } = compiled(after);
      const now = drift(hostname, {
        config: declaredConfigs(last.config),
        installed: last.packages.add,
        managed: last.files.map((f) => f.path),
        hashes: Object.fromEntries(last.files.map((f) => [f.path, written(f.content)])),
      });
      const read = deviceDiff({ hostname, state, now, sha256, last: { state: last }, stamp: stampOf(uciLines(declaredConfigs(last.config)), last, sha256), origins, intent: after });
      return ok({ ...read, hash: stateHash(now, sha256) });
    }),
    edits: diffIntent(before, after),
    readAt: 1,
  });
