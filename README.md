# OpenWrt Configurator

**Your entire OpenWrt network in one file.**

Declare your routers, access points, VLANs, Wi-Fi, firewall, VPN and DNS in one JSON file. A compiler turns it into the UCI each device needs, and one command applies it to all of them. There's an optional web UI that edits the same file.

## The problem

OpenWrt can do almost anything, but it's managed one device at a time:

- **Several devices:** a new VLAN or Wi-Fi password means the same change on the router and every access point, written differently for each board.
- **Changes:** one wrong network setting can lock you out of a device.
- **Upgrades:** each device needs the right image and packages, and old config carries over into the new release.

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

### Prefer to write UCI?

You can. Instead of the intent file, `provision` also takes a [low-level config](docs/low-level-config.md): UCI written as JSON, with conditions, so one file still covers every device:

```json
"wireless": {
  ".if": "device.tag.role == 'ap'",
  "wifi-iface": [{ "device": "*", "mode": "ap", "network": "lan", "ssid": "Home", "encryption": "psk2", "key": { "$secret": "wifi/home" } }]
}
```

You get any package and any option, with the same rollback. You give up the intent file's checks, the bug fixes and the web UI. It's one or the other: an intent file can't have raw UCI mixed in.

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

`--plan` reads each device and lists every change, with its reason and what you'll notice. Here, you've isolated the guests, and someone has changed a channel by hand:

```text
[Your edit] Wi-Fi › “Home Guests” › Isolate clients: Off → On
  Its devices cannot reach each other on the same access point.
  • The Wi-Fi networks that change on office restart: devices on them reconnect, in about 10 seconds; the other networks stay up.
  office
    wireless · 4
      + wireless.wifi_home_guests_radio0.bridge_isolate='1'
      + wireless.wifi_home_guests_radio0.isolate='1'
      + wireless.wifi_home_guests_radio1.bridge_isolate='1'
      + wireless.wifi_home_guests_radio1.isolate='1'

[Changed on device] Changed on office
  Changed on the device since the last apply, by hand or by another tool: applying puts your settings back.
  • Wi-Fi restarts on office's 5 GHz radio: every device on it reconnects, in about 10 seconds.
  office
    wireless · 1
      ~ wireless.radio1.channel: '100' → 'auto'
```

Access points need nothing installed first: the app works over SSH. Prefer a UI? Run `openwrt-configurator ui network.json`.

> [!WARNING]
> **An apply replaces each device's whole configuration.** Anything not in the file is removed, so back up first and read the plan.

## Features

- **Any hardware:** DSA or swconfig, one radio or several. Ports, switches and radios are read from each device.
- **Keeps up with OpenWrt:** the compiler handles changes between releases, so your file stays the same. It supports 25.12 and later.
- **Firmware upgrades:** builds an image for each device with the packages it needs, flashes them one at a time, then applies your settings.
- **OpenWrt bugs patched:** [known bugs](docs/fixes.md) that your installed release still has are worked around, only on the devices affected.
- **Invalid config refused:** overlapping subnets, a channel your country doesn't allow or a rule to a missing network are caught before any device is touched.
- **Automatic rollback:** all devices change together, and go back if one fails or can't be reached.
- **No drift:** devices match the file exactly, and changes made by hand are shown.
- **Live status:** clients, signal, internet quality and history in the web UI.

## How it compares

- **LuCI** sets up one device at a time. This sets up the whole network from one file.
- **Ansible** can manage OpenWrt too, but you write the UCI for each board yourself, and the rollback.
- **OpenWISP** manages fleets of devices from a server, with an agent on each one. This is for a single network, and needs neither.

## Status

Early, and looking for testers. It needs **OpenWrt 25.12 or later**, with one router and any number of access points. It's tested end to end in Docker, but on little real hardware. Mesh, VPN and dynamic DNS are experimental, and the file format may still change.

[Tell us how it went](https://github.com/jasrusable/openwrt-configurator/issues): hardware reports help most.

## Docs

Start with [Getting started](docs/getting-started.md), or see [all the docs](docs/README.md). What each version changed is in the [changelog](CHANGELOG.md).

Licensed under [AGPL-3.0-or-later](LICENSE).
