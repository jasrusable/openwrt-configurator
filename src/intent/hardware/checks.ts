// Extra packages against what the app itself does with packages.
import type { FeatureModule } from "../feature";
import { removedOn } from "./constants";

export const hardwareChecks: FeatureModule["check"] = (intent, issue) =>
  intent.hardware.forEach((device, i) =>
    (device.extra_packages ?? []).forEach((name, j) => {
      if (removedOn(device.role).includes(name)) {
        issue(["hardware", i, "extra_packages", j], `${name} is one this app removes from ${device.role === "router" ? "the router" : "an access point"}`);
      }
    })
  );
