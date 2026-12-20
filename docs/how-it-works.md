# How it works

```
network file  ──compile──▶  plan  ──fit to each device──▶  configuration  ──apply──▶  devices
```

## The file holds decisions

You write what you want: networks, Wi-Fi, internet lines, and each device's name and role. You don't write models, ports, radios or packages. Those are read from each device or chosen by the compiler, so the file stays the same when the hardware changes.

Settings are checked against each other before anything is sent. For example, two networks can't share a VLAN, and a Wi-Fi channel must be legal in your country.

## Fitting it to each device

The compiler works out what each device needs from its role, then fits it to the hardware:

- **Ports:** it finds the WAN port and sets up VLANs for either kind of switch, DSA or swconfig.
- **Radios:** each band's settings go to that band's radios, at the newest standard they support.
- **Packages:** they depend on the device's role and hardware, not on your settings. A feature you turn off is configured off, so turning it on again installs nothing.

A device that can't do its job is refused before anything changes, such as a router with no WAN port or one without enough flash.

To see the result, run `openwrt-configurator compile network.json`. It prints the [low-level config](low-level-config.md).

## Devices match the file

After an apply, each device's configuration is exactly what the file describes. Everything else is removed, apart from LuCI's own settings, LEDs and a few that belong to the board.

So nothing is left over from old releases or experiments, and a device can always be rebuilt from the file. It's also why the first apply replaces what a device had.

## Reviewing a change

Every device is read first and compared with what the apply would leave. Each difference is shown as one of:

- **an edit** you made
- **an app update** that writes something differently
- **a fix** starting or ending
- **a change on the device,** made by hand, which the apply puts back

You also see how noticeable it will be, such as Wi-Fi restarting. In the web UI, an apply is refused if a device has changed since you reviewed it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/apply-dark.png">
  <img alt="The web UI's Apply review: what will change on each device and how disruptive it is" src="screenshots/apply-light.png">
</picture>

## Applying it

All devices change together, or none do:

1. **Prepare.** Each device saves a copy of its configuration, and starts a timer that restores it.
2. **Change.** Each device gets its new configuration, which is read back and checked before it takes effect.
3. **Confirm.** The app reconnects to every device. Only when all of them answer are the timers stopped.

If any device doesn't answer, they all go back. Because the timer runs on the device, this works even if you're cut off from it. The time allowed is 90 seconds, or what you set with `--confirm-timeout`.

| What | After a rollback |
|---|---|
| Configuration and the app's own files | Restored |
| Packages | Installed ones removed, removed ones put back |
| Services | Restored |
| Root's password | **Not restored:** the app needs it to log back in |

If a device restarts before the apply is confirmed, its configuration and files are still restored, but its packages aren't.

## Firmware upgrades

OpenWrt's own build service makes an image for each kind of device, with the packages it needs. No passwords or names go into it.

Devices are upgraded one at a time: access points first, then the router, and the device running the app last. Each downloads its image, checks it, and must come back on the new release before the next one starts. Your file is then applied again.

Going back to an older release, or to a series the app hasn't been checked with, needs an extra confirmation.

## When OpenWrt changes

Each apply writes the whole configuration again, so there's nothing to migrate on your devices. When OpenWrt changes something, the app is updated rather than your file. [Fixes](fixes.md) for OpenWrt's bugs apply only to the releases that need them.

Only OpenWrt 25.12 is supported so far, so this hasn't been through a major release yet. The file's own format may also still change before the first stable release.

## Security

- **Host keys:** each device's SSH key is remembered, and a device that shows a different one is refused. They're kept in `~/.config/openwrt-configurator/known_hosts`.
- **Lockouts:** an apply that would leave the app unable to log in is refused.
- **Passwords:** they're hidden in plans and logs, and [can be encrypted](getting-started.md#keep-it-in-git) in the file.
- **The web UI:** on a computer, only that computer can open it. On a router, it needs the root password.
