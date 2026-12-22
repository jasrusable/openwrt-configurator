// Everything a device needs to run and be managed: time, SSH, the LuCI admin
// UI (kept as a fallback), and the configs this tool leaves alone.
import { PlanFile, section } from "../../plan/types";
import { everyDevice, Feature, mainNetwork, onAccessPoints, onDevice, onRouter, routerAddress } from "../fragment";
import type { Intent } from "../schema";
import { timezones } from "./timezones";

// Cloudflare's by address first: with encrypted DNS the router cannot look a
// name up until its clock is right (TLS checks dates), so one server must
// need no lookup.
const ntpPool = [
  "162.159.200.123",
  "0.openwrt.pool.ntp.org",
  "1.openwrt.pool.ntp.org",
  "2.openwrt.pool.ntp.org",
  "3.openwrt.pool.ntp.org",
];

/**
 * Root's password, the one this app logs in with (required: system/checks.ts).
 * A stock device has none, and then rpcd (LuCI, and this app on a router)
 * and dropbear take any password, so setting it is what closes them. passwd reads it twice from the
 * file, never from a command line; the file changes only with the password,
 * so an apply that keeps it runs nothing. Not rewound by a rollback: it is
 * the password the app then logs back in with.
 */
const rootPasswordFile = "/etc/onc/root-password";
const rootPassword = (password: string): PlanFile => ({
  when: everyDevice,
  path: rootPasswordFile,
  mode: "0600",
  content: `${password}\n${password}\n`,
  runAfter: `passwd root < ${rootPasswordFile} > /dev/null`,
});

/**
 * Who dropbear lets in as root, for every instance (the mesh's rescue one
 * too): off, only the authorized keys.
 */
export const sshLogin = (intent: Intent) => {
  const on = intent.system.ssh.password_login ? "on" : "off";
  return { PasswordAuth: on, RootPasswordAuth: on, Port: 22 };
};

export const system: Feature = (intent) => {
  const router = routerAddress(intent);
  const main = mainNetwork(intent).id;
  return {
    packages: [{ when: everyDevice, add: ["luci-ssl"] }],
    services: [
      { when: everyDevice, name: "system" },
      { when: everyDevice, name: "sysntpd", running: true },
      { when: everyDevice, name: "dropbear", running: true },
      { when: everyDevice, name: "uhttpd", running: true },
    ],
    // Who may log in as root. Listed keys replace the device's file. None
    // declares no file: one this app wrote goes with the rest it no longer
    // declares (getDeviceScript's stale files), one put there by hand stays;
    // either way root's password still lets the app in, as password login
    // stays on without a key (system/rules.ts). dropbear reads it at each login.
    files: [
      ...(intent.system.ssh.authorized_keys.length
        ? [
            {
              when: everyDevice,
              path: "/etc/dropbear/authorized_keys",
              mode: "0600",
              content: intent.system.ssh.authorized_keys.join("\n") + "\n",
            },
          ]
        : []),
      ...(intent.system.app_login.password ? [rootPassword(intent.system.app_login.password)] : []),
    ],
    keep: [
      {
        when: everyDevice,
        // LuCI's own state, and what is per model: LEDs, the pins that power
        // things (gpio_switch: a port's PoE, a modem) and signal LEDs (rssid).
        // The board's own: a built-in DSL modem's line settings, and
        // where U-Boot keeps its environment (fw_setenv: the boot counter and
        // partition of dual-firmware boards) and what is mounted (extroot).
        entries: [
          { config: "luci" },
          { config: "rpcd" },
          { config: "ucitrack" },
          { config: "system", type: "led" },
          { config: "system", type: "gpio_switch", optional: true },
          { config: "system", type: "rssid", optional: true },
          { config: "network", type: "dsl", optional: true },
          { config: "network", type: "atm-bridge", optional: true },
          { config: "ubootenv", optional: true },
          { config: "fstab", optional: true },
        ],
      },
    ],
    config: {
      system: {
        system: [
          section(
            {
              // Each piece of hardware's location, as LuCI shows it.
              overrides: intent.hardware
                .filter((h) => h.location)
                .map((h) => ({ when: onDevice(h.name), options: { description: h.location! } })),
            },
            { zonename: intent.system.timezone, timezone: timezones[intent.system.timezone], log_size: "2048" }
          ),
        ],
        timeserver: [
          // On every network: the firewall decides who may ask (WAN may not).
          section({ name: "ntp", when: onRouter }, { enable_server: true, use_dhcp: false, server: ntpPool }),
          section({ name: "ntp", when: onAccessPoints }, { enable_server: false, use_dhcp: true, server: [router, ...ntpPool] }),
        ],
      },
      dropbear: {
        dropbear: [
          section({ name: "main" }, {
            ...sshLogin(intent),
            // Only on the main network: guests and IoT get no SSH. Bound to
            // its device, not an address, so an address from DHCP (as access
            // points have) changing later does not matter.
            DirectInterface: main,
            BannerFile: "/etc/banner",
          }),
        ],
      },
      uhttpd: {
        uhttpd: [
          section(
            {
              name: "main",
              // Not on the WAN side.
              overrides: [{ when: onRouter, options: { listen_http: [`${router}:80`], listen_https: [`${router}:443`] } }],
            },
            {
              listen_http: ["0.0.0.0:80", "[::]:80"],
              listen_https: ["0.0.0.0:443", "[::]:443"],
              // As 25.12 ships it with LuCI, but HTTPS only. LuCI is the CGI
              // program /www/cgi-bin/luci (ucode) now: cgi_prefix is what serves
              // it, and the Lua entry stock still lists no longer exists.
              redirect_https: true,
              home: "/www",
              rfc1918_filter: true,
              max_requests: 3,
              max_connections: 100,
              cert: "/etc/uhttpd.crt",
              key: "/etc/uhttpd.key",
              cgi_prefix: "/cgi-bin",
              // LuCI talks to the router over /ubus; first boot adds it with
              // uhttpd-mod-ubus (00_uhttpd_ubus), so the wipe must keep it.
              ubus_prefix: "/ubus",
              script_timeout: 60,
              network_timeout: 30,
              http_keepalive: 20,
              tcp_keepalive: true,
            }
          ),
        ],
        cert: [
          section(
            { name: "defaults" },
            { days: 397, key_type: "ec", ec_curve: "P-256", country: intent.system.country, commonname: "OpenWrt" }
          ),
        ],
      },
      attendedsysupgrade: { client: [section({ name: "client" }, {})] },
    },
  };
};
