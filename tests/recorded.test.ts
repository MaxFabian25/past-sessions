/**
 * Checks the built program on rows that OpenCode itself wrote, and the made-up databases against the forms of those rows.
 * `scripts/record-opencode.ts` made the rows, and says everything that happened there.
 */
import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { compare, run } from "./compare.ts";
import { homes, last, shown, story } from "./homes.ts";
import type { Step } from "./made-up-logs.ts";
import { Any, OPENCODE, readAll } from "./oracle.ts";
import recorded from "./opencode-rows.json";

const { root, homeOf, homeWith } = homes();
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
function formsIn(file: string): ReadonlyMap<string, ReadonlySet<string>> {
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
const EVERY: ReadonlyArray<Step> = [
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

/**
 * What the made-up databases have and the recorded rows don't. It was read in OpenCode's source only, so a mistake in it
 * would go unnoticed. Record it before you add to this list.
 */
const NOT_RECORDED: ReadonlyArray<string> = [
  // Version 1 called the tool `shell` for a while. The rest of it is as for `bash`.
  "1 shell completed",
  "1 shell error",
  "1 shell pending",
  "1 shell running",
  // The app ended before the command or its input did.
  "1 bash pending",
  "2 shell running",
  // Nobody answered.
  "1 question error",
  "2 question error",
  // Pictures and thinking, which `past` leaves out.
  "1 file",
  "1 reasoning",
  "2 message user: files[]",
  "2 reasoning",
  // Messages between sessions.
  "2 message user: metadata.sessionOrigin.sessionID: string",
  "2 opencode.session.prompt completed",
  // Versions after 2.6.7 list the file, as they do for `edit`.
  "2 write completed: state.metadata.files[]",
  "2 write completed: state.metadata.files[].additions: number",
  "2 write completed: state.metadata.files[].deletions: number",
  "2 write completed: state.metadata.files[].file: string",
  "2 write completed: state.metadata.files[].patch: string",
  "2 write completed: state.metadata.files[].status: string",
];

describe("rows that OpenCode wrote", () => {
  test("a patch of version 2 has the old name of a renamed file", () => {
    expect(all("Patches")).toEqual([
      you("Rename old.ts"),
      file("old.ts", "changed"),
      file("moved/new.ts", "created"),
      file("gone.ts", "deleted"),
      file("fresh.ts", "created"),
      file("same.ts", "changed"),
      // The next ones come from a program.
      file("same.ts", "changed"),
      file("moved/same.ts", "created"),
      file("fresh.ts", "deleted"),
      file("inside.ts", "created"),
      agent("Patched"),
    ]);
    expect(last(run(home, ["touched", "old.ts"]).stdout)).toBe(
      "1 match in 1 of 8 sessions.",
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
      file("inner.ts", "created"),
      file("made.ts", "changed"),
      file("inner.ts", "changed"),
      agent("Edited"),
    ]);
  });

  test("a program with Bun's own functions, and one in the background", () => {
    expect(all("Programs")).toEqual([
      you("Run programs"),
      file("inner.ts", "changed"),
      file("made.ts", "changed"),
      file("inner.ts", "changed"),
      file("bun.ts", "created"),
      file("made.ts", "changed"),
      // The app notes every file that the program opens as read.
      file("bun.ts", "read"),
      file("copy.ts", "created"),
      file("bun.ts", "read"),
      file("bun.ts", "read"),
      file("bun.ts", "deleted"),
      agent("Started"),
      agent("Done"),
    ]);
    // The other one ran a command and wrote a file, and the rows don't say so anywhere.
    expect(run(home, ["ran", "echo behind"]).exitCode).toBe(1);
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
      // It moved to the background when its time was over.
      {
        command: "echo gamma-slow; sleep 2",
        result: "ok",
        exit: 0,
        output: "gamma-slow\n",
      },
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
      "3 matches in 2 of 8 sessions.",
    );
    expect(last(run(home, ["ran", "alpha-shell"]).stdout)).toBe(
      "1 match in 1 of 8 sessions.",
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

  test("a question of version 1", () => {
    expect(all("Asked before")).toEqual([
      you("Ask me"),
      agent("How big?\n- Small: one file\n- Large: all"),
      you("Small\nor so"),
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

  test("the made-up databases have the same forms", () => {
    const known = formsIn(path.join(home, FILE));
    const other = new Set<string>();
    for (const written of ["first", "inside", "apart"] as const)
      // The made-up rows take turns between the forms of several versions.
      for (let i = 0; i < 24; i++) {
        const steps = [...EVERY, ...EVERY.slice(0, i)];
        const made = homeOf(
          story(steps, { app: "opencode", id: "ses_1", written }),
        );
        for (const [kind, places] of formsIn(path.join(made, FILE))) {
          const recorded = known.get(kind);
          if (recorded === undefined) other.add(kind);
          else
            for (const place of places.difference(recorded))
              other.add(`${kind}: ${place}`);
        }
      }
    expect([...other].toSorted()).toEqual(NOT_RECORDED.toSorted());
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
