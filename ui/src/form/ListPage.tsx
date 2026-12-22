// A list in the intent (Wi-Fi networks, devices), declared once as a
// ListSpec and shown as two pages: the table at /<page>, and one item's
// detail page at /<page>/<index>. The detail page's fields edit the draft
// directly, so Save and Revert in the header cover them like any other.
import { ActionIcon, Button, Group, Stack, Text, ThemeIcon } from "@mantine/core";
import { IconAlertCircle, IconArrowDown, IconArrowUp, IconPlus } from "@tabler/icons-react";
import { ReactNode, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router";
import { describePath } from "../../../src/intent/diff";
import { placeAfter } from "../../../src/intent/merge";
import { Intent } from "../../../src/intent/schema";
import { Column, DataTable } from "../kit/DataTable";
import { SettingsPage } from "../kit/layout";
import { RemoveButton } from "./RemoveButton";
import {
  Draft,
  DraftProvider,
  getAt,
  issuesOf,
  ItemOf,
  ListPath,
  setAt,
  useDerived,
  useDraft,
  useDraftValue,
  useIssues,
} from "./draft";

type ListName = ListPath;
type Item<N extends ListName> = ItemOf<N>;

export type ListSpec<N extends ListName> = {
  /** Which list in the intent. */
  name: N;
  title: string;
  description?: ReactNode;
  addLabel: string;
  /** Add's page, when the generic one will not do (Hardware's is guided). */
  newPage?: ReactNode;
  /** What Add creates, given the items already there and the whole draft (the generic Add page's; not with newPage). */
  newItem?: (items: Item<N>[], intent: Intent) => Item<N>;
  /** Or, when it needs what only a hook can read (the router's ports), a hook giving it. */
  useNewItem?: () => (items: Item<N>[], intent: Intent) => Item<N>;
  /** Whether an item may be removed (the main network may not; the only connection may not). */
  canRemove?: (item: Item<N>, items: Item<N>[]) => boolean;
  /**
   * When adding item `index` changes other settings too (a network's zone):
   * the whole intent after the add. The item is already in the list.
   */
  onAdd?: (intent: Intent, index: number) => Intent;
  /** The whole intent with item `index` removed, if more than the item goes. */
  onRemove?: (intent: Intent, index: number) => Intent;
  /** Item `index`'s name, for its page title and breadcrumb. */
  itemTitle: (index: number) => ReactNode;
  columns: Column[];
  /**
   * Item `index`'s page: its fields (named `${name}.${index}.<field>`) in
   * titled Sections, grouped by what they are about.
   */
  editor: (index: number) => ReactNode;
  empty: ReactNode;
  /** Its order matters (firewall rules, first match wins): each row moves up and down. */
  reorderable?: boolean;
};

/** The problems an item at `path` has in `intent`: its own and its settings'. */
export const itemProblems = (intent: Intent, path: string) =>
  issuesOf(intent).filter((issue) => issue.path === path || issue.path.startsWith(`${path}.`));

/**
 * Adds an item a page made its own way (a key made in the page, a pasted
 * file) as the generic new-item page does: only when it has no problems.
 * Returns what is wrong, in the settings' own words, or undefined once added.
 */
export const addChecked = (draft: Draft, next: Intent, path: string): string | undefined => {
  const problems = itemProblems(next, path);
  if (!problems.length) return void draft.replace(next);
  return problems
    .map((issue) => {
      const label = describePath(issue.path.split("."), next).pop();
      return issue.path === path || !label ? issue.message : `${label}: ${issue.message}`;
    })
    .join(" ");
};

/** Declares a list: only for type inference, it returns its argument. */
export const defineList = <N extends ListName>(spec: ListSpec<N>) => spec;


/** A page the table sits in, under other settings (LuCI's zones table). */
export type HostPage = {
  title: ReactNode;
  description?: ReactNode;
  before?: ReactNode;
  /** Settings below the table (the internet's, under its connections). */
  after?: ReactNode;
};

/** A copy of `items` with item `from` moved to `to`. */
const moved = <T,>(items: T[], from: number, to: number) => {
  const rest = items.filter((_, i) => i !== from);
  return [...rest.slice(0, to), items[from], ...rest.slice(to)];
};

/** Focus follows the moved item: its same button, else the other one (at an end, that one is off). */
const focusMoved = (row: string, label: string) =>
  requestAnimationFrame(() => {
    const buttons = [...document.querySelectorAll<HTMLButtonElement>(`[data-order-row="${CSS.escape(row)}"] button:not(:disabled)`)];
    (buttons.find((b) => b.dataset.order === label) ?? buttons[0])?.focus();
  });

/** Move up and down, in a row that opens when clicked: they move it, and only that. */
const OrderCell = ({ name, index, count }: { name: ListName; index: number; count: number }) => {
  const draft = useDraft();
  const move = (to: number) => draft.setPath(name, moved((getAt(draft.value, name) ?? []) as unknown[], index, to));
  const button = (to: number, label: string, Icon: typeof IconArrowUp) => (
    <ActionIcon
      variant="subtle"
      color="gray"
      size="sm"
      disabled={to < 0 || to >= count}
      data-order={label}
      aria-label={`${label}, from ${index + 1} of ${count}`}
      onClick={(e) => {
        e.stopPropagation();
        move(to);
        focusMoved(`${name}.${to}`, label);
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <Icon size={14} />
    </ActionIcon>
  );
  return (
    <Group gap={2} wrap="nowrap" data-order-row={`${name}.${index}`}>
      {button(index - 1, "Move up", IconArrowUp)}
      {button(index + 1, "Move down", IconArrowDown)}
    </Group>
  );
};

const ListTable = <N extends ListName>({
  list,
  base,
  page,
}: {
  list: ListSpec<N>;
  base: string;
  page?: HostPage;
}) => {
  const navigate = useNavigate();
  const items: unknown[] = useDraftValue(list.name) ?? [];
  const issues = useIssues();
  const hasErrors = (index: number) =>
    issues.some(
      (issue) =>
        issue.path === `${list.name}.${index}` || issue.path.startsWith(`${list.name}.${index}.`)
    );
  const add = (
    <Button
      variant="light"
      leftSection={<IconPlus size={16} />}
      // Nothing is added yet: the new item's page adds it, on confirm.
      onClick={() => navigate(`${base}/new`)}
    >
      {list.addLabel}
    </Button>
  );
  const columns: Column[] = list.reorderable
    ? [...list.columns, { header: "Order", width: 72, cell: (i) => <OrderCell name={list.name} index={i} count={items.length} /> }]
    : list.columns;
  const table = (
    <DataTable
      columns={columns}
      rowCount={items.length}
      rowKey={(index) => String(index)}
      onRowClick={(index) => navigate(`${base}/${index}`)}
      rowMarker={(index) =>
        hasErrors(index) && (
          <ThemeIcon size={18} radius="xl" color="red" variant="light">
            <IconAlertCircle size={14} />
          </ThemeIcon>
        )
      }
      empty={list.empty}
    />
  );
  return page ? (
    <SettingsPage title={page.title} description={page.description}>
      {page.before}
      <Stack gap={6}>
        <Group justify="space-between" px={4}>
          <Text fw={600} size="sm">
            {list.title}
          </Text>
          {add}
        </Group>
        {table}
      </Stack>
      {page.after}
    </SettingsPage>
  ) : (
    <SettingsPage
      title={list.title}
      description={list.description}
      actions={add}
    >
      {table}
    </SettingsPage>
  );
};

const ListItemPage = <N extends ListName>({
  list,
  index,
  base,
}: {
  list: ListSpec<N>;
  index: number;
  base: string;
}) => {
  const navigate = useNavigate();
  const item = useDerived((d) => getAt(d.value, `${list.name}.${index}`)) as Item<N>;
  const items = (useDerived((d) => getAt(d.value, list.name)) ?? []) as Item<N>[];
  const removable = !list.canRemove || list.canRemove(item, items);
  const back = () => navigate(base);
  // Same width and header position as the list: only the title grows a
  // step, "Networks / Home", whose first part leads back.
  return (
    <SettingsPage
      title={[
        { label: list.title, onClick: back },
        { label: list.itemTitle(index) },
      ]}
      actions={
        removable && (
          <RemoveButton
            path={`${list.name}.${index}`}
            remove={(intent) => {
              const items = (getAt(intent, list.name) ?? []) as unknown[];
              return list.onRemove
                ? list.onRemove(intent, index)
                : setAt(intent, list.name, items.filter((_, i) => i !== index));
            }}
            onRemoved={back}
          />
        )
      }
    >
      {list.editor(index)}
    </SettingsPage>
  );
};

/**
 * A new item's page. It edits a copy of the draft with the item appended,
 * through the same editor, so the item is checked against everything else
 * (a VLAN already taken, say); only Add puts it into the draft. Leaving, or
 * Cancel, adds nothing.
 */
const NewItemPage = <N extends ListName>({
  list,
  base,
}: {
  list: ListSpec<N>;
  base: string;
}) => {
  const navigate = useNavigate();
  const main = useDraft();
  // A list's spec never changes, so this hook is called on every render or on none.
  const newItem = list.useNewItem ? list.useNewItem() : list.newItem!;
  // Its own draft, over a copy with the item appended. Problems show only
  // once a field is edited, or Add is pressed: not on a blank form.
  const [{ copy, index, openedOn }] = useState(() => {
    const items = (getAt(main.value, list.name) ?? []) as Item<N>[];
    const value = setAt(main.value, list.name, [...items, newItem(items, main.value)]);
    return { copy: new Draft(main.value, value, false), index: items.length, openedOn: main.value };
  });
  // What only a hook knows (the router's ports) may arrive after the page
  // opened: the new item is made again, until anything on it is edited.
  const seeded = useRef(copy.value);
  const remade = (() => {
    const items = (getAt(main.value, list.name) ?? []) as Item<N>[];
    return newItem(items, main.value);
  })();
  useEffect(() => {
    if (copy.value !== seeded.current) return;
    const current = getAt(copy.value, `${list.name}.${index}`) as Partial<{ id: string }>;
    // Its id is picked at random: the first one stays.
    const again = current.id === undefined ? remade : { ...(remade as object), id: current.id };
    if (JSON.stringify(current) === JSON.stringify(again)) return;
    const next = setAt(copy.value, `${list.name}.${index}`, again);
    seeded.current = next;
    copy.replace(next);
  });
  const back = () => navigate(base);
  const add = () => {
    // The draft changed meanwhile (reverted, say): the new item onto it as it
    // is now, rather than the copy taken when the page opened.
    const items = (getAt(main.value, list.name) ?? []) as Item<N>[];
    const [source, at] =
      main.value === openedOn
        ? [copy.value, index]
        : [setAt(main.value, list.name, [...items, getAt(copy.value, `${list.name}.${index}`)]), items.length];
    // What adding implies (home networks reach it) first, so the check sees it.
    const next = list.onAdd ? list.onAdd(source, at) : source;
    if (itemProblems(next, `${list.name}.${at}`).length) {
      copy.reveal();
      return;
    }
    main.replace(next);
    back();
  };
  return (
    <DraftProvider draft={copy}>
      <SettingsPage
        title={[
          { label: list.title, onClick: back },
          { label: list.itemTitle(index) },
        ]}
        actions={
          <>
            <Button variant="default" onClick={back}>
              Cancel
            </Button>
            <Button onClick={add}>{list.addLabel}</Button>
          </>
        }
      >
        {list.editor(index)}
      </SettingsPage>
    </DraftProvider>
  );
};

/**
 * The list's table, or one item's page when the URL names an index (or
 * "new"). `sub` is that last part of the URL, when the list is nested in a
 * section (/firewall/zones/1); otherwise it is the route's own splat.
 */
export const ListPage = <N extends ListName>({
  list,
  sub: given,
  page,
  base: givenBase,
}: {
  list: ListSpec<N>;
  sub?: string;
  /** The table sits in this page, under its other settings. */
  page?: HostPage;
  /** Where the items live, when not under the table's own URL. */
  base?: string;
}) => {
  const items: unknown[] = useDraftValue(list.name) ?? [];
  const splat = useParams()["*"];
  const sub = given ?? splat ?? "";
  const { pathname } = useLocation();
  // The table's own URL: where its rows lead from, and items lead back to.
  const base =
    givenBase ??
    (sub ? pathname.slice(0, pathname.length - sub.length) : pathname).replace(
      /\/+$/,
      "",
    );
  const index = /^\d+$/.test(sub) ? Number(sub) : undefined;
  // A change saved elsewhere, merged in, can move the item shown or take it
  // away: the page goes with it, or back to the list, never on to another item.
  const navigate = useNavigate();
  const mergedOver = useDerived((d) => d.mergedOver);
  const seen = useRef(mergedOver);
  useEffect(() => {
    if (seen.current === mergedOver) return;
    seen.current = mergedOver;
    if (index === undefined || !mergedOver) return;
    const place = placeAfter((getAt(mergedOver, list.name) ?? []) as unknown[], items, index);
    if (place !== index) navigate(place === undefined ? base : `${base}/${place}`, { replace: true });
  });
  const props = { list, base };
  if (sub === "new") return list.newPage ? <>{list.newPage}</> : <NewItemPage {...props} />;
  return index !== undefined && index < items.length ? (
    // Keyed by item: going to another one starts its fields afresh (a switch's remembered value).
    <ListItemPage key={index} {...props} index={index} />
  ) : (
    <ListTable {...props} page={page} />
  );
};
