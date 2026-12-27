/** Home folders with made-up logs, for the tests of the built program. */
import { Database } from "bun:sqlite";
import { afterAll } from "bun:test";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { run } from "./compare.ts";
import { writeFiles } from "./example.ts";
import { filesOf } from "./files.ts";
import type { Kept } from "./made-up-databases.ts";
import type { LogFile, Step, Story } from "./made-up-logs.ts";
import { OPENCODE } from "./oracle.ts";

export const ID = "7c1e52d0-4b0e-4c55-9d0a-2f6f3d1f8a11";
export const story = (
  steps: ReadonlyArray<Step>,
  more: Partial<Story> = {},
): Story => ({
  app: "claude",
  id: ID,
  folder: "/home/ada/web",
  title: "Pool",
  start: "2026-12-01T10:00:00.000Z",
  steps,
  ...more,
});

export const last = (text: string) => text.trimEnd().split("\n").at(-1);

/** The objects that `show --json` prints, without the fields that every line of a session has. */
export const shown = (home: string, ...args: ReadonlyArray<string>) =>
  run(home, ["show", ...args, "--json"])
    .stdout.trim()
    .split("\n")
    .map((line) => {
      const value: unknown = JSON.parse(line);
      const fields = new Map<string, unknown>(
        typeof value === "object" && value !== null
          ? Object.entries(value)
          : [],
      );
      for (const name of [
        "app",
        "session",
        "thread",
        "line",
        "time",
        "log",
        "open",
        "link",
      ])
        fields.delete(name);
      return Object.fromEntries(fields);
    });

/** Rows that OpenCode wrote, as the scripts save them, with the statements for their tables. */
export interface Recorded {
  readonly tables: ReadonlyArray<string>;
  readonly rows: Readonly<
    Record<
      string,
      ReadonlyArray<Readonly<Record<string, string | number | null>>>
    >
  >;
}

/** What a recording of a takeover has: all rows from before, and those that are new or other after. */
export interface Taken {
  readonly before: Recorded;
  readonly after: Recorded;
}

/** `rows` with each run of a letter in full, which the recording has as «x*300». */
const inFull = (rows: Recorded["rows"]): Recorded["rows"] =>
  Object.fromEntries(
    Object.entries(rows).map(([table, all]) => [
      table,
      all.map((row) =>
        Object.fromEntries(
          Object.entries(row).map(([name, value]) => [
            name,
            typeof value === "string"
              ? value.replaceAll(
                  /«([a-z])\*(\d+)»/g,
                  (_, letter: string, count: string) =>
                    letter.repeat(Number(count)),
                )
              : value,
          ]),
        ),
      ),
    ]),
  );

/** All rows from before a takeover, and all from after it. */
export function bothOf({ before, after }: Taken): Taken {
  const old = inFull(before.rows);
  const rows = Object.entries(inFull(after.rows)).map(([table, news]) => {
    const ids = new Set(news.map((row) => row["id"]));
    const kept = old[table]?.filter((row) => !ids.has(row["id"])) ?? [];
    return [table, [...kept, ...news]] as const;
  });
  return {
    before: { tables: before.tables, rows: old },
    after: { tables: after.tables, rows: Object.fromEntries(rows) },
  };
}

/** The bytes of a database with these rows. */
export function recorded({ tables, rows }: Recorded): LogFile {
  const db = new Database(":memory:");
  db.transaction(() => {
    // Columns that the recording leaves out have to stay empty here.
    for (const sql of tables)
      db.run(
        sql
          .replaceAll(/ NOT NULL/g, "")
          .replaceAll(/,\s*CONSTRAINT [`"]fk_.*/g, ""),
      );
    for (const [table, all] of Object.entries(rows))
      for (const row of all)
        db.query(
          `INSERT INTO ${table} (${Object.keys(row).join(",")}) VALUES (${Object.keys(
            row,
          )
            .map(() => "?")
            .join(",")})`,
        ).run(...Object.values(row));
    // The recordings don't say when version 1 wrote a part. In an import, that is right after its message.
    if (tables.some((sql) => /^CREATE TABLE [`"]?part\b/.test(sql)))
      db.run(
        "UPDATE part SET time_created = (SELECT time_updated FROM message WHERE id = message_id)",
      );
  })();
  const bytes = db.serialize();
  db.close();
  return { path: `${OPENCODE}/opencode.db`, bytes };
}

/** Damages a database: the last row of a table gets another number, so that its indexes lead to no row. */
export function misnumbered(file: string, table: string): void {
  const { bytes, start } = lastPage(file, table);
  const cells = bytes.readUInt16BE(start + 3);
  let at = start + bytes.readUInt16BE(start + 8 + 2 * (cells - 1));
  // The length of the row comes first, and each of its bytes but the last one is above 127.
  while ((bytes[at] ?? 0) > 127) at += 1;
  bytes.writeUInt8((bytes[at + 1] ?? 0) + 1, at + 1);
  fs.writeFileSync(file, bytes);
}

/** Puts zeros into the last page of a table, as when a disk lost it. Without the first one, nothing leads to any row. */
export function emptied(
  file: string,
  table: string,
  which: "first" | "last" = "last",
): void {
  const { bytes, start, first, size } = lastPage(file, table);
  const from = which === "first" ? first : start;
  bytes.fill(0, from, from + size);
  fs.writeFileSync(file, bytes);
}

/**
 * Gives the last message of a thread another type in the table with this name, and leaves the indexes as they were. `where`
 * finds the message.
 */
export function mistyped(file: string, table: string, where: string): void {
  const [type, other] = ["user_message", "user_messagf"];
  const db = new Database(file);
  // The other type comes right after the first one in the order of an index, so the place of the entry stays right.
  db.run(`UPDATE ${table} SET type = '${other}' WHERE ${where}`);
  const [size = 0] = db.query("PRAGMA page_size").values().flat().map(Number);
  db.run("PRAGMA journal_mode = DELETE");
  db.close();
  const bytes = fs.readFileSync(file);
  let changed = 0;
  for (
    let at = bytes.indexOf(other);
    at >= 0;
    at = bytes.indexOf(other, at + 1)
  ) {
    // A page of an index starts with a 2 or a 10.
    if (![2, 10].includes(bytes[at - (at % size)] ?? 0)) continue;
    bytes.write(type, at);
    changed += 1;
  }
  if (changed === 0) throw new Error(`No index of ${table} has the type`);
  fs.writeFileSync(file, bytes);
}

/** The file of a database, and where in it the first and the last page of a table start. */
function lastPage(file: string, table: string) {
  const db = new Database(file);
  const numberIn = (sql: string, ...of: ReadonlyArray<string>) =>
    Number(db.query(sql).values(...of)[0]?.[0]);
  const size = numberIn("PRAGMA page_size");
  let page = numberIn(
    "SELECT rootpage FROM sqlite_schema WHERE name = ?",
    table,
  );
  db.run("PRAGMA journal_mode = DELETE");
  db.close();
  const bytes = fs.readFileSync(file);
  const start = () => (page - 1) * size;
  const first = start();
  // An inner page of a table has the number of the last page below it in its head.
  while (bytes[start()] === 5) page = bytes.readUInt32BE(start() + 8);
  return { bytes, start: start(), first, size };
}

/** How many bytes a value has in a row, by its type. */
const lengthOf = (type: number) =>
  type >= 12
    ? Math.floor((type - 12) / 2)
    : ([0, 1, 2, 3, 4, 6, 8, 8, 0, 0][type] ?? 0);

/**
 * Damages one entry of an index: of those whose first column is `key`, the one with the number `nth`. It leads to no row
 * then, or it is `smaller` than the entries before it.
 */
export function misfiled(
  file: string,
  index: string,
  key: string,
  { nth, smaller = false }: { nth: number; smaller?: boolean },
): void {
  const db = new Database(file);
  const [size = 0] = db.query("PRAGMA page_size").values().flat().map(Number);
  const [root = 0] = db
    .query("SELECT rootpage FROM sqlite_schema WHERE name = ?")
    .values(index)
    .flat()
    .map(Number);
  db.run("PRAGMA journal_mode = DELETE");
  db.close();
  const bytes = fs.readFileSync(file);
  /** A number in as few bytes as possible, and the place after it. */
  const numberAt = (from: number): readonly [number, number] => {
    let value = 0;
    for (let at = from; ; at++) {
      const byte = bytes.readUInt8(at);
      value = value * 128 + (byte % 128);
      if (byte < 128) return [value, at + 1];
    }
  };
  const entries: Array<{ first: number; row: number; length: number }> = [];
  const look = (page: number) => {
    const start = (page - 1) * size;
    const isInner = bytes[start] === 2;
    for (let k = 0; k < bytes.readUInt16BE(start + 3); k++) {
      let at = start + bytes.readUInt16BE(start + (isInner ? 12 : 8) + 2 * k);
      if (isInner) {
        look(bytes.readUInt32BE(at));
        at += 4;
      }
      const [, head] = numberAt(at);
      const [length, types] = numberAt(head);
      const first = head + length;
      const lengths: Array<number> = [];
      for (let next = types; next < first;) {
        const [type, end] = numberAt(next);
        lengths.push(lengthOf(type));
        next = end;
      }
      if (bytes.toString("utf8", first, first + (lengths[0] ?? 0)) !== key)
        continue;
      // The number of the row comes last.
      const last = lengths.pop() ?? 0;
      const row = lengths.reduce((sum, n) => sum + n, first);
      entries.push({ first, row, length: last });
    }
    if (isInner) look(bytes.readUInt32BE(start + 8));
  };
  look(root);
  const entry = entries.at(nth);
  if (entry === undefined || (!smaller && entry.length === 0))
    throw new Error(`No entry of ${index} to damage`);
  bytes.writeUInt8(smaller ? 33 : 127, smaller ? entry.first : entry.row);
  fs.writeFileSync(file, bytes);
}

/** Makes home folders, which are gone after the last test of the file. */
export function homes() {
  const root = fs.mkdtempSync(path.join(tmpdir(), "past-test-"));
  let count = 0;
  // The tests leave thousands of small files.
  afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true });
  }, 60_000);
  const homeWith = (files: ReadonlyArray<LogFile>): string => {
    count += 1;
    const home = path.join(root, String(count));
    fs.mkdirSync(home);
    writeFiles(home, files);
    return home;
  };
  return {
    root,
    homeWith,
    homeOf: (...stories: ReadonlyArray<Story>) => homeWith(filesOf(stories)),
    homeKept: (kept: Kept, ...stories: ReadonlyArray<Story>) =>
      homeWith(filesOf(stories, kept)),
  };
}
