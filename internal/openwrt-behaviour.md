# What OpenWrt really does

Checked on 25.12 (25.12.5 unless said), in a container or on a device, never
taken from documentation. Each is the reason for code that looks odd; the
detail is in the comment named. Add to it what a check teaches, with where
it was checked.

- mwan3track logs "Interface wan (eth1) is offline"/"online" and sends
  `disconnected`/`connected` to the iface hotplug scripts
  (`scripts/mwan3-test.sh`, `internet/compile.ts`'s hook).
- `reload_config` skips configs new since boot unless the baseline is
  refreshed first (`agent/script.ts`, prepare).
- `uci batch` exits 0 on failure; only stderr tells (agent, stage).
- `uci commit`/`revert` exit 1 on a missing config (agent, finalise).
- hostapd counts an SSID (32) and a password (63) in bytes, and one bad SSID
  keeps every other on its radio down (`intent/wifi/schema.ts`, 25.12.6).
- Every 20 MHz of a wide channel must be allowed by the country, or the
  radio does not start (`pinnedWidth`, `intent/radios.ts`, 25.12.6); with
  `wifi-station` sections, `sae` takes only their passwords
  (`intent/wifi/compile.ts`, 25.12.6).
- sysupgrade reads the device's compatibility from uci
  (`system.@system[0].compat_version`, 1.0 if missing), which only first
  boot copies from board.json (`engine/getOpenWrtConfig.ts`; from source).
- uci refuses a hyphen in a section name (`plan/rules.ts`).
- dropbear never signals a command on disconnect; refuses exec requests
  over ~9 KB (`agent/script.ts` header, `agent/records.ts`).
- busybox has no sub-second `sleep`; `setsid` run by QuickJS keeps the pid
  (agent `settle`, `platforms/qjs/process.ts`).
- A stock root has no password: SSH and rpcd accept any
  (`intent/system/compile.ts`, `server/auth.ts`).
- uhttpd passes a CGI only fixed headers and needs a reason phrase
  (`server/cgi.ts`).
- fw4 skips a rule whose ports are comma-separated (`intent/firewall/schema.ts`),
  and a redirect whose `src_ip` is a list, `fw4 check` still passing
  (`intent/firewall/compile.ts`, 25.12.6).
- fw4 writes a rule's name as an nft comment; over 128 bytes nft refuses the
  whole ruleset (`intent/firewall/schema.ts`, 25.12.6).
- fw4's NAT loopback covers the target's own zone unless `reflection_zone`
  lists others; a redirect from one port range to another sends every port to
  the first (`intent/firewall`, 25.12.6).
- dnsmasq does not start with a host name label over 63 characters, and reads
  a reservation's name `ignore`, `infinite` or `3d` as an option
  (`intent/networks/schema.ts`, 25.12.6).
- `apk add --cache-dir` installs offline from files named
  `${name}-${version}.${hash:8}.apk`, leaving normal world entries; what a
  removal took as an orphan has to be there too (agent `fetch_packages`,
  25.12.6 and SNAPSHOT).
- miniupnpd 2.3.9 refuses to forward with a private WAN address; `use_stun`
  finds the outer one (`intent/internet/compile.ts`). A `fw4 reload` empties
  its chains and it never re-adds them; a restart restores them from its
  lease file.
- 25.12's random `dhcp_default_duid` is wiped and not replaced: DHCP
  identifies by MAC, and DHCPv4 sends no RFC 4361 client-id
  (`intent/networks/compile.ts`).
- 25.12's mwan3 status can hold bare `nan` (`status/device/internet.ts`).
- An AP's carried VLAN gets an IPv6 link-local address unless `ipv6 0`
  (`intent/networks/compile.ts`).
- https-dns-proxy, usteer and mwan3 still act when "disabled"; they are
  stopped (`intent/fragment.ts` `serviceWhen`, each feature's compile).
- usteer changed within 25.12: its feeds, one set for every point release, went
  from 2025.10.04 to 2026.12.16 on 2026-12-18, and `apk add` does not upgrade
  one installed. The old has no `aggressiveness` and always disconnects after
  a move request (`intent/patches/usteer-nudge-requests.ts`); the new
  asks a device to change band only once its signal has grown 5 dB since it
  joined (`band_steering_signal_threshold`: its init script passes the option
  on, the daemon ignores it), and gives a device its `aggressiveness` when it
  first hears it, so a reload from 3 to 1 still disconnects those connected
  and a restart does not (`intent/wifi/compile.ts`; 2026.12.16 in a 25.12.6
  container with hostapd faked).
- An access point interface's bridge port gets `multicast_to_unicast` from
  netifd with nothing set, and hairpin mode with it, while hostapd keeps
  `ap_isolate=0`: mac80211 and the bridge both forward a device's broadcasts
  to its SSID (`intent/patches/wifi-duplicate-broadcasts.ts`). A changed bridge
  option makes netifd take the bridge down and up; the SSIDs stay on air and
  devices connected (25.12.7 in QEMU with mac80211_hwsim).
- hostapd's `proxy_arp` needs `ap_isolate`, and turns hairpin mode on so
  devices still reach each other through the bridge; `bridge_isolate` still
  keeps an isolated SSID's apart, and `multicast_to_unicast 0` on the bridge
  does not turn hairpin off under it. The kernel answers only from the VLAN
  device's table, for a device behind a port with `proxyarp_wifi`. hostapd
  puts DHCP's addresses on the bridge (openwrt#25936, fix pending in #25943),
  and never sees a DHCP reply sent straight to the device, so
  `intent/wifi/proxyArp.ts` learns them from the devices' own ARP (25.12.7 in
  QEMU with mac80211_hwsim).
- A Wi-Fi setting changed by a reload is applied in place for a radio's first
  SSID (hostapd's `Reload config for bss`), and netifd then leaves its bridge
  port's flags (`isolated`, `hairpin_mode`, `proxyarp_wifi`) as they were
  until a Wi-Fi restart (openwrt#27095). An SSID moved to another network
  keeps its old VLAN as well as the new one, untagged both, so it hears the
  old one and can send into it. `intent/patches/wifi-ports.ts` puts both right
  on netifd's `netifd.wireless.done` event, which comes after every setup. The
  old VLAN goes by netifd's own means only (`remove_device`, then
  `network.wireless reconf`): deleted from the kernel alone, the port is left
  in the wrong one after a move back. Test a Wi-Fi setting with `reload_config`, as an apply does, not only
  with `wifi down; wifi up` (25.12.7 in QEMU with mac80211_hwsim).
- hostapd keeps the bridge it first saw: once that is made anew under a kept
  SSID, `proxy_arp` logs `ndisc_snoop: Adding ip neigh failed: -31` until a
  Wi-Fi restart. Harmless: nothing answers from those entries (from source).
- usteer's `roam_scan_snr` is where moves start; `roam_trigger_snr` only
  filters where to (`intent/wifi/roaming.ts`; from source).
- netifd learns protocol handlers only at start (agent, finalise).
- dnsmasq's init script writes `extraconftext` to a file procd does not
  watch: a change to it alone never restarts dnsmasq (25.12.6;
  `intent/dns/compile.ts`).
- dnsmasq's `strictorder` asks two local upstreams in their order and fails
  over to the second while the first is down: the DoH fallback
  (`intent/dns/compile.ts`).
- fw4 makes a redirect IPv4-only unless `family any`; without `dest_ip` it
  DNATs to the router: a client asking 8.8.8.8 got the router's answer
  (`intent/dns/compile.ts`, keeping devices on the router's DNS).
- netifd resolves a WireGuard endpoint name once, at ifup; wireguard-tools'
  `wireguard_watchdog`, run from cron, re-resolves silent peers (`intent/vpn/compile.ts`).
- `apk add --repositories-file /dev/null` installs staged files offline
  (agent, watchdog restore).
- LuCI's unsaved changes are per rpcd session, untouched by `uci revert`
  (agent, `revert_pending`).
- hostapd's ubus `get_clients` `rate` is in tens of bit/s (a double
  conversion), with no EHT flag or connected time; rpcd's `iwinfo assoclist`
  has them right (`status/device/wifi.ts`). rpcd's `iwinfo survey` has no
  in-use flag: the radio's own frequency says which (same, and the survey
  action); mt76 wraps its busy counter and counts on (`status/history.ts`
  `airtimeOf`). On mt7981 the change between two readings does not hold
  either: the firmware answers for either band (mt76#1135), in one boot never,
  in the next for half the readings (25.12.7, NWA50AX Pro: test over reboots).
  `ethtool -S`'s `channel_idle_cnt` is each radio's own: 9 us slots not in
  use, own sending counted as use, 32 bits, read as asked; checked against
  known traffic. `primary_cca_busy_time` reads far too low. hostapd wants the
  survey's totals plausible, so its BSS Load freezes; emptying
  `set_vendor_elements` leaves the old beacon on air until `update_beacon` (`patches/mt76-survey-counters.ts`).
- 25.12.6: base-files' `14_network-generate-duid` runs on each flash's first
  boot and writes a random DUID where none is set, which netifd then sends as
  the DHCP client-id: a new lease, a new address (`sendclientid`,
  `intent/fragment.ts`). odhcpd's RFC 9096 memory (`piodir`) is in `/tmp` as
  stock, so a reboot forgot the old prefix and clients kept dead addresses
  (`intent/networks/compile.ts`).
- busybox's `ping -i` takes whole seconds and prints no mdev
  (`status/device/internet.ts`); uclient-fetch `--post-file` holds the
  whole body and stalls on 4 MB and more (`status/actions.ts`, speed test).
- A rename without a sync before it can lose the data on UBIFS: a settings file is synced before it is renamed into
  place (`platforms/qjs/files.ts`; from UBIFS's documentation, not from a
  power cut).
- apk 3's `--simulate` does not go online; `apk info` on a snapshot fetches
  the indexes first unless `--no-network`, 40 s and more with no internet.
  A snapshot's `apk update` outlives SIGTERM holding its lock: `kill -9`,
  then `wait` (`deviceProbes.ts`).
- A quiet cabled device's neighbour entry goes STALE within a minute, and
  stays so after it is unplugged (`status/moves.ts`).
- procd ignores `start` for a service that runs the same command: a package
  whose program changed must `restart` it (`packaging/openwrt/`); the
  app's own services have procd watch the script (`procd_set_param file`), so
  `start` restarts one that changed (`intent/service.ts`).
- usteer sends its whole state to 255.255.255.255 every second, changed or
  not and with nobody to hear it, so the bridge puts it on every SSID. With
  `ipv6` it goes to a group of its own, ff02::4150, instead; one on IPv4 and one
  on IPv6 do not hear each other (`intent/patches/usteer-off-ssids.ts`).
- nft on a bridge: a table and chain load without `kmod-nft-bridge`, a rule
  naming a port does not ("No such file or directory"). `/etc/init.d/firewall
  stop` deletes every table, whoever's; `restart` and `reload` only fw4's (same).
- The kernel lists what a bridge knows port by port, in the order they were
  made, the cable's before the Wi-Fi's, and a MAC once per VLAN: one looked up
  without its VLAN can be an old entry's (`intent/wifi/proxyArp.ts`).
