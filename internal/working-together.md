# Working together

How Jason and an agent work on this repository.

## Who decides

**The agent decides and gets on with it:** how something is built, tests,
refactors within the task, fixing a bug found on the way, local commits on a
branch. An assumption is stated, not asked about, unless being wrong would
waste the work or do harm.

**Jason decides, each time:**

- anything that reaches a real device: `provision`, `build-images`, an upgrade
- pushing, opening or merging a pull request, tagging, releasing
- anything others read: replies on issues, release notes once published
- a change of what the app is for, or that breaks people's settings files

A yes covers the thing asked about, not the next one. "Hold" means finished,
committed locally and waiting.

## How work goes

1. **Find the cause first.** Reproduce it (a container, a captured board, the
   page in a browser) before changing anything, and check a claim about
   OpenWrt on OpenWrt, not from memory.
2. **Simplest thing that is right.** Fewer settings, fewer words on a page,
   less code. Taking something away is a good change.
3. **Finish it:** the list in [AGENTS.md](../AGENTS.md#finishing-a-change).
4. **What is found but not done** goes in `TODO.md`, not only in a message.

## How it is reported

Short, the result first. What was fixed, what was not, and what was **not
tested**, each said plainly: "the rig passed on 25.12.6", never "should
work". A failure is reported with its output. Choices left to Jason come
last, each with a recommendation.

## Reviews

For a deep review, look for three things: bugs, edge cases missed or handled
badly, and what is hard to use or could be simpler (in the app and in the
code). Every finding needs a proof (a failing test, a command and its output)
or is marked as a guess. Checks found worth repeating become tests.

What to try on every part: no internet, a device that answers late or not at
all, a full disk, a power cut or a killed process halfway, a clock that jumps,
two tabs or two computers at once, a phone's width, an older settings file.
