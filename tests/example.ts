/** The made-up home folder behind the examples in the README. `bun tests/example.ts FOLDER` writes it. */
import * as fs from "node:fs";
import * as path from "node:path";
import { Console, Effect } from "effect";
import { render } from "./made-up-logs.ts";
import type { LogFile, Story } from "./made-up-logs.ts";

/** The sessions of someone whose projects are in `base`. */
export const example = (base: string): ReadonlyArray<Story> => {
  const API = `${base}/payments-api`;
  const SITE = `${base}/website`;
  return [
    {
      app: "claude",
      id: "7c1e52d0-4b0e-4c55-9d0a-2f6f3d1f8a11",
      folder: API,
      title: "Keep the connection pool small",
      start: "2026-11-18T09:02:11.000Z",
      steps: [
        { you: "Why does the connection pool run dry at 20 clients?" },
        { reads: `${API}/src/pool.ts` },
        {
          run: "bun test pool",
          prints: "2 pass\n1 fail\ntimed out waiting for a client",
          exit: 1,
        },
        { edits: `${API}/src/pool.ts` },
        { run: "bun test pool", prints: "3 pass\n0 fail", exit: 0 },
        {
          agent:
            "Fixed. A failed query never gave its client back. We keep the connection pool at 20 and let requests wait in a queue, because the database allows 100 connections and five copies of the service share them.",
        },
        { you: "Good. Write that down in the docs." },
        { writes: `${API}/docs/pool.md` },
        { agent: "I wrote it down in docs/pool.md." },
      ],
    },
    {
      app: "codex",
      id: "01a19c3e-77aa-7d10-8f52-6b1d0c9e4f20",
      folder: API,
      start: "2026-12-02T14:40:00.000Z",
      compressed: true,
      steps: [
        { you: "Release version 2.4 to staging." },
        {
          run: "bun run deploy --to staging",
          prints: "error: migration 0042 failed",
          exit: 1,
        },
        { edits: `${API}/migrations/0042.sql` },
        { run: "bun run deploy --to staging", prints: "deployed 2.4", exit: 0 },
        {
          agent:
            "Version 2.4 is on staging. Migration 0042 first failed, because the column already existed.",
        },
      ],
    },
    {
      app: "claude",
      id: "e4b7a0c2-91d3-4f7e-a6c8-0d5b2e3f4a55",
      folder: SITE,
      title: "New price page",
      start: "2026-12-10T08:15:30.000Z",
      steps: [
        { you: "Add a price page with three plans." },
        { writes: `${SITE}/src/prices.html` },
        { run: "bun run build", prints: "built 14 pages", exit: 0 },
        { agent: "The price page has three plans, and the build passes." },
      ],
    },
    {
      app: "codex",
      id: "01a1b8f0-2c4d-7e31-9a77-5e6f7a8b9c10",
      folder: API,
      start: "2026-12-14T16:05:00.000Z",
      steps: [
        { you: "The connection pool warning is back. Look at src/pool.ts." },
        { reads: `${API}/src/pool.ts` },
        { run: "rg -n 'max:' src/pool.ts", prints: "12:  max: 20,", exit: 0 },
        {
          agent:
            "The connection pool is still at 20. The warning comes from the new report job, which opens its own connections.",
        },
      ],
    },
  ];
};

export function writeFiles(home: string, files: ReadonlyArray<LogFile>): void {
  for (const file of files) {
    const to = path.join(home, file.path);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, file.bytes);
  }
}

if (import.meta.main) {
  const home = process.argv[2];
  if (home === undefined) process.exitCode = 1;
  await Effect.runPromise(
    home === undefined
      ? Console.error("usage: bun tests/example.ts FOLDER")
      : Effect.sync(() => {
          writeFiles(
            home,
            example("/home/ada").map((story) => render(story)),
          );
        }),
  );
}
