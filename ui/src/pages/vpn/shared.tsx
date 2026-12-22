// What the VPN's pages share: a zone's access, set as a network's is, a new
// item's page, and a client's file and QR code, shown once.
import { Alert, Box, Button, Group, Stack, Text } from "@mantine/core";
import { IconDownload } from "@tabler/icons-react";
import { ReactNode, useState } from "react";
import { useNavigate } from "react-router";
import { renderSVG } from "uqr";
import { noEndpoint, vpnZones } from "../../../../src/intent/vpn";
import { where } from "../../../../src/intent/places";
import { Intent } from "../../../../src/intent/schema";
import { getIn, ItemOf, ListPath, setIn, useDraft, useDraftValue } from "../../form/draft";
import { MultiSelectField, SegmentedField, SwitchField } from "../../form/fields";
import { addChecked } from "../../form/ListPage";
import { Section, SettingsPage } from "../../kit/layout";
import { routerAccessOptions, zoneLabels } from "../../../../src/intent/labels";

/** What a zone may reach: every network, and the VPN's other zone. */
const useTargets = (self: "vpn" | "sites") => {
  const intent: Intent = useDraftValue();
  return [
    ...intent.networks.map((n) => ({ value: n.id, label: n.name || "Unnamed" })),
    ...vpnZones(intent)
      .filter((z) => z !== self)
      .map((z) => ({ value: z, label: zoneLabels[z] })),
  ];
};

/** Internet, networks and router access for the VPN's clients or the linked sites, as for a network. */
export const ZoneAccess = ({ base: zone }: { base: "vpn" | "sites" }) => {
  const targets = useTargets(zone);
  // The zones' settings: remote access's, or the linked sites'.
  const base = zone === "vpn" ? "vpn.remote_access" : "vpn.sites";
  return (
    <Section title="Access" description="Replies always get back.">
      <SwitchField name={`${base}.access.internet`} label="Internet" />
      <MultiSelectField name={`${base}.access.networks`} label="Can reach" options={targets} placeholder="None" />
      <SegmentedField
        name={`${base}.access.router`}
        label="Router access"
        options={routerAccessOptions}
      />
    </Section>
  );
};

/**
 * A new item made from what the page asks for (a pasted file, a key made
 * here), not edited in place: Cancel and Add, which adds what `make` returns
 * to `list` if nothing is wrong with it. Why it could not be added (`make`
 * may throw it) shows until any of `inputs` is edited.
 */
export const NewItemPage = <N extends ListPath>({
  list,
  base,
  section,
  name,
  addLabel,
  inputs,
  ready,
  make,
  onAdded,
  children,
}: {
  list: N;
  /** Its list's page, which Cancel and Add go back to. */
  base: string;
  section: string;
  name: string;
  addLabel: string;
  inputs: unknown;
  /** Everything it needs is filled in. */
  ready: boolean;
  make: () => ItemOf<N>;
  /** Instead of going back once added. */
  onAdded?: (item: ItemOf<N>) => void;
  children: ReactNode;
}) => {
  const navigate = useNavigate();
  const draft = useDraft();
  const intent: Intent = useDraftValue();
  const [failed, setFailed] = useState<{ message: string; inputs: string }>();
  const now = JSON.stringify(inputs);
  const back = () => navigate(base);
  const add = () => {
    try {
      const item = make();
      const items = [...((getIn(intent, list) ?? []) as ItemOf<N>[]), item];
      const message = addChecked(draft, setIn(intent, list, items as never), `${list}.${items.length - 1}`);
      if (message) return setFailed({ message, inputs: now });
      (onAdded ?? back)(item);
    } catch (e) {
      setFailed({ message: (e as Error).message, inputs: now });
    }
  };
  return (
    <SettingsPage
      title={[{ label: section, onClick: back }, { label: name }]}
      actions={
        <>
          <Button variant="default" onClick={back}>
            Cancel
          </Button>
          <Button onClick={add} disabled={!ready}>
            {addLabel}
          </Button>
        </>
      }
    >
      {children}
      {failed?.inputs === now && <Alert color="red">{failed.message}</Alert>}
    </SettingsPage>
  );
};

/** A WireGuard file, as a QR code to scan and a file to save: shown once, as nothing keeps its private key. */
export const KeyPanel = ({ name, conf, onDone }: { name: string; conf: string; onDone: () => void }) => {
  const download = () => {
    const url = URL.createObjectURL(new Blob([conf], { type: "text/plain" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `${name || "client"}.conf` });
    a.click();
    // Not at once: Safari starts the download after this returns.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <Section title="Set it up now" description="Scan it with the WireGuard app, or save the file. It is shown only now.">
      <Stack align="center" p="md" gap="md">
        <Box
          w={240}
          h={240}
          style={{ background: "white", padding: 12, borderRadius: 8 }}
          dangerouslySetInnerHTML={{ __html: renderSVG(conf, { border: 1 }) }}
        />
        {conf.includes(`Endpoint = ${noEndpoint}:`) && (
          <Alert color="red" w="100%" title="It has nowhere to connect to yet">
            Remote access has no address, so this file cannot work. Set one first ({where("vpnRemote")}), then make this client a new key.
          </Alert>
        )}
        <Alert color="orange" w="100%">
          Save and apply your settings before it connects. Its private key exists only on this page: once you
          leave, a new one must be made.
        </Alert>
        <Group>
          <Button variant="default" leftSection={<IconDownload size={16} />} onClick={download}>
            Save {name || "client"}.conf
          </Button>
          <Button onClick={onDone}>Done</Button>
        </Group>
        <Text size="xs" c="dimmed">
          WireGuard apps: iOS, Android, macOS, Windows and Linux.
        </Text>
      </Stack>
    </Section>
  );
};
