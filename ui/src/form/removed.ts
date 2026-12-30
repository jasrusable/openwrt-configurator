// What else goes from the settings as an item is removed: worked out from the
// draft before and after, not written per list.
import { describePath } from "../../../src/intent/diff";
import type { Intent } from "../../../src/intent/schema";
import { settingPages } from "../settingPages";

const listAt = (intent: Intent, path: string) => {
  const value = path.split(".").reduce<unknown>((at, key) => (at as Record<string, unknown> | undefined)?.[key], intent);
  return Array.isArray(value) ? (value as unknown[]) : [];
};

/** What an item is, as opposed to what it holds: an edited item is the same item. */
const identity = (item: unknown) => {
  const named = (item ?? {}) as { id?: unknown; ssid?: unknown; name?: unknown };
  return String(named.id ?? named.ssid ?? named.name ?? JSON.stringify(item));
};

/** Items of every list that `after` no longer has, other than `itself` (its path, like "networks.1"). */
export const removedWith = (before: Intent, after: Intent, itself: string) =>
  settingPages
    .filter((s) => s.item)
    .flatMap(({ path }) => {
      // Counted, so one of two same-named rules going is still seen.
      const left = new Map<string, number>();
      listAt(after, path).forEach((item) => left.set(identity(item), (left.get(identity(item)) ?? 0) + 1));
      return listAt(before, path).flatMap((item, i) => {
        const at = `${path}.${i}`;
        // First: of two with one name, the one that stays is the other's.
        if (at === itself) return [];
        const key = identity(item);
        const count = left.get(key) ?? 0;
        left.set(key, count - 1);
        return count > 0 ? [] : [describePath(at.split("."), before).join(" › ")];
      });
    });
