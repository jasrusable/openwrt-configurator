# Sample configurations

This directory contains a collection of sample configuration files. These configurations can be used for reference and can be downloaded and adjusted as needed.

## [intent.json](intent.json)

A network file, the format most people want: a router and an access point, a main and a guest network, encrypted DNS, a firewall rule and a port forward. Every setting is in [Configuration](../docs/configuration.md).

## [basic.json](https://github.com/jasrusable/openwrt-configurator/blob/main/sampleConfigs/basic.json)

An example of the advanced [low-level config](../docs/low-level-config.md).

### Configuration description

- Devices:
  - Ubiquity EdgeRouter X as a `router`. (DSA)
  - Tp-Link EAP245v3 as a `dump ap`. (swconfig)
- Networks:
  - `lan` on `10.0.0.0/16`
  - `guest` on `10.1.0.0/16`
- Firewall:
  - Default as on fresh install.
- WiFi:
  - `my-ssid` on `lan` network, on both `2g` and `5g` radios.
  - `my-ssid-guest` on `guest` network, on both `2g` and `5g` radios.
