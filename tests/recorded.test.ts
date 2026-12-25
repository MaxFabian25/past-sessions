/**
 * Checks the built program on rows that OpenCode itself wrote, and the made-up databases against the forms of those rows.
 * `scripts/record-opencode.ts` made the rows, and says everything that happened there.
 */
import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { compare, run } from "./compare.ts";
import { homes, last, shown } from "./homes.ts";
import { OPENCODE, readAll } from "./oracle.ts";
import recorded from "./opencode-rows.json";

const { root, homeWith } = homes();
const FILE = `${OPENCODE}/opencode.db`;

type Rows = Readonly<
  Record<
    string,
    ReadonlyArray<Readonly<Record<string, string | number | null>>>
  >
>;
const ROWS: Rows = recorded.rows;
/** Columns that the recording leaves out have to stay empty here. */
const TABLES = recorded.tables.map((sql) =>
  sql.replaceAll(/ NOT NULL/g, "").replaceAll(/,\s*CONSTRAINT `fk_.*/g, ""),
);

const home = homeWith([]);
fs.mkdirSync(path.join(home, OPENCODE), { recursive: true });
{
  const db = new Database(path.join(home, FILE), { create: true });
  db.transaction(() => {
    for (const sql of TABLES) db.run(sql);
    for (const [table, rows] of Object.entries(ROWS))
      for (const row of rows)
        db.query(
          `INSERT INTO ${table} (${Object.keys(row).join(",")}) VALUES (${Object.keys(
            row,
          )
            .map(() => "?")
            .join(",")})`,
        ).run(...Object.values(row));
  })();
  db.close();
}

/** What the program shows of the session with this title. */
const all = (title: string) => {
  const id = ROWS["session_v2"]?.find((row) => row["title"] === title)?.["id"];
  return shown(home, String(id), "--output").map((entry) =>
    Object.fromEntries(
      Object.entries(entry).filter(
        ([name]) => name !== "project" && name !== "title",
      ),
    ),
  );
};
const you = (text: string) => ({ role: "you", text });
const agent = (text: string) => ({ role: "agent", text });
const file = (name: string, how: string) => ({ file: name, how });

describe("rows that OpenCode wrote", () => {
  test("a patch of version 2 has the old name of a renamed file", () => {
    expect(all("Patches")).toEqual([
      you("Rename old.ts"),
      file("old.ts", "changed"),
      file("moved/new.ts", "created"),
      file("gone.ts", "deleted"),
      file("fresh.ts", "created"),
      file("same.ts", "changed"),
      agent("Patched"),
    ]);
    expect(last(run(home, ["touched", "old.ts"]).stdout)).toBe(
      "1 match in 1 of 6 sessions.",
    );
  });

  test("the tools of version 2 for files, and a program", () => {
    expect(all("Edits")).toEqual([
      you("Make made.ts"),
      file("made.ts", "created"),
      file("made.ts", "read"),
      file("made.ts", "changed"),
      file("made.ts", "changed"),
      // The app doesn't note how a command in a program ended.
      { command: "echo inside; exit 2", result: "ended" },
      file("made.ts", "read"),
      agent("Edited"),
    ]);
  });

  test("how the commands of version 2 ended", () => {
    const refused = (command: string, output: string) => ({
      command,
      result: "refused",
      output,
    });
    expect(all("Commands")).toEqual([
      you("Run gamma"),
      {
        command: "echo gamma; exit 4",
        result: "failed",
        exit: 4,
        output: "gamma\n",
      },
      { command: "kill -9 $$", result: "failed" },
      { command: "true", result: "ok", exit: 0 },
      {
        command: String.raw`printf 'gamma\n\nExit code: 0 is what I print'`,
        result: "ok",
        exit: 0,
        output: "gamma\n\nExit code: 0 is what I print",
      },
      // Its last paragraph starts like the app's own.
      {
        command: String.raw`printf 'late 🚀\n\nExit code: gamma-tail'; exit 5`,
        result: "failed",
        exit: 5,
        output: "late 🚀\n\nExit code: gamma-tail",
      },
      refused("dd if=gamma", "Permission denied: shell"),
      agent("Ran them"),
      agent("Done"),
      you("Clean up"),
      you("gamma-no: keep that file"),
      refused("rm gamma.txt", "gamma-no: keep that file"),
      agent("I leave it"),
      you("Clean up"),
      refused("rm gamma.txt", "The user declined this tool call"),
      you("Ask me"),
      agent("How big?\n- Small: one file\n- Large: all"),
      you("Small, or so"),
      agent("Done"),
      {
        command: "echo by hand; exit 1",
        result: "failed",
        exit: 1,
        output: "by hand\n",
      },
      you("Wait for it"),
      {
        command: "echo gamma-stop; sleep 30",
        result: "ended",
        output: "gamma-stop",
      },
    ]);
  });

  test("a copy counts when the first session took the message back", () => {
    expect(all("First")).toEqual([you("alpha one"), agent("Done")]);
    expect(all("First (fork #1)")).toEqual([
      you("alpha one"),
      agent("Done"),
      you("alpha two"),
      agent("Done"),
      {
        command: "echo alpha-shell",
        result: "ok",
        exit: 0,
        output: "alpha-shell\n",
      },
      you("alpha three"),
      agent("Done"),
    ]);
    // `alpha one` is in both, and counts once.
    expect(last(run(home, ["said", "alpha"]).stdout)).toBe(
      "3 matches in 2 of 6 sessions.",
    );
    expect(last(run(home, ["ran", "alpha-shell"]).stdout)).toBe(
      "1 match in 1 of 6 sessions.",
    );
  });

  test("a session of version 1 that version 2 took over, and that version 1 went on with", () => {
    const at = "/home/ada/web/";
    expect(all("From version 1")).toEqual([
      you("Look at beta"),
      {
        command: "echo beta; exit 3",
        result: "failed",
        exit: 3,
        output: "beta\n",
      },
      file(`${at}new.ts`, "created"),
      file(`${at}new.ts`, "read"),
      file(`${at}new.ts`, "changed"),
      { command: "sleep 5", result: "failed" },
      agent("I am done with beta"),
      { command: "echo by hand", result: "ended", output: "by hand\n" },
      you("Rename it"),
      file(`${at}new.ts`, "changed"),
      file(`${at}beta/moved.ts`, "created"),
      agent("Renamed it"),
      you("Clean up"),
      you("beta-no: keep that log"),
      {
        command: "rm beta.log",
        result: "refused",
        output:
          "The user rejected permission to use this specific tool call with the following feedback: beta-no: keep that log",
      },
      agent("Done"),
      you("delta in version 1 again"),
      agent("Done"),
    ]);
  });

  test("the same session in the tables of version 1 alone", () => {
    const before = path.join(root, "version-1");
    fs.mkdirSync(path.join(before, OPENCODE), { recursive: true });
    fs.copyFileSync(path.join(home, FILE), path.join(before, FILE));
    const db = new Database(path.join(before, FILE));
    for (const name of ["session_v2", "session_message", "session_part", "kv"])
      db.run(`DROP TABLE ${name}`);
    db.close();
    const id = String(ROWS["session"]?.[0]?.["id"]);
    // Version 2 has the same words, so nothing is lost or new. A summary of what came before is left out.
    const [one, two] = [before, home].map((place) =>
      shown(place, id, "--output"),
    );
    expect(one).toEqual(two ?? []);
    expect(run(before, ["said", "What came before"]).exitCode).toBe(1);
  });

  test("the second reader finds the same", () => {
    const sessions = readAll(home);
    let matches = 0;
    for (const q of [
      ...["alpha", "beta", "gamma", "delta", "done", "e", "\n"].map((text) => ({
        said: [text],
      })),
      ...["echo", "rm", "gamma", "e"].map((text) => ({ ran: [text] })),
      ...["code", "beta", "no: keep", "\n"].map((text) => ({
        ran: [text],
        output: true,
      })),
      { ran: [], failed: true },
      ...["old.ts", "new.ts", "made.ts", "moved/", "gone.ts"].map(
        (touched) => ({ touched }),
      ),
    ]) {
      const { matches: found, ...difference } = compare(home, sessions, q);
      matches += found;
      expect({ q, ...difference }).toEqual({ q, missing: [], extra: [] });
    }
    expect(matches).toBeGreaterThan(80);
  });
});
