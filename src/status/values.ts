// Reading what devices say: JSON from ubus and iwinfo, typed loosely there,
// taken apart without trusting its shape (a field missing or of another type
// reads as nothing), and radio frequencies in the words the pages use.

export const obj = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
export const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
export const str = (value: unknown) => (typeof value === "string" ? value : undefined);
export const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/**
 * A MAC its device made up (the locally administered bit set): iOS, Android
 * and Windows make one per network, so it says nothing of who is new, or made it.
 */
export const isPrivateMac = (mac: string) => (parseInt(mac.slice(0, 2), 16) & 2) === 2;

/** An airtime counter (ms) this large wrapped, far past any uptime (mt7915/mt7981 underflow theirs after days: mt76#1135; seen on an NWA50AX Pro). */
export const wrapped = 1e15;

/** A WireGuard peer counts as connected within this long of its last handshake (one every 2 minutes while in use). */
export const peerConnectedSeconds = 180;

/** The band a frequency (MHz) is in. */
export const bandOf = (mhz?: number) =>
  mhz === undefined ? undefined : mhz < 3000 ? "2.4 GHz" : mhz < 5925 ? "5 GHz" : "6 GHz";

/** The channel number at a frequency (MHz): 6 GHz channels reuse low numbers. */
export const channelOf = (mhz: number) =>
  mhz === 2484 ? 14 : mhz < 2500 ? (mhz - 2407) / 5 : mhz >= 5955 ? (mhz - 5950) / 5 : (mhz - 5000) / 5;
