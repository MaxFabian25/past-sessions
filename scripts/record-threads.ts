/**
 * Notes which forms of the made-up threads in `tests/made-up-threads.ts` the real database of T3 Code has, too:
 *
 *     bun scripts/record-threads.ts [HOME] [SECONDS]
 *
 * It adds to `tests/t3-forms.json`, so that runs on several computers make one list. It opens the database for reading only
 * and looks at rows that it takes by chance, until the time is up. What it writes and prints are names of fields that the
 * made-up rows have as well, with their types, and counts. Nothing else of the database gets out.
 */
import { Database } from "bun:sqlite";
import * as fs from "node:fs";
import { homedir, tmpdir } from "node:os";
import * as path from "node:path";
import { Clock, Console, Effect, Random } from "effect";
import { writeFiles } from "../tests/example.ts";
import {
  appsIn,
  dataOf,
  EVERY_THREAD,
  kindOf,
  placesInThread,
  TABLES,
  THREADS,
  threadFormsIn,
} from "../tests/forms.ts";
import type { Forms } from "../tests/forms.ts";
import { filesOf } from "../tests/files.ts";
import before from "../tests/t3-forms.json";

const FILE = path.join(import.meta.dir, "../tests/t3-forms.json");
const DATABASE = ".t3/userdata/statev2.sqlite";

/** What was seen of one kind of row. */
interface Seen {
  readonly rows: number;
  readonly places: ReadonlyArray<string>;
}

const seen = new Map<string, Seen>(Object.entries(before));

/** Notes the forms of a row that the made-up ones have, too. */
function note(made: Forms, kind: string, text: string): void {
  const known = made.get(kind);
  if (known === undefined) return;
  const { rows, places } = seen.get(kind) ?? { rows: 0, places: [] };
  const all = new Set(places);
  for (const place of placesInThread(dataOf(text).value))
    if (known.has(place)) all.add(place);
  seen.set(kind, { rows: rows + 1, places: [...all].toSorted() });
}

const lacking = (made: Forms, kind: string) => {
  const places = new Set(seen.get(kind)?.places);
  return [...(made.get(kind) ?? [])].filter((place) => !places.has(place));
};

const program = Effect.gen(function* () {
  const [from = homedir(), seconds = "25"] = process.argv.slice(2);
  const end = (yield* Clock.currentTimeMillis) + Number(seconds) * 1000;
  const home = fs.mkdtempSync(path.join(tmpdir(), "past-forms-"));
  writeFiles(home, filesOf(EVERY_THREAD));
  const made = threadFormsIn(path.join(home, DATABASE));
  fs.rmSync(home, { recursive: true, force: true });
  const db = new Database(path.join(from, DATABASE), { readonly: true });
  db.run("PRAGMA query_only = 1");
  const isOver = Effect.map(Clock.currentTimeMillis, (now) => now > end);
  for (const [table, kind] of Object.entries(TABLES)) {
    const most =
      db
        .query<{ n: number }, []>(`SELECT max(rowid) n FROM ${THREADS}${table}`)
        .get()?.n ?? 0;
    const row = db.query<{ data: string }, [number]>(
      `SELECT payload_json data FROM ${THREADS}${table} WHERE rowid = ?`,
    );
    for (let i = 0; i < 400 && !(yield* isOver); i++) {
      const data = row.get(1 + Math.floor((yield* Random.next) * most))?.data;
      if (data !== undefined) note(made, kind(dataOf(data)), data);
    }
  }
  const apps = appsIn(db);
  const threads = new Map<string, Array<string>>();
  for (const { id, app } of db
    .query<{ id: string; app: string | null }, []>(
      `SELECT t.thread_id id, json_extract(s.payload_json, '$.driver') app
       FROM ${THREADS}threads t LEFT JOIN ${THREADS}provider_threads s ON s.thread_id = t.thread_id`,
    )
    .all())
    threads.set(app ?? "", [...(threads.get(app ?? "") ?? []), id]);
  const entries = db.query<
    { part: string; data: string },
    [string, string, number]
  >(
    `SELECT provider_thread_id part, payload_json data FROM ${THREADS}turn_items WHERE thread_id = ? AND type = ? LIMIT 5 OFFSET ?`,
  );
  // Each app gets the same time, because some have only a few threads.
  for (let i = 0; threads.size > 0 && !(yield* isOver); i++) {
    const some = [...threads.values()][i % threads.size] ?? [];
    // The kinds that still lack something come first.
    const types = new Set(
      [...made.keys()]
        .filter((kind) => lacking(made, kind).length > 0)
        .map((kind) => kind.split(" of ")[0] ?? ""),
    );
    const id = some[Math.floor((yield* Random.next) * some.length)];
    for (const type of types)
      for (const { part, data } of entries.all(
        id ?? "",
        type,
        // Some forms come only late in a thread.
        Math.floor((yield* Random.next) ** 3 * 60),
      ))
        note(made, kindOf(type, apps.get(part)), data);
  }
  db.close();
  const all = [...seen].toSorted(([a], [b]) => (a < b ? -1 : 1));
  fs.writeFileSync(FILE, JSON.stringify(Object.fromEntries(all)));
  for (const kind of [...made.keys()].toSorted()) {
    const rows = seen.get(kind)?.rows ?? 0;
    const left = lacking(made, kind);
    yield* Console.log(
      `${kind}: ${String(rows)} rows, ${left.length === 0 ? "all forms seen" : `not seen: ${left.join(", ")}`}`,
    );
  }
});

await Effect.runPromise(program);
