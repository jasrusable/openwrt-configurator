// Device facts (what each device is, as last read), put in words for the
// pages and hints that show them. Facts only ever inform: nothing the user
// sets depends on them (internal/architecture.md, "Facts, status, store").
import type { DeviceSchema } from "../../src/deviceSchema";
import type { Intent } from "../../src/intent/schema";
import type { FactsByDevice } from "./data/api";
import { bandLabels } from "../../src/intent/labels";
import type { Band } from "../../src/intent/radios";

/** "FriendlyElec NanoPi R6S", or its board id when the board gives no name. */
export const modelOf = (schema: DeviceSchema) => schema.model ?? schema.name;

const bandNames: Record<string, string> = { ...bandLabels, "60g": "60 GHz" };

/** Its radios' bands, as people say them: "2.4 GHz, 5 GHz". */
export const bandsOf = (schema: DeviceSchema) =>
  [...new Set((schema.radios ?? []).map((r) => r.band))].map((b) => bandNames[b] ?? b);

/** Whether it can join the mesh in `band`: not known (no facts), no radio there, one that cannot mesh, or yes. */
export const meshAbility = (schema: DeviceSchema | undefined, band: Band) => {
  if (!schema) return "unknown" as const;
  const radios = (schema.radios ?? []).filter((r) => r.band === band);
  return !radios.length ? ("no-radio" as const) : radios.some((r) => r.mesh !== false) ? ("can" as const) : ("cannot" as const);
};

/** Its ports by role: the internet's (WAN), the networks' (LAN), and USB adapters (a line's only). */
export const portsOf = (schema: DeviceSchema) => ({
  wan: (schema.ports ?? []).filter((p) => p.default_role === "wan").map((p) => p.name),
  lan: (schema.ports ?? []).filter((p) => p.default_role !== "wan" && !p.usb).map((p) => p.name),
  usb: (schema.ports ?? []).filter((p) => p.usb).map((p) => p.name),
});

/** "just now", "5 min ago", "3 h ago", "2 days ago". */
export const ago = (ms: number, now = Date.now()) => {
  const minutes = Math.round((now - ms) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
};

/** The router and what it is, if it has been read. */
export const routerFacts = (intent: Intent | undefined, facts: FactsByDevice | undefined) => {
  const router = intent?.hardware.find((d) => d.role === "router");
  const known = router && facts?.[router.name];
  return router && known ? { name: router.name, schema: known.schema } : undefined;
};

/** "3 days", "5 h", "12 min": how long something has been up. */
export const duration = (seconds: number) => {
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.floor(hours / 24)} days`;
};
