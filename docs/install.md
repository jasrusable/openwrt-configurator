# Install

Install it in one place: on a computer on your network, or on the router itself. Your devices need **OpenWrt 25.12 or later**.

Then follow [Getting started](getting-started.md).

## macOS

```sh
brew install jasrusable/tap/openwrt-configurator
```

## The router

On the router, over SSH (about 350 KB in all):

```sh
wget -O /etc/apk/keys/openwrt-configurator.pem https://jasrusable.github.io/openwrt-configurator/openwrt/openwrt-configurator.pem
echo "https://jasrusable.github.io/openwrt-configurator/openwrt/packages.adb" >> /etc/apk/repositories.d/customfeeds.list
apk update && apk add openwrt-configurator
```

Open `http://<router>/cgi-bin/onc/` and log in with the router's root password. If root has no password yet, set one first. Your network file is kept at `/etc/onc/intent.json`.

## Linux and Windows

Download a binary from the [releases page](https://github.com/jasrusable/openwrt-configurator/releases). It includes the web UI, and each download has a `.sha256` to check it against.

The Linux binary is x64 only. On other machines, such as a Raspberry Pi, use `openwrt-configurator-node.tar.gz` with Node 24 and run `bin/openwrt-configurator.js`.

## From source

With Node 24:

```sh
git clone https://github.com/jasrusable/openwrt-configurator
cd openwrt-configurator
npm install
npm run ui -- ./network.json    # the web UI, on http://127.0.0.1:8080
npm test                        # all offline
```
