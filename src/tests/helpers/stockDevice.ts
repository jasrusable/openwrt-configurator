// A device fresh from OpenWrt, as a platform that connects to it: what meeting
// a new device (src/discover.ts, the CLI's `trust`) is tested against.
import { appendFileSync, writeFileSync } from "fs";
import { join } from "path";
import { Platform, Session, SshTarget } from "../../platform";
import { nodePlatform } from "../../platforms/node";
import { tempDir } from "./tempDir";

/** One stock device at 10.0.0.143: its dropbear lets root in with any password, and has no keys. */
export const stock = (accepts: { key: boolean }) => {
  const knownHosts = join(tempDir("discover"), "known_hosts");
  writeFileSync(knownHosts, "");
  const targets: SshTarget[] = [];
  const session: Session = {
    execCommand: async (command: string) => {
      const answer = (part: string) =>
        part.includes("board.json")
          ? JSON.stringify({ model: { id: "zyxel,nwa50ax-pro", name: "Zyxel NWA50AX Pro" }, network: { lan: { ports: ["lan1"], protocol: "static" } } })
          : part.includes("ubus call uci get")
          ? JSON.stringify({ values: { radio0: { ".name": "radio0", ".type": "wifi-device", type: "mac80211", path: "p", channel: "auto", band: "5g" } } })
          : part.includes("ubus call system board")
          ? JSON.stringify({ board_name: "zyxel,nwa50ax-pro", model: "Zyxel NWA50AX Pro", release: { version: "25.12.5" } })
          : part.includes("hostname")
          ? "OpenWrt"
          : part.includes("/sys/class/net")
          ? "aa:00:00:00:00:43"
          : "";
      const parts = command.split(/\n\) 2>\/dev\/null; printf '\\n__ONC_PROBE__%s\\n' "\$\?"\n?/).filter((p) => p.trim());
      return { stdout: parts.map((p) => `${answer(p)}\n__ONC_PROBE__0\n`).join(""), stderr: "", code: 0 };
    },
    dispose: () => {},
  };
  const platform: Platform = {
    ...nodePlatform,
    env: (name) => (name === "ONC_KNOWN_HOSTS" ? knownHosts : undefined),
    connect: async (target) => {
      targets.push(target);
      // A client with a password too goes on to it, and a stock root takes any.
      if (target.privateKeyPath && !target.password && !accepts.key) throw new Error("Permission denied (publickey)");
      // As a client trusting on first use: the key recorded where it was told to.
      appendFileSync(target.knownHostsFile ?? knownHosts, `${target.host} ssh-ed25519 ${stockKey}\n`);
      return session;
    },
  };
  return { platform, targets };
};

/** A throwaway ed25519 key's blob (see sshFingerprint.test.ts). */
export const stockKey = "AAAAC3NzaC1lZDI1NTE5AAAAID5Uksu7SVbBjJHbyYQi5Ph9ttJOj9q5YIlUqopPzPZH";
