/** Home folders with made-up logs, for the tests of the built program. */
import { afterAll } from "bun:test";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { run } from "./compare.ts";
import { writeFiles } from "./example.ts";
import { filesOf } from "./files.ts";
import type { Kept } from "./made-up-databases.ts";
import type { LogFile, Step, Story } from "./made-up-logs.ts";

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
