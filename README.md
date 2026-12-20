# OpenWrt Configurator

**Your entire OpenWrt network in one file.**

Declare your routers, access points, VLANs, Wi-Fi, firewall, VPN and DNS in one JSON file. A compiler turns it into the UCI each device needs, and one command applies it to all of them. There's an optional web UI that edits the same file.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/overview-dark.png">
  <img alt="The web UI's Overview page: internet, Wi-Fi, devices and clients at a glance, and a map of the network" src="docs/screenshots/overview-light.png">
</picture>

## The problem

OpenWrt can do almost anything, but it's managed one device at a time:

- **Several devices:** a new VLAN or Wi-Fi password means the same change on the router and every access point, written differently for each board.
- **Changes:** one wrong network setting can lock you out of a device.
- **Upgrades:** each device needs the right image and packages, and old config carries over into the new release.
- **Keeping track:** after a year of small edits, nobody knows exactly what's set, or why.

## The idea

Manage the network as one thing. The file holds only your *intent*, and each device's UCI is worked out from it. This is a guest network:

```json
{ "id": "guest", "name": "Guests", "vlan": 20, "subnet": "192.168.20.0/24" }
```

The compiler reads each device's board, switch and radios, then works out the rest. With the example file below, that one line and its Wi-Fi network become:

| | Router with DSA<br>(NanoPi R6S) | Router with swconfig<br>(Archer C50) | Access point<br>(NWA50AX Pro) |
|---|---|---|---|
| **VLAN 20** | `bridge-vlan`<br>`eth0:t eth2:t` | `switch_vlan`<br>`6t 1t 2t 3t 4t` | `bridge-vlan`<br>`eth0:t` |
| **Interface** | `static`<br>`192.168.20.1` | `static`<br>`192.168.20.1` | `none` |
| **DHCP and RA** | served | served | none |
| **Firewall** | own zone, to `wan` only | own zone, to `wan` only | none |
| **Wi-Fi** | no radios | both radios | both radios |

So the file has no port names, radio paths or package lists, and it stays the same when you swap a device or upgrade OpenWrt: it's just compiled again. To see the exact UCI for your own devices, run `openwrt-configurator print-uci-commands network.json`, which only reads them.

The trade-off is that you can't mix in raw UCI. If the file has no [setting](docs/configuration.md) for something, it's the [low-level config](docs/low-level-config.md) or a feature request.

## Quick start

**1. Install** on macOS, or see [other ways](docs/install.md), including on the router itself:

```sh
brew install jasrusable/tap/openwrt-configurator
```

**2. Describe your network** in `network.json`. This one has a router, an access point and a guest network:

```json
{
  "schema": 1,
  "system": {
    "name": "Home",
    "country": "CH",
    "timezone": "Europe/Zurich",
    "app_login": { "password": "a-root-password" }
  },
  "hardware": [
    { "name": "router", "role": "router" },
    { "name": "office", "role": "access-point" }
  ],
  "internet": { "lines": [{ "id": "wan", "name": "Fibre", "type": "dhcp" }] },
  "networks": [
    { "id": "lan", "name": "Main", "subnet": "192.168.1.0/24", "access": { "router": "full" } },
    { "id": "guest", "name": "Guests", "vlan": 20, "subnet": "192.168.20.0/24" }
  ],
  "wifi": {
    "networks": [
      { "ssid": "Home", "network": "lan", "password": "a-wifi-password" },
      { "ssid": "Home Guests", "network": "guest", "password": "a-guest-password" }
    ]
  },
  "firewall": {},
  "vpn": {},
  "dns": {}
}
```

**3. Apply it:**

```sh
openwrt-configurator trust network.json office 192.168.1.50   # once per access point
openwrt-configurator provision network.json --plan            # see what would change
openwrt-configurator provision network.json                   # apply it
```

Prefer a UI? Run `openwrt-configurator ui network.json`.

> [!WARNING]
> **An apply replaces each device's whole configuration.** Anything not in the file is removed, so back up first and read the plan.

## What else you get

- **Safe:** all devices change together, and roll back automatically if one can't be reached afterwards.
- **No drift:** devices match the file exactly. Changes made by hand are shown, then put back.
- **Firmware upgrades:** `provision network.json --upgrade all` upgrades every device, then applies your settings.
- **Patches included:** [known OpenWrt bugs](docs/fixes.md) are fixed per model and release, until OpenWrt fixes them.
- **Live status:** clients, signal, internet quality and history in the web UI.

## Status

Early, and looking for testers. It needs **OpenWrt 25.12 or later**, with one router and any number of access points. It's tested end to end in Docker, but on little real hardware. Mesh, VPN and dynamic DNS are experimental, and the file format may still change.

[Tell us how it went](https://github.com/jasrusable/openwrt-configurator/issues): hardware reports help most.

## Docs

- [Install](docs/install.md)
- [Getting started](docs/getting-started.md): your first network, upgrades, and keeping it in git
- [Configuration](docs/configuration.md): every setting in the file
- [How it works](docs/how-it-works.md)
- [Fixes over OpenWrt](docs/fixes.md)
- [FAQ](docs/faq.md)
- Advanced: the [low-level config](docs/low-level-config.md)

Licensed under [AGPL-3.0-or-later](LICENSE).
