# Getting started

From a fresh install to a working network, with the command line or the web UI. Both use the same file, so you can switch at any time.

> [!WARNING]
> **An apply replaces each device's whole configuration.** Back up each device first: in LuCI under System › Backup / Flash Firmware, or with `sysupgrade -b /tmp/backup.tar.gz` on the device.

## With the web UI

```sh
openwrt-configurator ui network.json
```

Open `http://127.0.0.1:8080`. It starts a new network if the file doesn't exist. Add your access points under Settings › Hardware, set up the rest, then press **Apply** to review and apply it.

## With the command line

### 1. Write the file

Start from the [smallest file that works](configuration.md), or the [sample](../sampleConfigs/intent.json). Every setting is in [Configuration](configuration.md). The file holds passwords, so keep it to yourself:

```sh
chmod 600 network.json
openwrt-configurator compile network.json > /dev/null    # check it, offline
```

### 2. Get the devices ready

- **The router** must answer at the first address of your main network, such as `192.168.1.1`.
- **An access point** fresh from OpenWrt also starts at `192.168.1.1`. Give it another address before connecting both.
- **Logging in:** a fresh device, with no root password, works as it is. On any other, add your SSH key to its authorized keys and set `system.app_login.key` to that key. The router also works if its root password is already the one in your file.

### 3. Trust each access point

```sh
openwrt-configurator trust network.json office 192.168.1.50
```

This reads the device without changing it, shows its SSH key's fingerprint, and asks before trusting it. Your root password is never sent to a device you haven't trusted. Do it again if a device is reset or replaced.

The router needs no `trust` the first time: its address comes from your file. In scripts, `--fingerprint SHA256:…` trusts a device only if its key matches.

### 4. Review and apply

```sh
openwrt-configurator provision network.json --plan    # what would change
openwrt-configurator provision network.json           # apply it, without asking again
```

If a device can't be reached afterwards, every device goes back to how it was, within 90 seconds by default.

## Make changes

Edit the file, look at the plan and apply again. To undo a change, put the old version of the file back and apply that. The web UI has an Undo button for the last apply.

## Upgrade OpenWrt

```sh
openwrt-configurator provision network.json --upgrade all
```

This upgrades each device that is behind, one at a time with the router last, then applies your file. Each device is offline for a few minutes. Choose the release with [`system.firmware.release`](configuration.md#system).

## Keep it in git

On a Mac, or on Linux with Node, you can encrypt the passwords inside the file. Everything else stays readable:

```sh
openwrt-configurator secrets encrypt network.json    # encrypts the passwords in place
openwrt-configurator secrets check network.json      # fails if one is in plain text: a good commit hook
```

- **Back up the key.** It's in the macOS keychain (service `openwrt-configurator`, account `intent-key`), or on Linux under `intent-key` in the file that `ONC_SECRETS_FILE` names. Without it, the passwords can't be read. On a new computer, `openwrt-configurator secrets set intent-key` puts it back.
- **If the key leaks,** change every password the file has ever held, because git keeps the old versions.
- **Leave out of git** the `.bak` files and the `.state` folder beside the file.
- **On the router,** encrypted files can't be read. Download a plain copy from System › Backup in the web UI.
