import { AgentRecord } from "../../agent/records";

/** The records a verb's stdin holds: what the agent reads, read the same way (tests, the fake device). */
export const decodeRecords = (text: string): AgentRecord[] => {
  const all = text.split("\n");
  if (all[all.length - 2] !== "end") throw new Error("agent records: cut short (no end)");
  const records: AgentRecord[] = [];
  let at = 0;
  const take = (count: number) => {
    const body = all.slice(at, at + count).join("\n") + "\n";
    at += count;
    return body;
  };
  const value = (body: string) => body.slice(0, -1);
  while (all[at] !== "end") {
    const header = all[at++];
    const [kind, ...rest] = header.split(" ");
    const after = (n: number) => rest.slice(n).join(" ");
    switch (kind) {
      case "seed":
        records.push({ kind, path: after(1), content: take(Number(rest[0])) });
        break;
      case "remove":
      case "add":
      case "protocol":
      case "enable":
      case "disable":
        records.push({ kind, name: after(0) });
        break;
      case "commit":
        records.push({ kind, config: after(0) });
        break;
      case "restart":
        records.push(rest.length > 1 ? { kind, name: rest[0], config: after(1) } : { kind, name: rest[0] });
        break;
      case "batch":
        records.push({ kind, operations: value(take(Number(rest[0]))).split("\n") });
        break;
      case "set":
      case "add_list":
        records.push({ kind, key: after(1), value: value(take(Number(rest[0]))) });
        break;
      case "remove-file":
        records.push({ kind, path: after(0) });
        break;
      case "write": {
        const content = take(Number(rest[0]));
        const runAfter = Number(rest[1]) > 0 ? value(take(Number(rest[1]))) : undefined;
        records.push({ kind, mode: rest[2], path: after(3), content, ...(runAfter === undefined ? {} : { runAfter }) });
        break;
      }
      case "run":
        records.push({ kind, command: value(take(Number(rest[0]))) });
        break;
      default:
        throw new Error(`agent records: unknown kind ${JSON.stringify(kind)}`);
    }
  }
  return records;
};
