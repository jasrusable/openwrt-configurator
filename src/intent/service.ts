// The app's own services on a device: a script procd keeps running.
import type { PlanFile, Service } from "../plan/types";
import type { When } from "../plan/when";

/**
 * The script, its init script and the service. procd keeps a process whose
 * command line is the same, so it also watches the script, and `start` after
 * the reload (which does not tell it) starts again what changed, and only that.
 */
export const procdService = ({
  when,
  name,
  about,
  script,
  args = [],
  keepTrying = false,
  nice,
}: {
  when?: When;
  name: string;
  /** What it does, for the init script's first line. */
  about: string;
  script: { path: string; content: string };
  args?: string[];
  /** Started again however often it stops; else procd gives up after five quick stops. */
  keepTrying?: boolean;
  nice?: number;
}): { services: Service[]; files: PlanFile[] } => {
  const init = `/etc/init.d/${name}`;
  const on = when ? { when } : {};
  const params = [
    `command ${[script.path, ...args].join(" ")}`,
    `file ${script.path}`,
    ...(nice === undefined ? [] : [`nice ${nice}`]),
    keepTrying ? "respawn 3600 5 0" : "respawn",
  ];
  return {
    services: [{ ...on, name, running: true }],
    files: [
      { ...on, ...script, mode: "0755" },
      {
        ...on,
        path: init,
        mode: "0755",
        content: `#!/bin/sh /etc/rc.common
# ${about} (${script.path}), kept running by procd.
START=99
USE_PROCD=1

start_service() {
	procd_open_instance
${params.map((param) => `	procd_set_param ${param}`).join("\n")}
	procd_close_instance
}
`,
        runAfterReload: `${init} start`,
      },
    ],
  };
};
