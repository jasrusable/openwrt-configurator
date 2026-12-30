# Changelog

What is new and fixed in each version, for the people who run it. To update:
Update in the app's sidebar on a router, `brew upgrade openwrt-configurator`
on macOS, or a download from the
[releases page](https://github.com/jasrusable/openwrt-configurator/releases).
Updating changes nothing on your devices until you apply.

## Unreleased

## 0.1.11 - 2026-12-30

### Added

- A Wi-Fi network can have its access points answer ARP ("who has this address?") for its devices, so sleeping ones are woken less: Answer ARP for its devices, on the network's page. Off unless you turn it on: it is for hundreds of devices or a busy guest network, and a home gains little

### Changed

- Your public address is asked of an outside service (api.ipify.org) only while you have the app open, not every 5 minutes day and night. The [FAQ](docs/faq.md#what-does-it-contact-on-the-internet) lists what the app contacts
- The Status pages keep less: graph history that no page showed is no longer stored on the router or in your browser, and devices are read every 10 seconds only while something needs it, not all the time Settings is open

### Fixed

- **A Wi-Fi network moved to another network, such as from Main to Guest, was in both until the access point restarted.** Its devices could still hear the old network, and one that set out to could send into it. An OpenWrt bug; the old network is now left with the apply, and devices stay connected. If you moved one without a restart since, applying this version puts it right
- **Isolate clients, turned on for a Wi-Fi network already in use, did not keep all its devices apart until the access point restarted.** Those on one band could still reach those on the other, and other isolated networks on the same VLAN. An OpenWrt bug; it now takes effect with the apply. If you turned it on without a restart since, applying this version puts it right
- **Zyxel NWA50AX Pro: 0.1.10 could tell devices the wrong band's load after the access point restarted**, so some might pick the slower band. The number now comes from a counter each band has of its own, and so does how busy its channels are on the Status pages. A survey of its channels no longer says how busy each was, as that cannot be known there
- A network added to the router, or given IPv6, was not watched for its IPv6 going quiet until the router restarted. It now is from the apply on
- **Access points sent each other what they hear through every Wi-Fi network too, every second, even with only one access point.** Nothing on the Wi-Fi reads it, it takes airtime, and sleeping phones wake for it. It now goes by cable and mesh only
- Access points no longer ask devices every 30 seconds how well they hear them: nothing used the answers
- Changed Wi-Fi settings that were rolled back could leave devices kept apart until the access point restarted. A rollback of them now restarts its Wi-Fi
- Status said smart queueing was on for a line even where it never started. It now says so wherever it runs, whatever you have saved since, and tells you where it is set but does not
- Removing one of two things with the same name said the other would go too. It never did
- Updating the firmware of the router the app runs on left a copy of the app's package in its storage. The next firmware upgrade clears it
- An apply with `--no-confirm` that failed partway could leave a mesh access point's rescue Wi-Fi off until it restarted

### On your devices

- Each device with Wi-Fi gets one more small package, `ucode-mod-socket`, and a small script that runs after each Wi-Fi change, `onc-wifi-ports`. With the new setting on, also a small service, `onc-proxy-arp`, and its Wi-Fi restarts once when you apply it
- Each device with Wi-Fi also gets `kmod-nft-bridge` and one small rule, loaded by `onc-usteer-off-ssids`. With several access points, apply to all of them together: one not updated yet and one that is cannot hear each other, so devices are told less about where to move until both are
- The router loses a small script, `leases-to-ram`, that no released version needed

## 0.1.10 - 2026-12-26

### Fixed

- **Steering on Nudge did nothing on OpenWrt 25.12.** A device whose signal fades is now asked to move to a better access point, and never disconnected, where the access point's steering service (usteer) is new enough: any set up, or its firmware upgraded, since 18 December 2026. An older one still only shares neighbour lists until its firmware is upgraded
- Changing Steering from Push to something gentler left devices already connected on Push, so a fading one was still disconnected
- Steering's explanation said devices are asked to move below −75 dBm. It is below −70, to an access point or band that hears them at −75 or better
- Zyxel NWA50AX Pro: its Wi-Fi tells devices how busy each band really is again. A driver bug made that number stick at a wrong value, so the app had turned it off
- What one Wi-Fi device broadcasts, such as a search for printers or speakers, reached the other devices on its Wi-Fi twice, an OpenWrt bug. It is now sent once, which leaves more airtime and lets sleeping devices rest

### On your devices

- A Zyxel NWA50AX Pro access point gets a small service, `onc-bss-load`. When 5 GHz really is busy, some devices may choose 2.4 GHz
- Each device with Wi-Fi gets `multicast_to_unicast '0'` on its network bridge. Applying it restarts the bridge, so its network may pause for a few seconds
- An apply that changes Roaming's settings restarts the steering service on each access point
- With Prefer 5 GHz on, an access point with the newer usteer asks only devices whose signal on 2.4 GHz has grown 5 dB since they joined; one that joins there and stays in place is left. usteer takes no setting for this yet
- With Steering on Push, an access point with the newer usteer also disconnects a device that ignores Prefer 5 GHz's request. The older one only asked

## 0.1.9 - 2026-12-22

Fixes from a second review of the whole app, each one checked by a second reader or in OpenWrt itself.

### Before you update

- A few settings that were accepted but did not work are now refused, and the app points at them: the router's own VPN address as its DNS server, a VPN provider's DNS server that has the router's own address, a static internet line inside remote access's range, and a router password over 100 bytes when it is the app's only way in (OpenWrt's SSH takes no longer one)
- If an earlier apply removed a device's power over Ethernet switch or its built-in DSL modem's settings (see below), set them again, in LuCI or by `uci`: they do not come back by themselves, but are kept from now on

### Changed

- Encrypted DNS: the automatic fallback is now Google when Cloudflare is the provider, and Cloudflare when Google is. It was Quad9, which fails some lookups. To keep Quad9, choose it as the fallback
- Names looked up recently keep working when the DNS provider stops answering for a while: the router gives an answer that expired up to an hour ago, and asks for a new one behind it
- The app on a router can change that router's own network range, which was refused or always rolled back. An access point that does not take an address in the new range in time still undoes the change on every device
- A network can use a DNS server on another network (a Pi-hole) with just a firewall rule for port 53, without access to all of it
- Removing an internet line or a VPN provider says which networks will use the normal connection instead
- A Wi-Fi network that is switched off may be on a band that is off too

### Fixed

- **On a router with two internet ports (Banana Pi R3 and R4, hEX S and others), the one not in use was joined to the home network with no firewall**: a provider's cable in it put the home network on the provider's side
- **Blocking a device from the internet by its IPv4 address left its IPv6 open.** A device with a reserved address is now blocked on both, by its MAC address; for others, or a device that changes its MAC address, block its network
- **On a router with a full flash, saving could cut the settings file short and say it was saved**
- **An apply removed the settings that switch some devices' own hardware**: power over Ethernet passed on to another device (EdgeRouter X, hEX S), and a built-in DSL modem's line settings
- Moving a firewall rule up or down was not in the review, which said there was nothing to apply
- Firmware upgrades asked for the wrong variant's image on three devices (GL.iNet AR300M and AR750S, EnGenius ESR1750)
- Two tabs saving at the same moment lost one of the saves, and one thing renamed in both was there twice
- An access point lost during an apply could restart devices the apply had not touched yet
- After a rolled-back password change, going back to the old password did nothing
- A power cut within a minute or so of a finished apply could undo it, or lose files it had written, such as the authorized SSH keys
- A device renamed to the name of one removed earlier could no longer be reached by the app
- Some valid OpenVPN files were refused, and WireGuard files with their addresses or DNS servers on several lines lost all but the last
- A linked site's devices got no answer from this router's DNS
- Removing a network left the router asking a DNS server that was on it
- 5 GHz did not start in countries that allow only narrow channels there, such as Guam and El Salvador
- With several internet lines, Activity could say a line had dropped, or come back, when nothing had happened
- A client's graph could show a huge spike after one missed read, and Status could stop updating when the clock was set back
- When the app lost the router for a moment, the page was replaced by an error until it was reloaded
- An upgrade that stopped halfway was shown as finished, and one that had flashed a device as having changed nothing
- A service that could not be restarted from a device's page said nothing, and one restarted from Overview could not be restarted again
- "Up to date" was shown for devices whose newest release was not known
- Logging out while the router could not be reached looked like it had worked
- A settings file that is a link was replaced by a copy
- An apply could start while the app was updating itself
- `compile` printed secrets kept in lists in hand-written files

### On your devices

- With encrypted DNS and an automatic fallback, the next apply changes the fallback from Quad9 to Google or Cloudflare. That provider then sees the lookups yours does not answer
- The router's DNS starts giving answers that expired up to an hour ago while it asks again (dnsmasq's `use-stale-cache`). It restarts once for this
- A rule blocking a reserved address gets a second one for the device's IPv6
- A second internet port that no line uses leaves the home network
- With linked sites, the router's DNS answers their devices too (dnsmasq's `localservice` off; the firewall still decides who may ask)
- In countries that allow only narrow 5 GHz channels, 5 GHz gets narrower

## 0.1.8 - 2026-12-22

Many fixes, from a first tester's report and a review of the whole app.

### Before you update

- Some settings that were accepted but never worked, or broke something, are now refused, and the app points at them: a port range forwarded to a different range, UPnP or "Keep on the router's DNS" where they cannot work, the router as its own DNS server, WireGuard on a port the router uses, one key for two VPN clients, and names too long for DHCP or the firewall

### Added

- Hardware: extra packages for a device, such as a driver for something plugged into it (#6)
- An internet line can use a USB network adapter (#6)
- Port forwards work over IPv6, also when your provider changes your prefix (#6)
- Remote access: each new client gets a preshared key (#6)
- Firmware upgrades wait up to 90 minutes for OpenWrt's build server, through a full queue, a lost connection or this computer sleeping, and can be told to stop waiting
- Devices with no internet can be reviewed, and changed when nothing has to be installed (#6)

### Changed

- Changing a network's address moves its reserved addresses, firewall rules and local names with it
- An apply that fails says why on the page, not only in its log
- Packages are downloaded before an apply's safety window starts, so a slow connection no longer uses it up
- First setup asks for your country instead of guessing it from the browser's language
- Lists and tables fit a phone's screen
- `secrets set` works without a keychain (#6)
- The router writes its history to flash every 6 hours instead of every hour, to wear it less. A power cut can lose up to 6 hours of graphs; a restart loses nothing
- Bookmarks to the settings pages' old addresses open the Overview

### Fixed

- **Removing one device and renaming another in the same save could send the next apply to the wrong device**, as the renamed one took over the removed one's address and key
- **On a device with a full flash, an apply could leave half a settings file and call it done, and its rollback put nothing back**: it is refused before anything changes, and a rollback needs no free space
- **A firewall rule blocking the internet did nothing on a network that goes out through a VPN provider**, and with such a network's internet access off, what a rule let out went around the VPN
- An apply could be rolled back for no reason when the router's clock was set right during it
- An apply that ran out of time while installing packages could leave a device half changed, or restart it in the middle
- After a power cut during an apply, a router got its settings back but could be without DHCP, DNS and its firewall until the next restart
- Two applies at once on one device could undo each other
- Port forwards with "Only from" never worked, and forwards to a device on another network did not work from inside by the public address
- Adding a network, internet line or VPN provider in two tabs lost one of them; one added after a removal could take over Wi-Fi left from the removed one
- 5 GHz did not start with some channels set for a device (165 in the US, 132 and 140 in Europe), or with 160 MHz and Avoid radar channels together: it is now only as wide as is allowed
- With more passwords on a Wi-Fi network, its main password did not work on 6 GHz
- A Wi-Fi name over 32 bytes, or a password over 63, took every network on that radio down: both are now refused
- Countries OpenWrt has no Wi-Fi rules for, where 5 GHz does not start, are marked, as is 6 GHz where it isn't allowed
- Steering set to Nudge disconnected devices from a router with Wi-Fi
- Upgrades were refused on some devices (EdgeRouter X, Banana Pi R3 and others), as an apply had removed a setting they need
- The comments of your SSH keys, often a name, were sent to OpenWrt's build server
- A reserved address starting with 1 could not be typed
- An internet line that is up but lets nothing through was shown as "All good"
- Restarts, power cuts included, were often not listed in Activity; devices that were only slow to answer once were called unreachable, and their Wi-Fi clients shown as wired or gone
- On a router, wrong passwords from one device could lock everyone out of the app over IPv6
- On a router, a power cut right after saving could leave the settings file empty
- Port forwards: a new one with no address yet crashed the page (#6)
- Snapshot firmware images could not be built (#6)
- "Saved settings are not applied yet" was shown when there was nothing to apply
- Updating the package on a router left the old version reading your devices until a restart

### On your devices

The next apply changes these, where they are used:

- Wi-Fi restarts on 5 GHz radios with a narrower channel, and on 6 GHz ones with more passwords
- A router with Wi-Fi and Steering set to Nudge stops disconnecting devices
- Networks through a VPN provider get their firewall rules for the tunnel too, and port forwards are written so that they work
- Some devices get back the setting their upgrades need (`compat_version`)

## 0.1.7 - 2026-12-21

### Changed

- The libraries it is built on updated, for security fixes in them

## 0.1.6 - 2026-12-21

### Added

- Passwords in the settings file can be encrypted (`secrets encrypt`), so the file can be kept in git (#5)
- `trust`: confirm a device you listed by hand from the command line
- A settings reference, made from the code: [docs/configuration.md](docs/configuration.md)

### Fixed

- The review listed a Wi-Fi network's changes under another whose name begins the same ("Home", "Home Guests")

## 0.1.5 - 2026-11-15

### Added

- On a router, the app updates itself in one click
- On a router, Log out; and a browser that cannot start the app is told why

### Changed

- Clients, Hardware and the status tables: one line a row, with columns that hold still

### Fixed

- The router's page was blank when opened without its last slash, as Safari does
- Settings copied from another computer: a router logs in to the others with its own key

## 0.1.4 - 2026-11-15

### Fixed

- The app newly installed on a router did not reach the router itself

## 0.1.3 - 2026-11-15

### Fixed

- On a router, the page was refused as "Forbidden" at the router's own name

## 0.1.2 - 2026-11-15

### Fixed

- Failover: connections already open stayed on the line that went down
- A router whose Wi-Fi is off kept its mesh radio off too
- Routers whose ports have no address of their own looked like a new device to the provider after each restart
- Devices kept trying IPv6 while the internet line was down

## 0.1.1 - 2026-10-20

The app as it is now: one file for the whole network, and a web UI to edit it.

### Added

- Settings in your terms (networks, Wi-Fi, internet, firewall, VPN, DNS), compiled for each device
- The web UI, on your computer or on the router itself
- A review of every change before it is applied, all devices changed as one, and Undo
- Status pages: clients, devices, internet quality, Wi-Fi and what happened
- Several internet lines, a wireless mesh, remote access, linked sites and VPN providers (some experimental)
- Firmware upgrades, and backups of the settings file
- Known OpenWrt bugs worked around where they apply, each listed

## 0.1.0 - 2026-10-10

### Added

- Runs on OpenWrt itself, from its own package feed; a Homebrew formula
- Changes are rolled back unless the device can still be reached after them
- SSH keys, and secrets kept in the macOS keychain

Older versions are on the
[releases page](https://github.com/jasrusable/openwrt-configurator/releases).
