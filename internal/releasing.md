# Releasing

A release is a pushed tag: `.github/workflows/release.yml` tests it, then
publishes the binaries, the OpenWrt feed and the Homebrew formula, with the
version's part of [CHANGELOG.md](../CHANGELOG.md) as the GitHub release's
text. People's routers update from it, so **only when Jason asks**.

## The changelog

One file, `CHANGELOG.md`, newest first, after [Keep a
Changelog](https://keepachangelog.com). It is written as the work is done, in
the commit that does it, under **Unreleased**, so a release only dates it.

- **For the people who run the app,** in their words: what they saw go wrong
  or can do now. "A reserved address starting with 1 can be typed", not
  "HostInput no longer clamps". No file names, no refactors, no tests.
- **One line each,** the most noticed first. Several small fixes to one thing
  are one line. Link the issue: `(#6)`.
- **Headings,** only those needed, in this order:
  - **Before you update**: anything to do by hand, or a settings file that must be edited
  - **Added**: something new to use
  - **Changed**: something that works differently, or better
  - **Fixed**: something that was wrong
  - **On your devices**: what the next apply will change there by itself, as
    the review will list it ("App update") and people will wonder
- **A release worth a sentence** gets one under its heading, before the lists.
- A dangerous bug is said plainly: what could happen, and to whom.

`changelog.test.ts` checks the file's shape and that every version there has
its headings in order.

## A release, step by step

1. **On `main`, clean, CI green.** Everything for it merged.
2. **What does it do to devices?** `npm run equivalence -- <last tag>`: each
   difference is meant, and is under "On your devices".
3. **The rig,** both ends: `scripts/rig-test.sh`, and with
   `ONC_RIG_VERSION=SNAPSHOT` (CI runs them again, slower to tell you).
4. **Read "Unreleased" as a stranger would.** Anything missing?
   `git log --oneline <last tag>..` says.
5. **Date it:** `npm run release -- X.Y.Z` sets the version everywhere it is
   written and moves "Unreleased" under it. It touches files only. Then
   `npm run release -- notes X.Y.Z` prints what GitHub will show.
6. **Commit** as `X.Y.Z`, push `main`, wait for CI.
7. **Tag:** `git tag -a vX.Y.Z -m X.Y.Z && git push origin vX.Y.Z`.
8. **Watch it:** `gh run watch`. Then check what people get:
   `gh release view vX.Y.Z`, `brew upgrade openwrt-configurator`, and Update
   in the app on a router.
9. **Tell those who reported something** that it is out, on their issue, once
   Jason has seen the words.

**Which number:** 0.x while the settings format may change. The last number
for fixes and additions; the middle one when people must do something
("Before you update"), or for a large step.

**When it goes wrong.** The tests failed: nothing was published, so fix it,
delete the tag (`git push --delete origin vX.Y.Z`, `git tag -d vX.Y.Z`) and
tag again. A later job failed (feed, Homebrew, macOS): `gh run rerun --failed`,
once the whole run has ended. GitHub cancels the macOS job when it finds no
Mac for it in 15 minutes: the same command queues it again.
Something bad is out: never replace a published version, as routers and
Homebrew hold its checksums; release the next one, and say what was wrong.

Where this should go (channels, an upgrade test from the last release, notes
shown in the app): [the release plan](design/release-plan.md).
