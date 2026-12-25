/**
 * The forms that the rows of a database have: which fields there are in each kind of message or entry, and of which type.
 * With them, the made-up databases are compared with rows that the apps wrote themselves.
 */
import { Database } from "bun:sqlite";
import type { Step } from "./made-up-logs.ts";
import { Any } from "./oracle.ts";

export type Forms = ReadonlyMap<string, ReadonlySet<string>>;

/** Where each value of `data` is, with its type. */
function* placesOf(data: unknown, at = ""): Generator<string> {
  if (Array.isArray(data)) {
    yield `${at}[]`;
    for (const one of data) yield* placesOf(one, `${at}[]`);
  } else if (typeof data === "object" && data !== null)
    for (const [name, one] of Object.entries(data))
      yield* placesOf(one, at === "" ? name : `${at}.${name}`);
  else yield `${at}: ${data === null ? "null" : typeof data}`;
}

/** The forms that the messages in a database have: each place in each kind of message or part. */
export function formsIn(file: string): Forms {
  const db = new Database(file);
  const out = new Map<string, Set<string>>();
  const add = (kind: string, data: unknown) => {
    const places = out.get(kind) ?? new Set();
    for (const place of placesOf(data)) places.add(place);
    out.set(kind, places);
  };
  const addPart = (version: string, part: Any) => {
    const type = part.get("type").text;
    const tool = part.get("name").text || part.get("tool").text;
    add(
      type === "tool"
        ? `${version} ${tool} ${part.get("state").get("status").text}`
        : `${version} ${type}`,
      part.value,
    );
  };
  const rowsOf = (table: string) =>
    db.query("SELECT 1 FROM sqlite_schema WHERE name = ?").get(table) === null
      ? []
      : db
          .query<{ data: string; type?: string }, []>(`SELECT * FROM ${table}`)
          .all()
          .map(({ data, type = "" }) => ({
            type,
            data: new Any(JSON.parse(data)),
          }));
  for (const { data } of rowsOf("message"))
    add(`1 message of ${data.get("role").text}`, data.value);
  for (const { data } of rowsOf("part")) addPart("1", data);
  for (const { data } of rowsOf("session_part")) addPart("2", data);
  for (const { type, data } of rowsOf("session_message")) {
    for (const part of data.get("content").list) addPart("2", part);
    const own = data.fields.filter(([name]) => name !== "content");
    add(
      `2 message ${type}`,
      Object.fromEntries(own.map(([name, one]) => [name, one.value])),
    );
  }
  db.close();
  return out;
}

/** One step of each kind. */
export const EVERY: ReadonlyArray<Step> = [
  { you: "Fix the pool" },
  { you: ["the pool", "in a picture"] },
  { agent: "Done" },
  { thinks: "The pool is small" },
  { run: "bun test", prints: "1 fail", complains: "late", exit: 1 },
  { run: "ls", prints: "", exit: 0 },
  { run: "sleep 9", prints: "a" },
  { run: "bun dev", prints: "up", background: true },
  { run: "bun a", prints: "a", exit: 1, later: true },
  { run: "rm a", prints: "", refused: "person" },
  { run: "rm b", prints: "Keep it", refused: "person" },
  { run: "rm c", prints: "", refused: "rule" },
  { run: "rm d", prints: "", refused: "hook" },
  { run: "rm e", prints: "", refused: "app" },
  { byHand: "ls", prints: "a pool" },
  { edits: "/home/ada/web/a.ts" },
  { edits: "/home/ada/web/a.ts", fails: true },
  { edits: "/home/ada/web/a.ts", renamed: "/home/ada/web/b.ts" },
  { writes: "/home/ada/web/c.ts" },
  { writes: "/home/ada/web/c.ts", adds: true },
  { deletes: "/home/ada/web/d.ts" },
  { reads: "/home/ada/web/a.ts" },
  { views: "/home/ada/a.png" },
  { views: "/home/ada/a.png", fails: true },
  { asks: "How big?", options: [["Small"]], answer: "Small" },
  { asks: "How big?", options: [["Small"]] },
  { sends: "Look at the pool", receiver: "ses_2" },
  { hears: "The pool is fine", sender: "ses_2" },
];
