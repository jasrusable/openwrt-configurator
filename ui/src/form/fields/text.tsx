// Text controls bound to a setting: a line of text, a password, a list of
// passwords, a subnet (typed as the router's address), tags.
import { Button, Group, PasswordInput, Stack, TagsInput, Text, TextInput } from "@mantine/core";
import { useReducer, useRef } from "react";
import { withAddressesMoved } from "../../../../src/intent/edits";
import { parseSubnet } from "../../../../src/intent/validators";
import { control, RowProps, FieldRow, asText, asTexts, useField } from "./binding";
import { getAt, useDraft } from "../draft";
import { RemoveItem } from "./rows";

export const TextField = ({
  placeholder,
  chars,
  ...row
}: RowProps & {
  placeholder?: string;
  /** The characters it takes, e.g. /[\d.]/ for an IPv4 address; others are dropped as typed. */
  chars?: RegExp;
}) => {
  const field = useField(row.name);
  return (
    <FieldRow {...row} error={field.error} unavailable={field.unavailable}>
      <TextInput
        disabled={!!field.unavailable}
        value={asText(field.value)}
        // Cleared is unset: "" would fail a pattern an optional field allows.
        onChange={(e) => {
          const typed = e.currentTarget.value;
          const value = chars ? [...typed].filter((c) => chars.test(c)).join("") : typed;
          field.onChange(value || undefined);
        }}
        placeholder={placeholder}
        error={!!field.error}
        spellCheck={false}
        style={control.wide}
      />
    </FieldRow>
  );
};

export const PasswordField = (row: RowProps) => {
  const field = useField(row.name);
  return (
    <FieldRow {...row} error={field.error} unavailable={field.unavailable}>
      <PasswordInput
        disabled={!!field.unavailable}
        value={asText(field.value)}
        // Cleared is unset: "" would fail a pattern an optional field allows.
        onChange={(e) => field.onChange(e.currentTarget.value || undefined)}
        error={!!field.error}
        style={control.wide}
      />
    </FieldRow>
  );
};

/**
 * A list of passwords, edited one row each, e.g. extra Wi-Fi passwords. Each
 * keeps its show/hide eye, Remove beside it. Not shown at all while it cannot
 * take any and holds none (extra passwords under WPA3).
 */
export const PasswordListField = ({
  addLabel,
  ...row
}: RowProps & { addLabel: string }) => {
  const field = useField(row.name);
  // Bumped on Remove: every row starts hidden again, so a password shown in
  // one row never stays shown when another moves up into its place.
  const [shown, hideAll] = useReducer((n: number) => n + 1, 0);
  const items = asTexts(field.value);
  if (field.unavailable && !items.length) return null;
  const set = (next: string[]) => field.onChange(next.length ? next : undefined);
  return (
    <FieldRow {...row} error={field.error} unavailable={field.unavailable}>
      <Stack gap={6} style={control.wide}>
        {items.map((item, i) => (
          <Group key={`${shown}.${i}`} gap={4} wrap="nowrap" align="flex-start">
            <PasswordInput
              style={{ flex: 1 }}
              aria-label={`Password ${i + 1}`}
              value={item}
              disabled={!!field.unavailable}
              onChange={(e) => set(items.map((old, j) => (j === i ? e.currentTarget.value : old)))}
            />
            <RemoveItem
              label={`Remove password ${i + 1}`}
              onClick={() => {
                hideAll();
                set(items.filter((_, j) => j !== i));
              }}
            />
          </Group>
        ))}
        {/* A blank row is not an edit yet: it says what it needs once typed in, or on Save. */}
        <Button variant="light" size="xs" disabled={!!field.unavailable} onClick={() => field.seed([...items, ""])}>
          {addLabel}
        </Button>
      </Stack>
    </FieldRow>
  );
};

/**
 * A network's addresses, set the way people know them: by the router's
 * address (10.0.20.1), as UniFi does. Stored as the /24 it is in
 * ("10.0.20.0/24"); what is typed but not yet valid stays in the draft, so
 * the draft cannot be saved until it is.
 */
export const SubnetField = (row: RowProps) => {
  const field = useField(row.name);
  const draft = useDraft();
  // The subnet its addresses are in, until they are moved to the one typed:
  // on leaving the field, as half-typed ones are subnets too (10.0.2.1 on the way to 10.0.20.1).
  const from = useRef<string>(undefined);
  const isSubnet = (value: unknown): value is string => typeof value === "string" && !!parseSubnet(value);
  const move = () => {
    const to = getAt(draft.get(), row.name);
    if (from.current === undefined || !isSubnet(to)) return;
    const moved = withAddressesMoved(draft.get(), from.current, to);
    if (moved === draft.get() && from.current !== to) return;
    from.current = undefined;
    if (moved !== draft.get()) draft.replace(moved);
  };
  const toRouter = (subnet: unknown) =>
    typeof subnet === "string" && parseSubnet(subnet)
      ? subnet.replace(/\.0\/24$/, ".1")
      : String(subnet ?? "");
  const value = toRouter(field.value);
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(value);
  const subnet = match && `${match[1]}.${match[2]}.${match[3]}.0/24`;
  const problem = !match
    ? "an address like 10.0.20.1"
    : match[4] !== "1"
    ? "the router's address ends in .1"
    : !parseSubnet(subnet!)
    ? "a private range: 10.x.x.1, 172.16–31.x.1 or 192.168.x.1"
    : undefined;
  const prefix = match ? `${match[1]}.${match[2]}.${match[3]}` : "";
  return (
    <FieldRow
      {...row}
      description={row.description ?? (problem ? undefined : `Devices get ${prefix}.x addresses.`)}
      error={problem ?? field.error}
    >
      <TextInput
        value={value}
        onChange={(e) => {
          const typed = e.currentTarget.value.replace(/[^\d.]/g, "");
          const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.1$/.exec(typed);
          const candidate = m && `${m[1]}.${m[2]}.${m[3]}.0/24`;
          field.onChange(candidate && parseSubnet(candidate) ? candidate : typed);
        }}
        onFocus={() => {
          if (from.current === undefined && isSubnet(field.value)) from.current = field.value;
        }}
        onBlur={move}
        placeholder="10.0.20.1"
        rightSection={<Text size="sm" c="dimmed">/24</Text>}
        rightSectionWidth={44}
        error={!!(problem ?? field.error)}
        spellCheck={false}
        style={control.wide}
      />
    </FieldRow>
  );
};

/**
 * A list of short values typed one by one, e.g. addresses. Empty is left out
 * of the file rather than saved as [].
 */
export const TagsField = ({
  placeholder,
  ...row
}: RowProps & { placeholder?: string }) => {
  const field = useField(row.name);
  return (
    <FieldRow {...row} error={field.error} unavailable={field.unavailable}>
      <TagsInput
        disabled={!!field.unavailable}
        value={asTexts(field.value)}
        onChange={(values) => field.onChange(values.length ? values : undefined)}
        placeholder={placeholder}
        error={!!field.error}
        style={control.wide}
      />
    </FieldRow>
  );
};
