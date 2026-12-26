<!-- Made by `npm run docs` (scripts/docs.ts) from the code: edit it there. -->

# Configuration

Every setting in the network file. To set up your first network, start with [Getting started](getting-started.md).

The file is JSON, and may have `//` comments and trailing commas. This is the smallest one that works; everything else has a default:

```json
{
  "schema": 1,
  "system": {
    "name": "Home",
    "country": "CH",
    "timezone": "Europe/Zurich",
    "app_login": { "password": "a-root-password" }
  },
  "hardware": [{ "name": "router", "role": "router" }],
  "internet": { "lines": [{ "id": "wan", "name": "Internet", "type": "dhcp" }] },
  "networks": [
    {
      "id": "lan",
      "name": "Main",
      "subnet": "192.168.1.0/24",
      "access": { "router": "full" }
    }
  ],
  "wifi": { "networks": [] },
  "firewall": {},
  "vpn": {},
  "dns": {}
}
```

Some notes on the tables:

- `[]` in a setting's name means each item of a list.
- `–` means it is optional and has no default.
- A **required** setting inside an optional group, like `shaping`, is only needed if you use the group.
- `schema` is the version of the file's format, always `1` for now.

To check a file without touching any device, run `openwrt-configurator compile network.json`.

[system](#system) · [hardware](#hardware) · [internet](#internet) · [networks](#networks) · [wifi.networks](#wifinetworks) · [wifi.radios](#wifiradios) · [wifi.roaming](#wifiroaming) · [wifi.mesh](#wifimesh) · [firewall.rules](#firewallrules) · [firewall.port_forwards](#firewallport_forwards) · [vpn.remote_access](#vpnremote_access) · [vpn.sites](#vpnsites) · [vpn.providers](#vpnproviders) · [dns](#dns)

## system

The network as a whole, and who logs in to its devices.

```json
"system": {
  "name": "Home",
  "country": "CH",
  "timezone": "Europe/Zurich",
  "app_login": { "key": "~/.ssh/id_ed25519", "password": "a-root-password" }
}
```

| Setting | Value | Default | What it does |
| --- | --- | --- | --- |
| `name` | text | **required** | Your network's name. |
| `site_id` | text | – | What the network's derived ids and private IPv6 range come from. Defaults to `name`; set it to the old name if you rename the network, so they don't change. |
| `timezone` | an IANA zone, like `Europe/Zurich` | **required** | The devices' time zone. |
| `country` | a two-letter code, like `CH` | **required** | Sets the Wi-Fi channels and power allowed. |
| `app_login.key` | text | – | Path of the SSH private key to log in to devices with, or of a `.pub` whose private half an SSH agent holds. |
| `app_login.password` | text, up to 128 characters | **required** | Root's password, set on every device by each apply. Also used to log in over SSH. |
| `ssh.authorized_keys` | list of public keys, like `ssh-ed25519 AAAA… you@computer` | `[]` | Public keys that may log in as root, installed on every device. |
| `ssh.password_login` | `true`, `false` | `true` | Whether root may log in over SSH with a password. Turning it off needs an authorized key. |
| `patches.off` | list of ids | `[]` | Ids of [fixes](fixes.md) to turn off. |
| `firmware.release` | `"stable"`, a series like `"25.12"`, or a release like `"25.12.5"` | – | What `--upgrade` moves devices to: the latest OpenWrt, the latest of a series, or one release. Unset: the latest 25.12. |

## hardware

A list of your devices. Models, ports and radios are read from them, so they don't go here.

```json
"hardware": [
  { "name": "router", "role": "router" },
  { "name": "office", "role": "access-point", "radios": { "5g": { "channel": 36 } } }
]
```

| Setting | Value | Default | What it does |
| --- | --- | --- | --- |
| `name` | lowercase letters, digits and -, at most 63, like a hostname | **required** | Its hostname. Access points are also found by it, as `<name>.<dns.domain>`. |
| `role` | `"router"`, `"access-point"` | **required** | Exactly one device is the router. |
| `location` | text, up to 64 characters | – | Where it is, for you. Shown in LuCI. |
| `uplink` | `"cable"`, `"mesh"` | `"cable"` | How an access point reaches the network. Set up the first time over a cable. |
| `wifi` | `true`, `false` | `true` | Router only: whether it broadcasts Wi-Fi too, where it has radios. |
| `radios.2g.channel` | `"auto"` or 1–13 | – | Pin its 2.4 GHz channel. It must be legal in your country. |
| `radios.5g.channel` | `"auto"` or a channel, like `36` | – | Pin its 5 GHz channel. It must be legal in your country. |
| `firmware` | `"hold"`, or a release like `"25.12.5"` | – | Never upgrade it, or pin it to one release. Unset, it follows `system.firmware`. |
| `extra_packages` | list of package names, like `["kmod-usb-net-rtl8152"]` | – | Drivers and tools for this device, installed beside what its role needs. A package's own `/etc/config` settings are not kept. One you take off the list stays installed until the next firmware upgrade. |

## internet

Your internet lines, in order: the first is the main one.

```json
"internet": {
  "lines": [
    {
      "id": "wan",
      "name": "Fibre",
      "type": "pppoe",
      "pppoe": { "username": "me@provider", "password": "a-password" }
    }
  ]
}
```

| Setting | Value | Default | What it does |
| --- | --- | --- | --- |
| `lines[].id` | an id like wan or wanb | **required** | `wan` for the first line, then `wanb`, `wanc`… |
| `lines[].name` | text, up to 32 characters | **required** | What you call it. |
| `lines[].port` | a port name, like eth2 | – | The router port it plugs into. Unset, the one marked WAN. |
| `lines[].vlan` | 1–4094 | – | Some providers need the line tagged with a VLAN. |
| `lines[].ipv6.enabled` | `true`, `false` | `true` | Ask the provider for IPv6. Only the first line's is used. |
| `lines[].ipv6.prefix` | `"auto"`, `"48"`, `"56"`, `"60"`, `"64"` | `"auto"` | How much address space to ask your provider for; each network with IPv6 needs a /64. |
| `lines[].shaping.down_mbps` | a number | **required** | The line's download speed, in Mbit/s. Setting `shaping` keeps calls and games smooth under load. |
| `lines[].shaping.up_mbps` | a number | **required** | The line's upload speed, in Mbit/s. |
| `lines[].shaping.medium` | `"fibre"`, `"cable"`, `"vdsl"`, `"adsl"` | `"fibre"` | Sets how much each packet really costs on the line. |
| `lines[].failover.weight` | 1–100 | `1` | With `balance`: its share of new connections, against the others'. |
| `lines[].failover.metered` | `true`, `false` | `false` | Paid by the amount, like mobile data: a backup only, checked sparingly. |
| `lines[].failover.down_when_slow` | `true`, `false` | `false` | A line that is up but too slow to use counts as down. |
| `lines[].type` | `"dhcp"`, `"pppoe"`, `"static"` | **required** | How the router gets its internet address. |
| `lines[].pppoe.username` | text | **required** | With `"pppoe"`: from your provider. |
| `lines[].pppoe.password` | text | **required** | With `"pppoe"`: from your provider. |
| `lines[].static.address` | an IPv4 address, like 203.0.113.10 | **required** | With `"static"`: the router's address on the line. |
| `lines[].static.prefix_length` | 8–30 | **required** | With `"static"`: the subnet's size: `24` is 255.255.255.0. |
| `lines[].static.gateway` | an IPv4 address, like 203.0.113.10 | **required** | With `"static"`: the provider's router, in the same subnet. |
| `lines[].static.dns` | list, each an IP address, like 9.9.9.9 | – | With `"static"`: needed while `dns.upstream` is `provider`. |
| `use_lines.mode` | `"failover"`, `"balance"` | `"failover"` | With several lines: use the next when one fails, or share traffic between them. |
| `use_lines.sticky_per_device` | `true`, `false` | `false` | With `balance`: keep each device on one line. |
| `upnp` | `true`, `false` | `false` | Lets games and apps open the ports they need. |
| `dynamic_dns.provider` | `"cloudflare"`, `"duckdns"`, `"dynv6"` | **required** | Setting `dynamic_dns` keeps a name pointing at your internet address. |
| `dynamic_dns.hostname` | like home.example.com | **required** | The name to keep up to date. |
| `dynamic_dns.token` | text | **required** | The provider's API token. |
| `dynamic_dns.zone` | like example.com | – | Cloudflare only: the zone the name is in. Unset, the name's last two parts. |

## networks

A list of your networks. One is the main network, with no `vlan`.

```json
"networks": [
  {
    "id": "lan",
    "name": "Main",
    "subnet": "192.168.1.0/24",
    "access": { "router": "full", "networks": ["iot"] }
  },
  {
    "id": "iot",
    "name": "Smart home",
    "vlan": 30,
    "subnet": "192.168.30.0/24",
    "access": { "internet": false },
    "dhcp": {
      "reservations": [{ "name": "printer", "mac": "aa:bb:cc:dd:ee:ff", "address": "192.168.30.20" }]
    }
  }
]
```

| Setting | Value | Default | What it does |
| --- | --- | --- | --- |
| `id` | up to 10 lowercase letters and digits | **required** | Permanent: other settings refer to the network by it. |
| `name` | text, up to 32 characters | **required** | What you call it. |
| `vlan` | 2–4094 | – | Its VLAN. Leave it out for the main network: exactly one network has none. |
| `subnet` | a private range: 10.x.x.0/24, 172.16-31.x.0/24 or 192.168.x.0/24 | **required** | Its addresses. The router takes the first. |
| `ipv6` | `true`, `false` | `true` | Give its devices IPv6, when the internet line has it. |
| `dhcp.pool_size` | 1–253 | `150` | How many addresses DHCP hands out, counted down from .254. |
| `dhcp.lease` | like 12h, 30m or 7d | `"12h"` | How long a device keeps its address before renewing it. |
| `dhcp.dns_servers` | list, each an IPv4 address, like 203.0.113.10 | – | DNS servers devices are told to use instead of the router, like a Pi-hole. |
| `dhcp.reservations[].name` | lowercase letters, digits and -, at most 63, like a hostname | **required** | The device's name in DNS: `<name>.<dns.domain>`. |
| `dhcp.reservations[].mac` | like aa:bb:cc:dd:ee:ff | **required** | Its MAC address, lowercase. |
| `dhcp.reservations[].address` | an IPv4 address | **required** | The address it always gets, inside the subnet. |
| `access.internet` | `true`, `false` | `true` | Whether its devices can reach the internet. |
| `access.networks` | list of network ids | `[]` | The networks its devices may connect to. `vpn` and `sites` mean remote access clients and linked sites. |
| `access.router` | `"full"`, `"services"` | `"services"` | `services`: only DHCP, DNS and time. `full`: also the admin pages and SSH. |
| `access.via` | an id, like `wanb` or `tun1` | – | Id of the internet line or VPN provider its devices go out through. A VPN provider that is down means no internet. |
| `access.fallback` | `true`, `false` | `true` | With `via` a line: use the others while it is down. |
| `share_devices` | `true`, `false` | `false` | AirPlay, printers and Chromecasts are seen across the networks that share. |
| `keep_dns` | `true`, `false` | `false` | Devices use the router's DNS, whatever they are set to. |

## wifi.networks

A list of your Wi-Fi networks (SSIDs), broadcast by every device with Wi-Fi.

```json
"wifi": {
  "networks": [
    {
      "ssid": "Home",
      "network": "lan",
      "password": "a-wifi-password",
      "security": "wpa2-wpa3"
    }
  ]
}
```

| Setting | Value | Default | What it does |
| --- | --- | --- | --- |
| `ssid` | text | **required** | The name people see. |
| `enabled` | `true`, `false` | `true` | `false` keeps it in the file without broadcasting it. |
| `network` | a network's id | **required** | Id of the network its devices join. |
| `bands` | list of `"2g"`, `"5g"`, `"6g"` | – | Where it is broadcast. Unset, on every band that is on. |
| `isolate_clients` | `true`, `false` | `false` | Its devices cannot reach each other on the same access point. |
| `proxy_arp` | `true`, `false` | `false` | Access points answer ARP for its devices, so sleeping ones are woken less. For hundreds of devices or a busy guest network; a home gains little. |
| `security` | `"wpa2"`, `"wpa2-wpa3"`, `"wpa3"` | `"wpa2"` | `wpa2-wpa3` lets older devices still join. 6 GHz is always WPA3. |
| `password` | 8–63 characters | **required** | Its password. |
| `extra_passwords` | list, each 8–63 characters | – | More passwords for it, like one per person. WPA2 only. |
| `hidden` | `true`, `false` | `false` | Not announced; devices must be told the name. |
| `roaming.fast` | `true`, `false` | `true` | Move between access points without a pause (802.11r). Turn it off if an old device can't join. |
| `roaming.assisted` | `true`, `false` | `true` | Tell devices about better access points (802.11k/v). |

## wifi.radios

Each band's radios on every device. `<band>` is `2g`, `5g` or `6g`.

```json
"wifi": { "radios": { "5g": { "width": "80", "avoid_radar": true } } }
```

| Setting | Value | Default | What it does |
| --- | --- | --- | --- |
| `<band>.enabled` | `true`, `false` | `true`, `false` on `6g` | Whether the band is used. 6 GHz needs WPA3. |
| `<band>.width` | `"auto"`, `"20"`, `"40"`, `"80"`, `"160"` | `"auto"` | Channel width in MHz. Wider is faster, but overlaps neighbours more. |
| `<band>.power` | `"auto"`, `"low"`, `"medium"`, `"high"` | `"auto"` | Transmit power. `auto` is the most your country allows. |
| `<band>.cell_density` | `"off"`, `"normal"`, `"high"`, `"very_high"` | `"normal"` | Higher drops slow, distant devices sooner. |
| `<band>.airtime` | `"balanced"`, `"latency"`, `"throughput"` | `"balanced"` | What the radio's queues favour: quick responses, balance, or speed. |
| `<band>.avoid_radar` | `true`, `false` | `false` | 5 GHz: never pick a channel shared with radar, which takes a minute or more to start. |

## wifi.roaming

How access points move devices between them.

| Setting | Value | Default | What it does |
| --- | --- | --- | --- |
| `steering` | `"off"`, `"advise"`, `"nudge"`, `"push"` | `"advise"` | How firmly devices are moved to a better access point: not at all, told about it, asked to move, or disconnected. |
| `prefer_5g` | `true`, `false` | `false` | Moves strong dual-band devices off 2.4 GHz. |

## wifi.mesh

Access points linked over Wi-Fi. Experimental.

```json
"wifi": { "mesh": { "enabled": true, "band": "5g", "channel": 36, "key": "a-mesh-password" } }
```

| Setting | Value | Default | What it does |
| --- | --- | --- | --- |
| `enabled` | `true`, `false` | `false` | Link access points over Wi-Fi, so they need only power. |
| `band` | `"2g"`, `"5g"`, `"6g"` | `"5g"` | 5 GHz is faster; 2.4 GHz reaches further; 6 GHz is for access points with three radios. |
| `channel` | 2.4 GHz: 1, 6, 11; 5 GHz: 36, 40, 44, 48; 6 GHz: 37, 53, 69, 85 | `36` | The one channel the mesh uses. |
| `key` | 8–63 characters | – | Required once the mesh is on. Every access point gets it. |
| `band_reserved` | `true`, `false` | `false` | Devices use the other bands: the mesh has this one to itself. |
| `over_cable` | `true`, `false` | `false` | Nodes with a cable between them use it, and Wi-Fi when it fails. |
| `large_frames` | `true`, `false` | `true` | Faster; any switch between nodes must pass them. |

## firewall.rules

Exceptions to what each network's `access` allows, checked in order.

```json
"firewall": {
  "rules": [
    {
      "name": "Guests may print",
      "from": "guest",
      "to": "lan",
      "to_addresses": ["192.168.1.20"],
      "protocol": "tcp",
      "ports": "631 9100",
      "action": "allow"
    }
  ]
}
```

| Setting | Value | Default | What it does |
| --- | --- | --- | --- |
| `name` | text, up to 64 characters | **required** | What you call it. |
| `enabled` | `true`, `false` | `true` | `false` keeps it in the file, unused. |
| `from` | a network's id, `"internet"` or `"*"` | **required** | Where the traffic comes from. |
| `to` | a network's id, `"router"`, `"internet"` or `"*"` | **required** | Where it goes. |
| `from_addresses` | list, each an IP address or a range like 10.0.0.0/24 | – | Only from these addresses or ranges. |
| `to_addresses` | list, each an IP address or a range like 10.0.0.0/24 | – | Only to these addresses or ranges. |
| `protocol` | `"tcp+udp"`, `"tcp"`, `"udp"`, `"icmp"`, `"any"` | `"tcp+udp"` | Which traffic it matches. |
| `ports` | ports 1 to 65535: one, a range like 8000-8100, or several like 80 443 | – | The ports it goes to. Unset, every port. |
| `action` | `"allow"`, `"block"` | **required** | What to do with it. |

## firewall.port_forwards

Ports opened to the internet and passed to a device.

```json
"firewall": {
  "port_forwards": [
    {
      "name": "Game server",
      "protocol": "udp",
      "port": "27015",
      "to": { "address": "192.168.1.50" }
    }
  ]
}
```

| Setting | Value | Default | What it does |
| --- | --- | --- | --- |
| `name` | text, up to 64 characters | **required** | What you call it. |
| `enabled` | `true`, `false` | `true` | `false` keeps it in the file, unused. |
| `protocol` | `"tcp+udp"`, `"tcp"`, `"udp"` | **required** | Which traffic to forward. |
| `port` | a port (1 to 65535) or a range like 8000-8100 | **required** | The port or range on the internet side. |
| `to.address` | an IPv4 address on one of your networks | **required** | The device it goes to. Give that device a reservation. |
| `to.port` | a port (1 to 65535) or a range like 8000-8100 | – | The device's port. Unset, the same one. |
| `to.ipv6_ending` | text, like `::1234` | – | How the device's IPv6 address ends. Set, it is reachable over IPv6 too, on its own port. Pick an ending the device keeps, not a temporary address's. |
| `from_addresses` | list, each an IP address or a range like 10.0.0.0/24 | – | Only from these IPv4 addresses. Unset, from anywhere. Not with `to.ipv6_ending`. |
| `reflection` | `true`, `false` | `true` | Also works from inside, at your public address. |

## vpn.remote_access

Reach home from anywhere, over WireGuard. The web UI makes the keys and a QR code for each client. Experimental.

| Setting | Value | Default | What it does |
| --- | --- | --- | --- |
| `enabled` | `true`, `false` | `false` | Let phones and laptops reach home from anywhere, over WireGuard. |
| `port` | 1–65535 | `51820` | The UDP port clients connect to. |
| `subnet` | a private range: 10.x.x.0/24, 172.16-31.x.0/24 or 192.168.x.0/24 | `"10.0.99.0/24"` | The clients' own range, used by no network. |
| `endpoint` | a name or an address, without a port | – | Where clients connect. Unset, your dynamic DNS name. |
| `private_key` | a WireGuard key (44 characters, ending in =) | – | The router's key, from `wg genkey`. Required once it is on. |
| `access.internet` | `true`, `false` | `true` | Whether clients can reach the internet through home. |
| `access.networks` | list of network ids | `[]` | The networks clients may reach. |
| `access.router` | `"full"`, `"services"` | `"full"` | As for a network. |
| `clients[].id` | an id like c1 | **required** | `c1`, `c2`… |
| `clients[].name` | text, up to 32 characters | **required** | What you call it. |
| `clients[].public_key` | a WireGuard key (44 characters, ending in =) | **required** | The client's public key. Its private one stays on the device. |
| `clients[].preshared_key` | a WireGuard key (44 characters, ending in =) | – | Optional, from `wg genpsk`: the same one in the client's file. The web UI makes one for each new client. |
| `clients[].host` | 2–254 | **required** | Its address in the range: `2` is 10.0.99.2. |
| `clients[].route` | `"home"`, `"all"` | `"home"` | Send only home's traffic through home, or everything. |

## vpn.sites

Link other sites over WireGuard, so each reaches the other's networks. Experimental.

| Setting | Value | Default | What it does |
| --- | --- | --- | --- |
| `private_key` | a WireGuard key (44 characters, ending in =) | – | This site's key, from `wg genkey`. Required once a site is linked. |
| `port` | 1–65535 | `51821` | The UDP port other sites connect to. |
| `access.internet` | `true`, `false` | `false` | Whether linked sites can reach the internet through here. |
| `access.networks` | list of network ids | `[]` | The networks linked sites may reach. |
| `access.router` | `"full"`, `"services"` | `"services"` | As for a network. |
| `peers[].id` | an id like s1 | **required** | `s1`, `s2`… |
| `peers[].name` | text, up to 32 characters | **required** | What you call it. |
| `peers[].public_key` | a WireGuard key (44 characters, ending in =) | **required** | The other site's public key. |
| `peers[].endpoint` | like vpn.example.com:51820 | – | Where the other site is. Unset, it connects to this one. |
| `peers[].subnets` | list, each an IPv4 range, like 192.168.10.0/24 | **required** | The private ranges behind it, overlapping none of yours. |

## vpn.providers

A list of VPN providers (Mullvad, Proton…) a network can go out through, with `access.via`. Experimental.

| Setting | Value | Default | What it does |
| --- | --- | --- | --- |
| `id` | an id like tun1 | **required** | `tun1`, `tun2`… A network goes out through it with `access.via`. |
| `name` | text, up to 32 characters | **required** | What you call it. |
| `type` | `"wireguard"`, `"openvpn"` | `"wireguard"` | WireGuard or OpenVPN, as the provider gives it. |
| `private_key` | a WireGuard key (44 characters, ending in =) | **required** | With `"wireguard"`: `PrivateKey` in the provider's `.conf`. |
| `address` | like 10.64.0.2/32 | **required** | With `"wireguard"`: `Address` in the `.conf`. |
| `dns` | list, each an IPv4 address, like 203.0.113.10 | – | The provider's DNS servers, for networks that go out through it. |
| `mtu` | 1280–1500 | – | With `"wireguard"`: `MTU` in the `.conf`, if it has one. |
| `peer.public_key` | a WireGuard key (44 characters, ending in =) | **required** | With `"wireguard"`: `PublicKey` in the `.conf`. |
| `peer.preshared_key` | a WireGuard key (44 characters, ending in =) | – | With `"wireguard"`: `PresharedKey` in the `.conf`, if it has one. |
| `peer.endpoint` | like vpn.example.com:51820 | **required** | With `"wireguard"`: `Endpoint` in the `.conf`. |
| `config` | text | **required** | With `"openvpn"`: the provider's whole `.ovpn` file, as text. |
| `username` | text | – | With `"openvpn"`: if the provider gives you one. |
| `password` | text | – | With `"openvpn"`: if the provider gives you one. |

## dns

Where names are looked up, and names of your own.

```json
"dns": {
  "upstream": { "type": "encrypted", "provider": "cloudflare" },
  "hosts": [{ "name": "nas", "address": "192.168.1.20" }]
}
```

| Setting | Value | Default | What it does |
| --- | --- | --- | --- |
| `upstream.type` | `"provider"`, `"encrypted"`, `"custom"` | `"provider"` | Where names are looked up: your internet provider, over encrypted DNS (DoH), or servers you choose. |
| `upstream.provider` | `"cloudflare"`, `"google"`, `"quad9"` | **required** | With `"encrypted"`: who answers encrypted lookups. |
| `upstream.fallback` | `"cloudflare"`, `"google"`, `"quad9"`, `"none"` | – | With `"encrypted"`: asked only while the provider doesn't answer. Unset, Cloudflare, or Google when Cloudflare is the provider. |
| `upstream.servers` | list, each an IP address, like 9.9.9.9 | **required** | With `"custom"`: the servers to ask. |
| `domain` | like lan or home.arpa | `"lan"` | Local names end in this: `<name>.lan`. Never a real internet domain ending. |
| `rebind_protection` | `true`, `false` | `true` | Stops web pages from reaching devices at home. |
| `hosts[].name` | lowercase letters, digits and -, at most 63, like a hostname | **required** | A name of your own: `<name>.<dns.domain>`. |
| `hosts[].address` | an IP address | **required** | The address it answers with. |
