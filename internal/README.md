# Internal docs

For whoever works on this app, people and agents alike. How to *use* it is in
[docs/](../docs/README.md). The rules and a map come first, in
[AGENTS.md](../AGENTS.md).

- [Working together](working-together.md): who decides what, and how work is reported
- [Architecture](architecture.md): what each part does and the rules it keeps
- [What an apply promises](apply-contracts.md): read before touching the apply path
- [Where to change things](changing-things.md): a setting, a fix over OpenWrt, a route
- [Testing](testing.md): what guards what, the rig, looking at pages
- [What OpenWrt really does](openwrt-behaviour.md): checked, not assumed
- [Releasing](releasing.md): the changelog, and a release step by step
- `design/`: plans as they were made, not kept up to date: [releases and
  deployment](design/release-plan.md), [the status pages](design/status-redesign.md)

Open work is in [TODO.md](../TODO.md).

**Keeping these right.** Say where things are and why they are so; leave what
the code says to the code. Change a page in the commit that makes it wrong.
This repository is public: no real network names, addresses or secrets.
