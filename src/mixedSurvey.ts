// mt76#1135: boards whose firmware answers the channel survey for either
// band, and the counter that is each radio's own there. For the patch that
// advertises the load (intent/patches/mt76-survey-counters.ts) and the status
// probes. Seen on this model; other mt7915/mt7981 boards likely share it (the
// driver's), added as they are confirmed.
export const mixedSurveyModels = ["zyxel,nwa50ax-pro"];

/** A slot of `ethtool -S`'s channel_idle_cnt, us: as measured, MediaTek does not say. */
export const idleSlotUs = 9;
