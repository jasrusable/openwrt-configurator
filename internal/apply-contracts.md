# What an apply promises

The contracts to know before changing the apply path (`src/apply/`,
`src/agent/`) or the router's server. How the parts fit:
[architecture.md](architecture.md#apply--srcapply).

- **The wipe.** Every run leaves each device's UCI config exactly as
  declared, except what keeps (`configs_to_not_reset`) hold (every device keeps LuCI's,
  LEDs, and the board's `ubootenv` and `fstab` where present). Configure reads
  every config after prepare (packages change configs), stages the wipe and
  the declaration in one `uci batch`, reads back and verifies; any difference
  is rolled back with nothing committed (`verifyConfigs`).
- **Order on the device.** Revert every pending change (whoever made it) →
  seed owned configs → packages → `reload_config` (the change baseline,
  before any staging) → stage → files (before commit) → commit by name →
  `reload_config` → services over the first reconnect → hooks over their own
  session. Why each is where it is: the agent's comments.
- **Commit-confirm.** The commit's marker is written after `reload_config`,
  nothing printed between, so a verb cut off there is rolled back. The
  watchdog restores unless confirmed in
  `--confirm-timeout` (90 s, minimum 60) per device; confirming waits for
  procd to settle and reconnects again; all devices are confirmed before any
  is disarmed. Packages are fetched before arming, so the window pays for the
  install alone; once the watchdog has fired (`$R/restoring`) no step does
  anything more, and it waits for an apk at work. `ONC_TEST_MIN_CONFIRM_WINDOW` is for tests only.

| | Rewound by a rollback? |
|---|---|
| `/etc/config` | Yes, snapshotted and restored whole |
| Managed files that existed / this run created | Restored / deleted |
| The Wi-Fi's live state | Yes: restarted (`wifi up`) where its config had changed, as a reload keeps a bridge port's flags and old VLAN (openwrt#27095), and the fix for that may be what is rolled back; else reloaded |
| Packages installed / removed by this run | Removed / reinstalled offline from staged files (a removal that cannot be staged is refused) |
| Services enabled at boot, running or not | Yes, `/etc/rc.d` and the running set restored |
| A restart inside the window | Config, managed files and boot links, from a boot-time copy and `onc-rollback` (START=11); not packages (staged in `/tmp`) |
| Root's password | No: it is the password the app logs back in with. Its file is left saying so, or an apply of the old one would have nothing to set |

- **A full flash.** `uci commit` writes part of a file and exits 0 there, so
  planning refuses a device without room for three copies of its config, and
  finalise reads each config back against what was staged. A restore needs no
  room: the copy on flash is moved into place, not copied.
- **Power cuts.** The copy on flash gets its name only once whole and synced,
  and stays until its place is taken. What was applied is synced before the
  watchdog drops the copy, and again once it is gone. Boot links are put
  back one by one, never as a directory (a moment without them is a boot
  with no services). A boot that put links back restarts once, as it had
  already listed them.
- **Devices never changed.** When a run is undone they are stood down first,
  over the sessions they have: waiting out a lost device would outlast their
  watchdogs, and restart them.
- **A router changing its own address.** Its session is a shell and needs no
  key; it is followed only to addresses that are its own by then
  (`isOwnAddress`), and the confirm asks the one it was last reached at.
- **Clocks.** Deadlines are counted in uptime on the device and with
  `platform.steadyNow` here: a router without a battery has its clock set
  while the apply runs.
- **One at a time.** Planning refuses a device with a live watchdog, and
  arming looks again after its own has started, so of two at once at least
  one gives up.
- **Host keys.** Trust on first use, a changed key refused; Node, OpenSSH
  and `dbclient` share `~/.config/openwrt-configurator/known_hosts`
  (`src/knownHosts.ts`), `dbclient` always through a throwaway `$HOME`
  holding exactly the file or pin meant (never `/root/.ssh`), a host on
  record held to its keys. No known_hosts and no pin is refused.
- **Quoting.** Every config value reaching a shell or `uci batch` goes
  through `shellQuote` (`src/shell.ts`); names cannot be quoted, so they are
  validated.
- **Router UI behind uhttpd.** Only fixed headers reach a CGI, so CSRF comes
  from Origin vs Host and the version from `?version=` (`cgi.ts`); unknown
  Hosts are refused (`hosts.ts`); a status needs its reason phrase; logins go
  through rpcd (`auth.ts`), are refused while root has no password, and are
  slowed per client only (a shared limit let one client lock the owner out;
  rpcd's own login is reachable unthrottled through `/ubus` anyway), a client
  being an IPv4 address or, over IPv6, its MAC, as a LAN shares one /64; the session cookie is `Secure` over
  HTTPS.

- **`print-uci-commands` builds against the live SSH session**, the same as `provision`. It used to call `getDeviceScript({ state })` with no session, so package diffing never ran: every package the config named was printed as an install and every removal as a removal, regardless of what was on the device. That reported a 21-package `apk del` cascade for packages that were not installed at all. Keep the session open until the script is built, or the dry run stops matching what a provision would do. Resolved `$secret` values are redacted in the printed script; `--show-secrets` turns that off — don't pass it unless the user asks.
- **`uci batch` exits 0 even when an operation fails**, reporting the error only on stderr. The agent's stage therefore captures its stderr and fails the step if it is non-empty. Don't switch that back to checking the exit code. The wipe's deletes go through the same batch: each names a section read from the device after the prepare step, so a failed one is a real error.
