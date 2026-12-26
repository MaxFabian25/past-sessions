/**
 * Checks that a session gives the same answers before and after version 2 of OpenCode takes it over from version 1.
 * `scripts/record-takeover.ts` made the rows with the real programs, and says everything that happened there.
 */
import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import * as path from "node:path";
import { compare, run } from "./compare.ts";
import { bothOf, homes, last, recorded, shown } from "./homes.ts";
import type { Recorded } from "./homes.ts";
import { OPENCODE, readAll } from "./oracle.ts";
import whole from "./takeover-1.19.6.json";
import cleared from "./takeover-1.2.0.json";

const { homeWith } = homes();
const FILE = `${OPENCODE}/opencode.db`;

/** Long runs of a letter as the recording has them. */
const short = (text: string) =>
  text.replaceAll(
    /([a-z])\1{99,}/g,
    (all, letter: string) => `«${letter}*${String(all.length)}»`,
  );

/** Leaves only what version 2 wrote itself, as when the tables of version 1 are gone one day. */
const ALONE = ["session", "message", "part"].map(
  (name) => `DROP TABLE ${name}`,
);

describe.each([
  ["1.2.0", cleared],
  ["1.19.6", whole],
] as const)("sessions of %s that version 2 took over", (version, rows) => {
  const { before: old, after: all } = bothOf(rows);
  const homeOf = (one: Recorded, ...changes: ReadonlyArray<string>) => {
    const home = homeWith([recorded(one)]);
    const db = new Database(path.join(home, FILE));
    for (const sql of changes) db.run(sql);
    db.close();
    return home;
  };
  const before = homeOf(old);
  const after = homeOf(all);
  const copy = homeOf(all, ...ALONE);

  const idOf = (title: string) =>
    String(all.rows["session"]?.find((row) => row["title"] === title)?.["id"]);
  /** What the program shows of a session. */
  const show = (home: string, title: string) =>
    shown(home, idOf(title), "--output").map((entry) =>
      Object.fromEntries(
        Object.entries(entry).flatMap(([name, value]) =>
          name === "project" || name === "title" || name === "parent"
            ? []
            : [[name, typeof value === "string" ? short(value) : value]],
        ),
      ),
    );
  const you = (text: string) => ({ role: "you", text });
  const agent = (text: string) => ({ role: "agent", text });
  const file = (name: string, how: string) => ({
    file: `/home/ada/web/${name}`,
    how,
  });
  const rule: unknown = expect.stringContaining("specified a rule");
  const ran = (command: string, result: string, ...more: Array<unknown>) => {
    const [exit, output] =
      typeof more[0] === "number" ? more : [undefined, more[0]];
    return {
      command,
      result,
      ...(exit === undefined ? {} : { exit }),
      ...(output === undefined ? {} : { output }),
    };
  };
  const asks = agent("How big?\n- Small: one file\n- Large: all");
  const filler = (end: string) =>
    `head -c 48000 /dev/zero | tr '\\0' x; echo ${end}`;
  // 1.2.0 writes the name of the error first.
  const error = version === "1.2.0" ? "Error: " : "";
  const rejected = `${error}The user rejected permission to use this specific tool call`;

  /** What each session has while version 1 is the only one that knows it. */
  const STORIES: Readonly<
    Record<string, ReadonlyArray<Readonly<Record<string, unknown>>>>
  > = {
    Commands: [
      you("Run beta"),
      ran("echo beta; exit 3", "failed", 3, "beta\n"),
      ran("echo beta-ok", "ok", 0, "beta-ok\n"),
      ran("true", "ok", 0),
      ran("echo beta-slow; sleep 5", "failed", "beta-slow\n"),
      ran("dd if=beta", "refused", rule),
      agent("Ran them"),
      ran("echo by hand", "ended", "by hand\n"),
      you("Clean up"),
      you("beta-no: keep that log"),
      ran(
        "rm beta.log",
        "refused",
        `${rejected} with the following feedback: beta-no: keep that log`,
      ),
      agent("Done"),
      you("Clean up"),
      ran("rm beta.log", "refused", `${rejected}.`),
    ],
    Stopped: [
      you("Wait for gamma"),
      ran("echo gamma-stop; sleep 60", "ended", "gamma-stop\n"),
      ran("echo gamma-hand; sleep 60", "ended", "gamma-hand\n"),
    ],
    // Version 1 marked the first results as cleared, and keeps them.
    Cleared: [
      you("Make a file"),
      file("old.ts", "created"),
      file("old.ts", "changed"),
      file("old.ts", "read"),
      file("old.ts", "changed"),
      agent("Changed them"),
      you("Rename it"),
      file("old.ts", "changed"),
      file("old/moved.ts", "created"),
      file("old-added.ts", "created"),
      file("old-added.ts", "deleted"),
      agent("Patched them"),
      you("Ask me"),
      asks,
      you("Small\nor so"),
      agent("Small it is"),
      you("Print a lot"),
      ran("echo delta-needle; exit 2", "failed", 2, "delta-needle\n"),
      ran("true", "ok", 0),
      ran(filler("delta-end"), "ok", 0, "«x*48000»delta-end\n"),
      ...Array.from({ length: 7 }, () =>
        ran(filler("filler"), "ok", 0, "«x*48000»filler\n"),
      ),
      agent("Printed a lot"),
      you("One more"),
      agent("Done"),
      you("And one more"),
      agent("Done"),
    ],
    Files: [
      you("Make a file"),
      file("new.ts", "created"),
      file("new.ts", "changed"),
      file("new.ts", "read"),
      file("new.ts", "changed"),
      agent("Changed them"),
      you("Rename it"),
      file("new.ts", "changed"),
      file("new/moved.ts", "created"),
      file("new-added.ts", "created"),
      file("new-added.ts", "deleted"),
      agent("Patched them"),
    ],
    // The person dismissed the second one.
    Questions: [
      you("Ask me"),
      asks,
      you("Large"),
      agent("I see"),
      you("Ask me"),
      asks,
    ],
    Compacted: [
      you("epsilon before"),
      agent("Done"),
      you("epsilon after"),
      agent("Done"),
    ],
    // Version 1 keeps a message that someone took back until the next one, and can bring it back until then.
    "Taken back": [
      you("zeta one"),
      agent("Done"),
      you("zeta two"),
      agent("Done"),
    ],
    "Taken back, then on": [
      you("zeta one"),
      agent("Done"),
      you("zeta three"),
      agent("Done"),
    ],
    First: [you("eta one"), agent("Done")],
    "First (fork #1)": [
      you("eta one"),
      agent("Done"),
      you("eta two"),
      agent("Done"),
    ],
    Lead: [
      you("Send someone to theta"),
      agent("The subagent is done"),
      agent("Checked iota"),
    ],
    "Look at theta (@general subagent)": [
      { role: "lead agent", text: "Look at theta" },
      ran("echo theta-inside", "ok", 0, "theta-inside\n"),
      agent("theta is fine"),
    ],
    " (@general subagent)": [
      { role: "lead agent", text: "Check iota" },
      agent("iota is fine"),
    ],
    Attachments: [
      you("Look at kappa\n\nand at kappa-two"),
      agent("Done"),
      agent("Done"),
    ],
    "Command at the end": [
      you("Start it"),
      ran("echo mu-end; sleep 60", "ended", "mu-end\n"),
    ],
    "Question at the end": [you("Ask me"), asks],
    // Nobody had answered, so it never ran. Newer versions write the same as for a command that ran.
    "Permission at the end": [
      you("Remove it"),
      version === "1.2.0"
        ? ran("rm it", "unknown")
        : ran("rm it", "ended", "Tool execution aborted"),
    ],
    "Command when killed": [
      you("Start it"),
      ran("echo mu-cut; sleep 60", "unknown", "mu-cut\n"),
    ],
    "Question when killed": [you("Ask me"), asks],
    "Permission when killed": [you("Remove it"), ran("rm it", "unknown")],
  };

  // Releases of 2025 wrote these before that. Version 2 can't read most of it, and skipped it.
  const NUMBERS = version === "1.2.0" ? ["0.6.10", "1.0.50", "1.0.150"] : [];
  const restricted: unknown = expect.stringMatching(
    /specifically restricted access|specified a rule/,
  );
  const EARLY = new Map<
    string,
    ReadonlyArray<Readonly<Record<string, unknown>>>
  >();
  for (const number of NUMBERS) {
    const name = `nu-${number}.ts`;
    EARLY.set(`From ${number}`, [
      you("Look at nu"),
      ran("echo nu; exit 3", "failed", 3, "nu\n"),
      ran("echo nu-ok; echo nu-late >&2", "ok", 0, "nu-ok\nnu-late\n"),
      ran("true", "ok", 0),
      // The first one doesn't say that the time was over.
      ran(
        "echo nu-slow; sleep 5",
        number === "0.6.10" ? "ended" : "failed",
        "nu-slow\n",
      ),
      ran("dd if=nu", "refused", restricted),
      file(name, "created"),
      file(name, "read"),
      file(name, "changed"),
      file(name, "changed"),
      agent("Looked at nu"),
      you("Wait for nu"),
      ran("echo nu-stop; sleep 60", "ended", "nu-stop\n"),
    ]);
    EARLY.set(`Taken back later, ${number}`, [
      you("xi one"),
      agent("Done"),
      you("xi two"),
      agent("Done"),
    ]);
  }
  if (NUMBERS.length > 0)
    EARLY.set(
      "Through the years",
      [...NUMBERS, "version 1"].flatMap((number) => [
        you(`omicron in ${number}`),
        agent("Done"),
      ]),
    );

  test.skipIf(NUMBERS.length === 0)(
    "sessions that releases of 2025 wrote",
    () => {
      for (const [title, story] of EARLY) {
        expect(show(before, title)).toEqual([...story]);
        // Version 2 had the person's messages of this one, so they could take the second one back.
        const isLess = title === "Taken back later, 1.0.150";
        expect(show(after, title)).toEqual(
          isLess ? [you("xi one"), agent("Done")] : [...story],
        );
      }
      const { stdout } = run(copy, ["said", "nu"]);
      expect(last(stdout)).toBe("2 matches in 1 of 29 sessions.");
    },
  );

  test.each(Object.keys(STORIES))("%s", (title) => {
    const story = STORIES[title] ?? [];
    expect(show(before, title)).toEqual([...story]);
    expect(show(after, title)).toEqual([...story]);
    // The copy has the first or the last 30,000 letters of what version 1 cleared, whichever version 1 kept.
    const cut = (output: string) => {
      const end = output.slice(output.indexOf("»") + 1);
      return version === "1.2.0"
        ? "«x*30000»\n\n..."
        : `...\n\n«x*${String(30_000 - end.length)}»${end}`;
    };
    let count = title === "Cleared" ? 5 : 0;
    expect(show(copy, title)).toEqual(
      story.map((entry) =>
        String(entry["output"]).startsWith("«") && (count -= 1) >= 0
          ? { ...entry, output: cut(String(entry["output"])) }
          : entry,
      ),
    );
  });

  test("every session is in one of these tests", () => {
    const titles = old.rows["session"]?.map(({ title }) => String(title));
    expect(titles?.toSorted()).toEqual(
      [
        ...Object.keys(STORIES),
        ...EARLY.keys(),
        "Deleted later",
        "Taken back later",
        "Went on later",
        "Command meanwhile",
        "Brought twice",
      ].toSorted(),
    );
  });

  /** The sessions before the takeover, without those of the two subagents. Then someone deleted one and brought another. */
  const count = (old.rows["session"]?.length ?? 0) - 2;
  const lambda = (word: string) => [you(`lambda ${word}`), agent("Done")];

  test("what a person did with a session later is in version 2 alone", () => {
    const titles = ["Deleted later", "Taken back later", "Went on later"];
    for (const title of titles)
      expect(show(before, title)).toEqual([...lambda("one"), ...lambda("two")]);
    expect(last(run(before, ["said", "lambda"]).stdout)).toBe(
      `6 matches in 3 of ${String(count)} sessions.`,
    );
    for (const [home, sessions] of [
      [after, count],
      [copy, count - 1],
    ] as const) {
      expect(run(home, ["show", idOf("Deleted later")]).exitCode).toBe(1);
      expect(show(home, "Taken back later")).toEqual(lambda("one"));
      expect(show(home, "Went on later")).toEqual([
        ...lambda("one"),
        ...lambda("two"),
        ...lambda("three"),
      ]);
      expect(last(run(home, ["said", "lambda"]).stdout)).toBe(
        `4 matches in 2 of ${String(sessions)} sessions.`,
      );
    }
  });

  test("what version 1 imported from another computer after that", () => {
    const rho = (word: string) => [you(`rho ${word}`), agent("Done")];
    const both = [...rho("one"), ...rho("two")];
    expect(show(before, "Brought twice")).toEqual(rho("one"));
    expect(show(after, "Brought twice")).toEqual(both);
    expect(show(copy, "Brought twice")).toEqual(rho("one"));
    expect(show(after, "Brought later")).toEqual(rho("elsewhere"));
    expect(run(copy, ["show", idOf("Brought later")]).exitCode).toBe(1);
  });

  test("what someone emptied in the tables of version 1 is in version 2's", () => {
    // The last one is what a public script does to make the database smaller.
    for (const sql of [
      "DELETE FROM part",
      "DROP TABLE part",
      "UPDATE part SET data = json_set(data, '$.state.output', '', '$.state.metadata', json('{}')) WHERE json_extract(data, '$.type') = 'tool'",
    ]) {
      const home = homeOf(all, sql);
      for (const title of Object.keys(STORIES))
        expect(show(home, title)).toEqual(show(copy, title));
      expect(run(home, ["ran", "--failed"]).stderr).toBe("");
    }
  }, 60_000);

  test("a command that version 1 still ran meanwhile", () => {
    const command = "echo mu-on; sleep 25; echo mu-done";
    const start = [you("Start it"), ran(command, "unknown", "mu-on\n")];
    expect(show(before, "Command meanwhile")).toEqual(start);
    // Version 1 noted the end in its own tables, and version 2 never learns of it.
    expect(show(after, "Command meanwhile")).toEqual([
      you("Start it"),
      ran(command, "ok", 0, "mu-on\nmu-done\n"),
      agent("It is done"),
    ]);
    expect(show(copy, "Command meanwhile")).toEqual(start);
  });

  test("outputs that version 1 had cleared are found, or a note says that they are gone", () => {
    const found = (home: string) => {
      const { stdout, stderr } = run(home, ["ran", "delta-needle", "--output"]);
      return [last(stdout), stderr];
    };
    for (const [home, all] of [
      [before, count],
      [after, count],
      [copy, count - 1],
    ] as const)
      expect(found(home)).toEqual([
        `1 match in 1 of ${String(all)} sessions.`,
        "",
      ]);
    // The same without the app's notes about the commands.
    const gone = homeOf(all, ...ALONE);
    const db = new Database(path.join(gone, FILE));
    db.run(
      `UPDATE session_message SET data = json_set(data, '$.content', json((
         SELECT json_group_array(json_remove(value, '$.state.metadata.output')) FROM json_each(data, '$.content')
       ))) WHERE type = 'assistant'`,
    );
    db.close();
    const note = `OpenCode has cleared what 7 commands in session ${idOf("Cleared")} in ${gone}/${FILE} had printed`;
    const { stderr } = run(gone, ["ran", "delta-end", "--output"]);
    expect(stderr).toContain(note);
    expect(run(gone, ["ran", "delta-end"]).stderr).toBe("");
    expect(run(gone, ["show", idOf("Cleared"), "--output"]).stderr).toContain(
      note,
    );
  });

  test("the second reader finds the same", () => {
    let matches = 0;
    for (const home of [before, after, copy]) {
      const sessions = readAll(home);
      for (const q of [
        ...["beta", "zeta", "lambda", "done", "kappa", "e", "\n"].map(
          (text) => ({
            said: [text],
          }),
        ),
        ...["echo", "rm", "e"].map((text) => ({ ran: [text] })),
        ...["needle", "delta-end", "mu-", "code", "\n"].map((text) => ({
          ran: [text],
          output: true,
        })),
        { ran: [], failed: true },
        ...["old.ts", "new", "moved.ts"].map((touched) => ({ touched })),
      ]) {
        const { matches: found, ...difference } = compare(home, sessions, q);
        matches += found;
        expect({ q, ...difference }).toEqual({ q, missing: [], extra: [] });
      }
    }
    expect(matches).toBeGreaterThan(300);
  }, 60_000);
});
