# FAQ

### Do I need the web UI?

No. You can do everything from the [command line](getting-started.md#with-the-command-line), apart from seeing live status.

### Does it replace LuCI?

Mostly. LuCI stays installed, but you should rarely need it. Changes you make there to anything the app manages are put back on the next apply.

### Where is … from LuCI?

- **A NAT rule that forces DNS (port 53) through the router:** [`keep_dns`](configuration.md#networks) on the network.
- **Port forwards:** [`firewall.port_forwards`](configuration.md#firewallport_forwards). Set `to.ipv6_ending` for IPv6 too.
- **Traffic rules:** [`firewall.rules`](configuration.md#firewallrules), for exceptions to what each network's `access` allows.
- **WireGuard peers:** phones and laptops are [`vpn.remote_access`](configuration.md#vpnremote_access), other sites [`vpn.sites`](configuration.md#vpnsites), and a paid VPN [`vpn.providers`](configuration.md#vpnproviders).
- **Software › Install:** [`extra_packages`](configuration.md#hardware) on a device, for drivers and small tools. `luci-proto-batman-adv`, say, shows the mesh in an access point's LuCI.

### Can I import my current setup?

Not yet. You describe your network once, and the first apply replaces what's on each device.

### Does my hardware work?

It should, if OpenWrt 25.12 or later supports it. The app is developed on a NanoPi R6S and Zyxel NWA50AX Pro access points. It's also checked offline against board data from the Banana Pi BPI-R4, TP-Link Archer C50 v4 and C60 v2, and Ubiquiti EdgeRouter X.

### Can I use just one router, with no access points?

Yes. A router with Wi-Fi broadcasts your networks itself.

### What if I need something it doesn't cover?

For a driver or a small tool, list its package in the device's [`extra_packages`](configuration.md#hardware). The network file has no way to add raw UCI. You can write a [low-level config](low-level-config.md) instead, which gives you all of UCI but none of the checks.

### What doesn't it do yet?

- Choose networks per port: every LAN port carries all of them.
- Isolate Wi-Fi clients from each other across different access points.
- Manage anything that doesn't run OpenWrt.

Mesh, VPN and dynamic DNS are experimental. Firmware upgrades have run on one real router and access point so far, and routers with older swconfig switches have only been checked offline. The full list is in [TODO.md](../TODO.md).

### What does it contact on the internet?

- **Your router, to check the line:** it pings 1.1.1.1 and looks up openwrt.org. While you have the app open, it also asks api.ipify.org for your public address, at most every 5 minutes.
- **OpenWrt's servers:** for its releases, about once a day, and for packages and firmware when you apply or upgrade.
- **This project's own package feed,** when the app runs on your router, to see if there's a new version.
- **speed.cloudflare.com,** only when you run a speed test.

What you set up yourself, such as encrypted DNS or dynamic DNS, contacts its own provider. Dynamic DNS also uses api.ipify.org.

### How do I report a problem?

[Open an issue](https://github.com/jasrusable/openwrt-configurator/issues) with your OpenWrt release, your device models and roles, and what happened. The output of `openwrt-configurator provision network.json --plan` helps, and hides your passwords. Look it over before posting, because it still shows your network's names and addresses.

**Never post the file itself:** it holds your passwords.
