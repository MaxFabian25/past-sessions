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
  // An inner page of a table has the number of the last page below it in its head.
  while (bytes[start()] === 5) page = bytes.readUInt32BE(start() + 8);
  const cells = bytes.readUInt16BE(start() + 3);
  let at = start() + bytes.readUInt16BE(start() + 8 + 2 * (cells - 1));
  // The length of the row comes first, and each of its bytes but the last one is above 127.
  while ((bytes[at] ?? 0) > 127) at += 1;
  bytes.writeUInt8((bytes[at + 1] ?? 0) + 1, at + 1);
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
