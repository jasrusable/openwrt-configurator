# Where to change things

By what you want to change. What each part is: [architecture.md](architecture.md).

- **A setting:** its feature's `schema.ts`, then `fields.ts` (label), any
  `rules.ts` entry, `compile.ts`, and the page in `ui/src/pages/`;
  `ui/src/settingPages.ts` maps a path to its page. Then `npm run docs` (words for
  a file's reader, where the label's do not fit: `scripts/docs.ts`'s notes).
- **A feature:** a folder under `src/intent/` with an `index.ts`
  `FeatureModule`, added to `modules.ts`.
- **A fix over stock OpenWrt:** a file in `src/intent/patches/`, listed in
  its `index.ts`; the type is `Patch` in `patch.ts`. Declarative and pure in
  the intent:
  - **Provenance:** `title` (one line), `why`, `kind` (`fix`: waits on
    upstream; `tuning`: ours), `required` (its absence silently breaks
    something: it cannot be turned off), `references` (issue, PR, commit,
    forum, docs, or the user's `report`, each with a URL and what it shows),
    `added`, `verified` (where and how it was checked), `dropWhen` in words a
    user reads ("until …" in a chip's tooltip).
  - **Target:** `models`, `targets` (OpenWrt target/subtarget,
    `device.target`, e.g. `mediatek/filogic`), `roles`, `releases`
    (`from`/`before`: give `before` the fixed release once known). `applies`
    when only some intents need it. `fixedBy` where a package updated within a
    release fixed it: a fact the device's own answer gives.
  - **Effects:** files, config sections, packages, keeps and services as a
    feature emits; `amend` (options over sections other features made, as
    target-conditioned overrides after the merge: nothing duplicated), scoped
    to the items it concerns with `amendOf(path, { where: ({ item }) => … })`
    (the intent item the section came from, typed: `ft-key-race` amends only
    SSIDs with fast roaming *and* WPA3), so a patch applies only where both
    the device and the config need it; `restarts` (after a firewall reload,
    via an fw4 script include; after a package swap, via the engine's
    `restartOnPackages` records); `note` (one line on the setting's ⓘ);
    `affects` (settings an effect with no option to trace touches: files,
    restarts; for listing only). `effectsOf` says what it does, in words,
    from those, so it cannot drift.
  - **Where it shows** is derived, never written: features record each
    section's `origin` (the item it was made for and the setting behind each
    option; metadata the engine never reads, `withoutOrigins` drops), and a
    patch marks a setting only where its amend gives an option from that
    setting a value other than the setting compiled to
    (`patches/marks.ts`). That setting's row gets a "Fix" chip (what, why,
    until when, a link, and "Turn this fix off" for optional ones); its
    control is greyed out only when the override holds on every device the
    setting reaches, per facts (`overridesAt`). The stored value is never
    touched, so it applies again once the patch drops.
  - **Turned off** by the user in System › Patches (`system.patches.off`;
    unknown and required ids refused): compile skips them. System › Patches
    lists only a patch that overrides a setting (one turned off stays, so it
    can be turned back on); the others apply with no row. It shows each one's
    state per device from stored facts
    (`patchStatus`, `GET /api/patches`: active, off, not needed, not for this
    device and why, fixed in its release, not read); Hardware lists a
    device's fixes; Overview says when one can be dropped (fixed on every
    device it targets, active on none). The apply diff labels the lines a
    patch produces, found by compiling with it off (`fixSources`).
  - **Checked** by `patches.test.ts` (provenance, a known model or a
    reference, `releases.before` after `oldestSupportedRelease` or "drop
    me", every amend matching compiled sections in generated intents, every
    amended option traced or `affects` declared, the derived marks, the
    greying and the drop), `patchReleases.test.ts` (present exactly in its
    range) and `fixes.test.ts` (states, droppable, diff attribution, the
    API). The generative check turns random optional patches off. `compile`
    lists each device's patches, their references and when they go.
- **A device question:** a `Probe<T>` in `src/deviceProbes.ts` (or a status
  probe group in `src/status/device/`), its parser tested on recorded output.
- **An API route:** the area's module in `src/server/api/`, as data for the
  router; failures as `Problem`s.
- **An agent verb:** `src/agent/script.ts` (plain POSIX sh, busybox-safe),
  its call in `src/agent/index.ts`, a test in `agent.test.ts`, the fake device
  in `src/tests/helpers/fakeDevice.ts`.
- **A placeholder:** `plan/types.ts`, `plan/positions.ts`, the engine's
  fitting, and `lowLevel/placeholders.ts`.
