/** Home folders with made-up logs, for the tests of the built program. */
import { Database } from "bun:sqlite";
import { afterAll } from "bun:test";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { run } from "./compare.ts";
import { writeFiles } from "./example.ts";
import { filesOf } from "./made-up-databases.ts";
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
      for (const name of ["app", "session", "line", "time", "log", "open"])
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
  })();
  const bytes = db.serialize();
  db.close();
  return { path: `${OPENCODE}/opencode.db`, bytes };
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
