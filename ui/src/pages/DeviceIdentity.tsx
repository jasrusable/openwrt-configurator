// A device just read, before it is trusted: what it says it is, and the key
// to compare with its console's. Adding a device and taking a reset one back
// (AddHardwarePage.tsx, ResetDevice.tsx) both ask for that comparison.
import { Text } from "@mantine/core";
import { ReactNode } from "react";
import type { Inspected } from "../../../src/discover";
import { dropbearKeyName } from "../../../src/sshFingerprint";
import { modelOf } from "../facts";
import { SettingRow } from "../kit/layout";

export const DeviceIdentity = ({
  device,
  macNote,
  keyLabel,
  keyNote,
  children,
}: {
  device: Inspected;
  macNote: string;
  keyLabel: string;
  /** Before the command that prints the key on its console. */
  keyNote: string;
  /** More of what was read, after its model. */
  children?: ReactNode;
}) => (
  <>
    <SettingRow label="Model">
      <Text size="sm" c="dimmed">{modelOf(device.schema)}</Text>
    </SettingRow>
    {children}
    <SettingRow label="MAC" description={macNote}>
      <Text size="sm" c="dimmed" ff="monospace">{device.macs.join(", ") || "—"}</Text>
    </SettingRow>
    <SettingRow
      label={keyLabel}
      description={
        device.hostKey
          ? `${keyNote} dropbearkey -y -f /etc/dropbear/dropbear_${dropbearKeyName(device.hostKey.type)}_host_key`
          : "Its key was not recorded."
      }
    >
      <Text size="sm" c="dimmed" ff="monospace" style={{ wordBreak: "break-all" }}>
        {device.fingerprint ?? "—"}
      </Text>
    </SettingRow>
  </>
);
