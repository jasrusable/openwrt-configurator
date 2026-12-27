<!-- Made by `npm run docs` (scripts/docs.ts) from the code: edit it there. -->

# Fixes over OpenWrt

Some things in OpenWrt are broken or badly tuned on certain hardware or releases. The app carries a fix for each one below and applies it only where the device and your settings need it. A fix is dropped once OpenWrt has its own.

To turn an optional one off, add its id to [`system.patches.off`](configuration.md#system). In the web UI, a setting that a fix overrides is marked.

| Fix | Without it | Applies | Optional | Source |
| --- | --- | --- | --- | --- |
| **Packet steering onto the R6S's big cores**<br>`r6s-packet-steering` | Stock packet steering puts internet traffic on a slow core, which tops out around 600 Mbit/s. | on friendlyarm,nanopi-r6s | yes | [link](https://forum.openwrt.org/t/nanopi-r6s-with-openwrt/167611) |
| **odhcpd restarted when IPv6 advertisements stall**<br>`odhcpd-ra-restart` | The IPv6 announcer can start too early and go silent, so devices lose IPv6. | on routers | no | [link](https://github.com/openwrt/odhcpd/issues/388) |
| **Flash health monitoring kept running**<br>`ubihealthd-config` | The flash health monitor's settings are only written at first boot, so an apply would lose them. | every device | yes | [link](https://github.com/openwrt/openwrt/tree/main/package/utils/mtd-utils/files) |
| **DHCP leases carried into RAM, once**<br>`leases-to-ram` | Moves leases from where older setups kept them, without losing devices' names. | on routers | no | [link](https://github.com/openwrt/openwrt/blob/openwrt-25.12/package/network/services/dnsmasq/files/dhcp.conf) |
| **Channel load advertised correctly on the NWA50AX Pro**<br>`mt76-survey-counters` | The radio's load counters can be the other band's: devices are told the fast band is full, and move to the slower one. | on zyxel,nwa50ax-pro, on access points | yes | [link](https://github.com/openwrt/mt76/issues/1135) |
| **Fast roaming held off with WPA3 on OpenWrt 25.12**<br>`ft-key-race` | Devices can fail to roam when fast roaming and WPA3 are both on. | where it has Wi-Fi, from OpenWrt 25.12.0 | yes | [link](https://github.com/openwrt/openwrt/pull/26652) |
| **Nudge never disconnects on an older usteer**<br>`usteer-nudge-requests` | The steering service disconnects devices that were only meant to be asked to move. | where it has Wi-Fi, from OpenWrt 25.12.0, before OpenWrt 26.0, without a newer usteer (May 2026 or later) | no | [link](https://github.com/openwrt/usteer/commit/49ba5f18) |
| **Energy Efficient Ethernet off on the NWA50AX Pro's port**<br>`nwa50ax-eee-off` | The 2.5G port drops its link now and then with Energy Efficient Ethernet on. | on zyxel,nwa50ax-pro, on access points | yes | [link](https://github.com/openwrt/openwrt/issues/14192) |
| **wpad restarted when its package changes**<br>`wpad-swap-restart` | After a Wi-Fi package is swapped, the old program keeps running until a reboot. | where it has Wi-Fi | yes | [link](https://github.com/openwrt/openwrt/issues/23565) |
| **UPnP mappings restored after firewall reloads**<br>`miniupnpd-firewall-reload` | A firewall reload closes ports opened by UPnP, and they never come back. | on routers | yes | [link](https://github.com/openwrt/packages/pull/30506) |
| **Traffic counting kept working on a busy network**<br>`nlbwmon-rmem` | With thousands of connections, the traffic counter's buffer overflows and counts nothing. | on routers | yes | [link](https://github.com/jow-/nlbwmon) |
| **https-dns-proxy restarted when an internet line comes up**<br>`https-dns-proxy-line-restart` | Encrypted DNS can stay down for a minute or more after the internet comes back. | on routers | no | [link](https://github.com/openwrt/packages/blob/master/net/https-dns-proxy/files/etc/init.d/https-dns-proxy) |
| **Broadcasts between Wi-Fi devices sent once, not twice**<br>`wifi-duplicate-broadcasts` | What one Wi-Fi device broadcasts (looking for printers, speakers) reaches the others on its Wi-Fi twice. | where it has Wi-Fi, from OpenWrt 25.12.0 | yes | [link](https://github.com/openwrt/openwrt/pull/26613) |
| **A Wi-Fi network's VLAN and isolation take effect at once**<br>`wifi-ports` | A Wi-Fi network moved to another network stays in the old one too, until the access point restarts: its devices hear it and can send into it. Turning on Isolate clients does not keep all devices apart until then; turning on Answer ARP for its devices cuts them off from each other. | where it has Wi-Fi, from OpenWrt 25.12.0 | no | [link](https://github.com/openwrt/openwrt/issues/27095) |
| **What access points tell each other stays off the Wi-Fi**<br>`usteer-off-ssids` | Access points send each other what they hear through every Wi-Fi network too, each second, even when there is only one: it takes airtime, and sleeping devices wake for it. | where it has Wi-Fi | yes | [link](https://github.com/openwrt/usteer/blob/e6549816/remote.c) |

Each fix's full reasoning, references and what will let it go are in [`src/intent/patches/`](../src/intent/patches/).
