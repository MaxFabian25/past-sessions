/**
 * The forms that the rows of a database have: which fields there are in each kind of message or entry, and of which type.
 * With them, the made-up databases are compared with rows that the apps wrote themselves.
 */
import { Database } from "bun:sqlite";
import type { Step, Story } from "./made-up-logs.ts";
import { Any } from "./oracle.ts";

export type Forms = ReadonlyMap<string, ReadonlySet<string>>;

/** Where each value of `data` is, with its type. */
function* placesOf(
  data: unknown,
  at = "",
  isChoice: (name: string) => boolean = () => false,
): Generator<string> {
  if (Array.isArray(data)) {
    yield `${at}[]`;
    for (const one of data) yield* placesOf(one, `${at}[]`, isChoice);
  } else if (typeof data === "object" && data !== null)
    for (const [name, one] of Object.entries(data)) {
      // These have IDs in place of names.
      const last = /(answers|ById)$/.test(at) ? "*" : name;
      yield* placesOf(one, at === "" ? last : `${at}.${last}`, isChoice);
    }
  else {
    yield `${at}: ${data === null ? "null" : typeof data}`;
    if (typeof data === "string" && isChoice(at)) yield `${at}: ${data}`;
  }
}

/** The fields of an entry that nothing here reads. */
const UNREAD = /^(nodeId|providerTurnId|nativeItemRef|parentItemId|title)\b/;

/** The fields of T3 Code that have one of a few words. */
const CHOICES =
  /(^|\.)(status|operation|outcome|createdBy|creationSource|inputIntent|origin|toolNonExecutionKind|relationshipToParent)$/;

/** Where each value of a row of T3 Code is, with its type, and for some with the word that it has. */
export const placesInThread = (data: unknown) =>
  [...placesOf(data, "", (name) => CHOICES.test(name))].filter(
    (place) => !UNREAD.test(place),
  );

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

/** The tables of T3 Code whose data matters here, and what makes a kind of row in each. */
export const THREADS = "orchestration_v2_projection_";
export const TABLES: Readonly<Record<string, (data: Any) => string>> = {
  threads: () => "thread",
  provider_threads: (data) => `session of ${data.get("driver").text}`,
  run_attempts: () => "attempt",
  subagents: (data) =>
    `subagent of ${data.get("driver").text}, ${data.get("origin").text}`,
};

export const dataOf = (text: string) => new Any(JSON.parse(text));

/** The app of each session that T3 Code has. */
export const appsIn = (db: Database): ReadonlyMap<string, string> =>
  new Map(
    db
      .query<{ id: string; app: string }, []>(
        `SELECT provider_thread_id id, json_extract(payload_json, '$.driver') app FROM ${THREADS}provider_threads`,
      )
      .all()
      .map(({ id, app }) => [id, app]),
  );

export const kindOf = (type: string, app: string | undefined) =>
  `${type} of ${app ?? "none"}`;

/** The forms that the rows in a database of T3 Code have, of each kind of row or entry. */
export function threadFormsIn(file: string): Forms {
  const db = new Database(file);
  const out = new Map<string, Set<string>>();
  const add = (kind: string, data: unknown) => {
    const places = out.get(kind) ?? new Set();
    for (const place of placesInThread(data)) places.add(place);
    out.set(kind, places);
  };
  for (const [table, kind] of Object.entries(TABLES))
    for (const { data } of db
      .query<{ data: string }, []>(
        `SELECT payload_json data FROM ${THREADS}${table}`,
      )
      .all()) {
      const all = dataOf(data);
      add(kind(all), all.value);
    }
  const apps = appsIn(db);
  for (const { type, part, data } of db
    .query<{ type: string; part: string; data: string }, []>(
      `SELECT type, provider_thread_id part, payload_json data FROM ${THREADS}turn_items`,
    )
    .all())
    add(kindOf(type, apps.get(part)), dataOf(data).value);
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

/** Threads of T3 Code with one step of each kind, for each app, with a session of its own and as a subagent of that app. */
export const EVERY_THREAD: ReadonlyArray<Story> = (
  ["claude", "codex", "antigravity", "opencode", "cursor"] as const
).flatMap((agent, a) =>
  [false, true].flatMap((native) =>
    [0, 1, 2, 3, 4, 5].map((n): Story => {
      const number = `${String(a)}${native ? "1" : "0"}${String(n)}`;
      return {
        app: agent === "cursor" ? "codex" : agent,
        id: `${number}d1f8a-4b0e-4c55-9d0a-2f6f7c1e52d0`,
        folder: n % 2 === 0 ? "/home/ada/web" : "/home/ada/web/pool",
        start: "2026-12-01T10:00:00.000Z",
        // The app's own rows come between these, others in each thread.
        steps: [{ plans: "Small pools" }, ...EVERY, ...EVERY.slice(0, n)],
        t3: {
          thread: `thread-${"x".repeat(n)}${number}`,
          title: "Pool",
          gone: true,
          ...(agent === "cursor" ? { agent } : {}),
          ...(native ? { native, parent: "thread-000" } : {}),
          ...(n === 5 && !native ? { far: true, unnamed: true } : {}),
          ...(n === 4 && !native
            ? { imported: { by: "migration:v1", steps: EVERY } }
            : {}),
        },
      };
    }),
  ),
);
