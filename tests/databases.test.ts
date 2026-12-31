/** Checks the built program on the databases of OpenCode and Antigravity. */
import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { PROGRAM, run } from "./compare.ts";
import { homes, last, misfiled, misnumbered, shown, story } from "./homes.ts";
import type { LogFile, Step, Story } from "./made-up-logs.ts";
import { OPENCODE, readAll } from "./oracle.ts";

const { homeWith, homeOf, homeKept } = homes();

const W = "/home/ada/web";
const FILE = `${OPENCODE}/opencode.db`;
const ses = (n: number) =>
  `ses_${String(n)}f3a9c1b2d4eQmZkT7vXw0LpR${String(n)}`;
const own = (steps: ReadonlyArray<Step>, more: Partial<Story> = {}) =>
  story(steps, { app: "opencode", id: ses(1), ...more });
const raw = (value: object): Step => ({ raw: JSON.stringify(value) });
const CHANGING = "it changed again and again while past read it";

/** Changes the database of a home folder. */
const change = (home: string, body: (db: Database) => void, file = FILE) => {
  const db = new Database(path.join(home, file));
  body(db);
  db.close();
};

describe("OpenCode", () => {
  test.each(["first", "inside", "apart"] as const)(
    "everything that a session can hold: %s",
    (written) => {
      const home = homeOf(
        own(
          [
            { you: "Fix the pool" },
            { thinks: "The pool is small" },
            { run: "bun test", prints: "1 fail", complains: "late", exit: 1 },
            { run: "ls", prints: "", exit: 0 },
            { reads: `${W}/src/pool.ts` },
            { edits: `${W}/src/pool.ts` },
            { edits: `${W}/src/other.ts`, fails: true },
            { edits: `${W}/a.ts`, renamed: `${W}/b.ts` },
            { writes: `${W}/docs/pool.md` },
            { writes: `${W}/docs/old.md`, adds: true },
            { deletes: `${W}/c.ts` },
            { run: "rm -r lib", prints: "", refused: "hook" },
            { run: "rm -r docs", prints: "", refused: "rule" },
            { run: "rm -r src", prints: "", refused: "person" },
            { run: "rm", prints: "", refused: "app" },
            { run: "", prints: "", exit: 0 },
            {
              asks: "How big?",
              options: [["Small", "one file"], ["Large"]],
              answer: "Small\nor so",
            },
            { agent: "Done" },
          ],
          { written },
        ),
      );
      const isFirst = written === "first";
      const refused = (output: string) => ({ result: "refused", output });
      expect(shown(home, ses(1))).toEqual(
        [
          { role: "you", text: "Fix the pool" },
          {
            command: "bun test",
            result: "failed",
            exit: 1,
            output: "1 fail\nlate",
          },
          { command: "ls", result: "ok", exit: 0 },
          { file: `${W}/src/pool.ts`, how: "read" },
          { file: `${W}/src/pool.ts`, how: "changed" },
          // Version 2 changes the file with one tool and renames it with another.
          ...(isFirst ? [] : [{ file: `${W}/a.ts`, how: "changed" }]),
          { file: `${W}/a.ts`, how: "changed" },
          { file: `${W}/b.ts`, how: "created" },
          { file: `${W}/docs/pool.md`, how: "created" },
          { file: `${W}/docs/old.md`, how: "changed" },
          { file: `${W}/c.ts`, how: "deleted" },
          { command: "rm -r lib", ...refused("Not here") },
          {
            command: "rm -r docs",
            ...refused(
              isFirst
                ? "The user has specified a rule which prevents you from using this specific tool call. Here are some of the relevant rules []"
                : "Permission denied: shell",
            ),
          },
          {
            command: "rm -r src",
            ...refused(
              isFirst
                ? "The user rejected permission to use this specific tool call."
                : "The user declined this tool call",
            ),
          },
          {
            command: "rm",
            ...refused(
              isFirst
                ? "The bash tool was called with invalid arguments: a"
                : "The tool input could not be parsed as JSON.",
            ),
          },
          { role: "agent", text: "How big?\n- Small: one file\n- Large" },
          ...(isFirst
            ? [{ role: "you", text: "Small\nor so" }]
            : [
                { role: "agent", text: "Anything else?" },
                { role: "you", text: "Small\nor so\ndeploy" },
              ]),
          { role: "agent", text: "Done" },
        ].map((entry) => ({ project: W, title: "Pool", ...entry })),
      );
      // The same through a search, which reads only some of the messages.
      expect(run(home, ["touched", "docs/pool.md"]).exitCode).toBe(0);
      expect(run(home, ["touched", "other.ts"]).exitCode).toBe(1);
      expect(run(home, ["said", "small"]).stdout).not.toContain("The pool is");
      expect(last(run(home, ["ran", "--failed"]).stdout)).toBe(
        "1 match in 1 of 1 session.",
      );
    },
  );

  test("what the app puts beside your text in version 1 is no trouble", () => {
    const steps = [{ you: ["the pool", "in a picture"] }, { agent: "pool" }];
    const home = homeOf(own(steps, { written: "first" }));
    const { stdout, stderr } = run(home, ["said", "pool"]);
    expect([last(stdout), stderr]).toEqual([
      "2 matches in 1 of 1 session.",
      "",
    ]);
    expect(run(home, ["said", "image/png"]).stderr).toBe("");
    // The texts that the app adds are marked.
    expect(run(home, ["said", "deploy the pool"]).exitCode).toBe(1);
  });

  const start = { type: "tool", time: { created: 1, ran: 2, completed: 3 } };
  const shell = (
    command: string,
    metadata: object,
    ...texts: Array<string>
  ) => ({
    ...start,
    name: "shell",
    state: {
      status: "completed",
      input: { command },
      content: texts.map((text) => ({ type: "text", text })),
      metadata,
    },
  });
  const stopped = (command: string, error: object, metadata = {}) => ({
    ...start,
    name: "shell",
    state: { status: "error", input: { command }, error, metadata },
  });
  const commands = (home: string) =>
    shown(home, ses(1))
      .filter(({ command }) => command !== undefined)
      .map(({ command, result, exit, output }) =>
        [command, result, exit, output].filter((x) => x !== undefined),
      );

  test("how a command ended", () => {
    const type = "tool.execution";
    const notice =
      "[full output saved to /a]\n\nCommand interrupted by the user.";
    const message = `2 pass\n\n${notice}`;
    const parts = [
      shell("a", { exit: 0 }, "(no output, exit code 0)"),
      shell(
        "b",
        { signal: "SIGKILL" },
        "(no output)",
        "Exit code: 137 (SIGKILL)",
      ),
      shell("c", { timeout: true, exit: 143 }, "x", "Command timed out."),
      shell("d", { timeout: true }, "x"),
      shell("e", { killed: true }, "x"),
      shell("f", {}, "x"),
      stopped("g", { type, message }, { interrupted: true, notice }),
      stopped("h", { type, message: notice }, { interrupted: true, notice }),
      stopped("i", { type: "aborted", message: "Tool execution interrupted" }),
      stopped("j", {
        type: "aborted",
        message: "The user declined this tool call",
      }),
      // The words of a person, of a rule, and of the app while nobody was there.
      stopped("k", { type: "permission.rejected", message: "No, the pool" }),
      stopped("n", {
        type: "permission.rejected",
        message: "Permission denied: pool",
      }),
      stopped("o", {
        type: "permission.rejected",
        message:
          "Permission pool needs approval, and nobody is present to give it",
      }),
      // The app's words don't come last here, so they stay.
      stopped("m", { type, message: "x" }, { interrupted: true, notice }),
      // The agent is still writing this one.
      {
        ...start,
        name: "shell",
        state: { status: "streaming", input: '{"command":"n' },
      },
      // Without a command or a path there is nothing to show.
      shell("", { exit: 0 }, "x"),
      {
        ...start,
        name: "read",
        state: { status: "completed", input: {}, metadata: {} },
      },
      {
        ...start,
        name: "shell",
        state: { status: "running", input: { command: "l" } },
      },
    ];
    const home = homeOf(
      own([
        raw({ type: "assistant", content: parts }),
        raw({ type: "shell", status: "exited", output: { output: "x" } }),
      ]),
    );
    expect(commands(home)).toEqual([
      ["a", "ok", 0],
      ["b", "failed"],
      ["c", "failed", 143, "x"],
      ["d", "failed", "x"],
      ["e", "failed", "x"],
      ["f", "ended", "x"],
      ["g", "ended", "2 pass"],
      ["h", "ended"],
      ["i", "ended", "Tool execution interrupted"],
      ["j", "refused", "The user declined this tool call"],
      ["k", "refused", "No, the pool"],
      ["n", "refused", "Permission denied: pool"],
      [
        "o",
        "refused",
        "Permission pool needs approval, and nobody is present to give it",
      ],
      ["m", "ended", "x"],
      ["l", "unknown"],
    ]);
    const { stdout } = run(home, ["said", "pool"]);
    expect(stdout).toContain("No, the pool");
    expect(last(stdout)).toBe("1 match in 1 of 1 session.");
  });

  test("what the app of version 1 adds to an output is left out", () => {
    const ran = (
      command: string,
      output: string,
      exit: number | null = null,
      more: object = {},
    ) => ({
      type: "tool",
      tool: "bash",
      state: {
        status: "completed",
        input: { command },
        output,
        metadata: { exit, ...more },
        time: { start: 1 },
      },
    });
    const late = (tool: string) =>
      `${tool} tool terminated command after exceeding timeout 120000 ms`;
    const note = (name: string, why: string) => `<${name}>\n${why}\n</${name}>`;
    const parts = [
      ran("a", `x\n\n${note("shell_metadata", late("shell"))}`),
      ran("b", `x\n\n${note("bash_metadata", late("bash"))}`),
      ran("c", `x\n\n${note("metadata", "User aborted the command")}`),
      // Releases of 2025 wrote it in other ways.
      ran(
        "a",
        `x\n\n${note("bash_metadata", late("bash").replace("mm", "mmm"))}`,
      ),
      ran("a", "x\n\n(Command timed out after 120000 ms)"),
      ran(
        "c",
        "x\n\n(Output was truncated due to length limit)\n\n(Command was aborted)",
      ),
      ran("e", "x\n\n(Command was aborted)\ny", 0),
      // Later ones don't, so the command itself printed that.
      ran("e", "x\n\n(Command was aborted)", 0, { truncated: false }),
      // The command itself printed this one.
      ran("d", `${note("metadata", "a")}\n\n${note("metadata", "b")}\nend`, 0),
      ran("e", "(no output)", 0),
      // While a command runs, the app has what it printed so far in its notes.
      {
        type: "tool",
        tool: "bash",
        state: {
          status: "running",
          input: { command: "f" },
          metadata: { output: "x\n" },
          time: { start: 1 },
        },
      },
    ];
    const home = homeKept({}, own([], { written: "first" }));
    const db = new Database(path.join(home, FILE));
    db.query("INSERT INTO message VALUES ('msg_1', ?, 1, 1, ?)").run(
      ses(1),
      '{"role":"assistant"}',
    );
    for (const [i, part] of parts.entries())
      db.query("INSERT INTO part VALUES (?, 'msg_1', ?, 1, 1, ?)").run(
        `prt_${String(i).padStart(2, "0")}`,
        ses(1),
        JSON.stringify(part),
      );
    db.close();
    expect(commands(home)).toEqual([
      ["a", "failed", "x"],
      ["b", "failed", "x"],
      ["c", "ended", "x"],
      ["a", "failed", "x"],
      ["a", "failed", "x"],
      ["c", "ended", "x"],
      ["e", "ok", 0, "x\n\n(Command was aborted)\ny"],
      ["e", "ok", 0, "x\n\n(Command was aborted)"],
      [
        "d",
        "ok",
        0,
        "<metadata>\na\n</metadata>\n\n<metadata>\nb\n</metadata>\nend",
      ],
      ["e", "ok", 0],
      ["f", "unknown", "x\n"],
    ]);
  });

  test("a file that version 2 couldn't take over is no word of yours", () => {
    const lost = "[Attachment unavailable after migration: a.txt (text/plain)]";
    const own1 = "See this\n\n\n\n[or (that)]";
    const own2 = "[Attachment unavailable after migration: is what it says";
    const home = homeOf(
      own([
        raw({ type: "user", text: own1 }),
        raw({ type: "user", text: `One\n\n${lost}\n\n${own2}\n\n[or (that)]` }),
        raw({ type: "user", text: lost }),
      ]),
    );
    expect(shown(home, ses(1)).map(({ text }) => text)).toEqual([
      own1,
      `One\n\n${own2}\n\n[or (that)]`,
    ]);
  });

  test("what version 2 made of an output that version 1 had cleared", () => {
    const text = "[Old tool result content cleared]";
    const home = homeOf(
      own([
        raw({
          type: "assistant",
          content: [
            shell("a", { exit: 1, output: "1 fail" }, text),
            shell("b", { exit: 0, output: "(no output)" }, text),
            shell("c", { exit: 0 }, text),
            // These commands printed the sentence themselves.
            shell("d", { exit: 0, output: "x" }, `${text}\n`),
            shell("e", { exit: 0 }, "x", text),
            stopped(
              "f",
              {
                type: "tool.interrupted",
                message: "Tool execution was interrupted before V2 migration",
              },
              { output: "so far" },
            ),
          ],
        }),
      ]),
    );
    expect(commands(home)).toEqual([
      ["a", "failed", 1, "1 fail"],
      ["b", "ok", 0],
      ["c", "ok", 0],
      ["d", "ok", 0, `${text}\n`],
      ["e", "ok", 0, "x"],
      ["f", "unknown", "so far"],
    ]);
    const note = (place: string) =>
      `past: OpenCode has cleared what 1 command in ${place}${home}/${FILE} had printed\n`;
    const session = `session ${ses(1)} in `;
    const about = (...args: Array<string>) => run(home, args).stderr;
    expect(about("show", ses(1), "--output")).toBe(note(session));
    expect(about("show", ses(1), "--json")).toBe(note(session));
    expect(about("ran", "fail", "--output")).toBe(note(session));
    expect(about("show", ses(1))).toBe("");
    const other = homeOf(own([{ run: "a", prints: "x", exit: 0 }]));
    expect(run(other, ["show", ses(1), "--output"]).stderr).toBe("");
    expect(about("ran", "a")).toBe("");
  });

  test("a command that went on in the background has the end that came later", () => {
    const goes = (command: string) =>
      shell(command, { status: "running", shellID: `sh_${command}` }, "Moved");
    const end = (
      command: string,
      text: string,
      metadata: object,
      tag = "shell",
    ) =>
      raw({
        type: "synthetic",
        text: `<${tag} id="job_1" state="completed" command="bun ${command}">\n${text}\n</${tag}>`,
        metadata: {
          source: "shell",
          shellID: `sh_bun ${command}`,
          ...metadata,
        },
      });
    const names = ["a", "b", "c", "d", "e", "f", "g", "h", "i\n</", "j"];
    const home = homeOf(
      own([
        raw({ type: "assistant", content: names.map((n) => goes(`bun ${n}`)) }),
        end("a", "bad\n\nExit code: 3", { state: "completed", exit: 3 }),
        // Not the first end of it any more.
        end("a", "good", { state: "completed", exit: 0 }),
        end(
          "b",
          "fine\n\nin two parts",
          { state: "completed", exit: 0 },
          "background-result",
        ),
        end("c", "x\n\nCommand exited with code 0.", {
          state: "completed",
          exit: 0,
        }),
        end(
          "d",
          "(no output)\n\nCommand timed out after 5 seconds.\nExit code: 143",
          {
            state: "completed",
            timeout: true,
          },
        ),
        end("e", "Command cancelled because the server restarted", {
          state: "cancelled",
        }),
        end("f", "Couldn't start", { state: "error" }),
        end("g", "x\n\nCommand was killed: no memory", {
          state: "completed",
          killed: true,
        }),
        // Its last line is missing, and the command has one like it.
        raw({
          type: "synthetic",
          text: '<shell command="bun i\n</">\nx',
          metadata: { source: "shell", shellID: "sh_bun i\n</", exit: 0 },
        }),
        // Newer versions note how long the output is. So its own last lines aren't those of the app.
        end("j", "x\n\nExit code: 0 is mine", {
          state: "completed",
          exit: 0,
          outputLength: 24,
        }),
        // The report of a subagent is about no command.
        raw({
          type: "synthetic",
          text: "pool",
          metadata: { source: "subagent" },
        }),
      ]),
    );
    expect(commands(home)).toEqual([
      ["bun a", "failed", 3, "bad"],
      ["bun b", "ok", 0, "fine\n\nin two parts"],
      ["bun c", "ok", 0, "x"],
      ["bun d", "failed"],
      ["bun e", "ended"],
      ["bun f", "failed", "Couldn't start"],
      ["bun g", "failed", "x"],
      ["bun i\n</", "ok", 0],
      ["bun j", "ok", 0, "x\n\nExit code: 0 is mine"],
      ["bun h", "background"],
    ]);
    expect(run(home, ["ran", "--failed", "bun", "a"]).stdout).toContain(
      "  exit 3  bun a\n",
    );
    expect(run(home, ["said", "pool"]).exitCode).toBe(1);
  });

  test("commands and files of a program that the agent wrote", () => {
    const call = (tool: string, input: object, more: object = {}) => ({
      tool,
      status: "completed",
      input,
      ...more,
    });
    const toolCalls = [
      call("shell", { command: "bun a" }, { metadata: { exit: 4 } }),
      call("shell", { command: "bun b" }),
      call("shell", { command: "bun c" }, { status: "error" }),
      call("shell", { command: "bun d" }, { status: "interrupted" }),
      call("read", { path: `${W}/a.ts` }),
      // Nothing says what this one did.
      call("write", { path: `${W}/same.ts` }),
      call("write", { path: `${W}/b.ts` }),
      call("edit", { path: "./b.ts" }),
      call("write", { path: "/tmp/z.ts" }),
      // The app shortened this patch.
      call("patch", {
        patchText:
          "*** Begin Patch\n*** Update File: f.ts\n*** Move to: g.ts\n@@\n… [900 more chars]",
      }),
      call("read", { path: `${W}/e.ts` }, { status: "error" }),
    ];
    const home = homeOf(
      own([
        raw({
          type: "assistant",
          content: [
            {
              ...start,
              name: "execute",
              state: {
                status: "completed",
                input: { code: "secret plan" },
                metadata: {
                  toolCalls,
                  files: [
                    { file: "b.ts", status: "added" },
                    { file: "b.ts", status: "modified" },
                    { file: "/tmp/z.ts", status: "modified" },
                    { file: "g.ts", status: "modified" },
                    { file: "h.ts", status: "deleted" },
                    { file: "c.ts", status: "deleted" },
                  ],
                },
              },
            },
          ],
        }),
      ]),
    );
    expect(shown(home, ses(1))).toEqual(
      [
        { command: "bun a", result: "failed", exit: 4 },
        { command: "bun b", result: "ended" },
        { command: "bun c", result: "failed" },
        { command: "bun d", result: "ended" },
        { file: `${W}/a.ts`, how: "read" },
        { file: `${W}/same.ts`, how: "changed" },
        { file: `${W}/b.ts`, how: "created" },
        { file: "./b.ts", how: "changed" },
        { file: "/tmp/z.ts", how: "changed" },
        { file: "f.ts", how: "changed" },
        { file: "g.ts", how: "created" },
        { file: "h.ts", how: "deleted" },
        { file: "c.ts", how: "deleted" },
      ].map((entry) => ({ project: W, title: "Pool", ...entry })),
    );
    expect(run(home, ["ran", "secret plan"]).exitCode).toBe(1);
  });

  test("the ID continues a session, and a subagent opens the one that started it", () => {
    const home = homeOf(
      own([{ you: "Go" }]),
      own([{ you: "Look at the pool" }], {
        id: ses(2),
        parent: ses(1),
        title: "Its own",
      }),
    );
    const { stdout } = run(home, ["said", "pool"]);
    expect(stdout).toContain("web · OpenCode · Pool (subagent)\n");
    expect(stdout).toContain("  lead agent  Look at the pool\n");
    expect(stdout).toContain(`cd ${W} && opencode --session ${ses(1)}  `);
    expect(last(run(home, ["sessions"]).stdout)).toBe("1 session.");
    expect(run(home, ["said", "pool", "--json"]).stdout).toContain(
      `"app":"opencode","session":"${ses(2)}","line":1,"parent":"${ses(1)}"`,
    );
  });

  test("a message from another session isn't yours", () => {
    const home = homeOf(
      own([{ you: "Go" }, { hears: "Look at the pool", sender: "a" }]),
    );
    expect(run(home, ["said", "pool"]).stdout).toContain(
      "  lead agent  Look at the pool\n",
    );
  });

  test("a session that goes on from another one has its old messages once", () => {
    const first = own([{ you: "The old pool" }, { agent: "Yes" }]);
    const second = own([{ you: "The new pool" }], {
      id: ses(2),
      from: ses(1),
    });
    const both = run(homeOf(first, second), ["said", "pool"]).stdout;
    expect(last(both)).toBe("2 matches in 2 of 2 sessions.");
    // The copies are all there is when someone has deleted the first one.
    const rest = run(homeOf({ ...first, deleted: true }, second), [
      "said",
      "pool",
    ]).stdout;
    expect(last(rest)).toBe("2 matches in 1 of 1 session.");
    // The same for a message that someone took back in the first one.
    const less = run(homeOf({ ...first, left: 0 }, second), ["said", "pool"]);
    expect(last(less.stdout)).toBe("2 matches in 1 of 2 sessions.");
    // Another message with the same number isn't what this one is a copy of.
    const other = homeOf(first, second);
    change(other, (db) =>
      db.run(
        `UPDATE session_message SET time_created = time_created + 1 WHERE session_id = '${ses(1)}'`,
      ),
    );
    expect(last(run(other, ["said", "pool"]).stdout)).toBe(
      "3 matches in 2 of 2 sessions.",
    );
  });

  test("a session that version 2 took over from version 1 counts once", () => {
    const home = homeOf(
      own([{ you: "One pool" }, { you: "Two pools" }, { you: "Three pools" }], {
        late: [],
      }),
      own([{ you: "Another pool" }], { id: ses(2), written: "first" }),
    );
    expect(last(run(home, ["said", "pool"]).stdout)).toBe(
      "4 matches in 2 of 2 sessions.",
    );
  });

  test("what version 1 added after that stands where its time puts it", () => {
    const steps = ["One", "Two", "Three", "Four"].map((you) => ({ you }));
    const home = homeOf(own(steps, { late: [{ you: "Again" }] }));
    expect(shown(home, ses(1)).map(({ text }) => text)).toEqual([
      "One",
      "Two",
      "Three",
      "Again",
      "Four",
    ]);
    const { stdout } = run(home, ["said", "again"]);
    expect(stdout).toContain(":4 ");
    expect(last(stdout)).toBe("1 match in 1 of 1 session.");
    // Version 2 lacks this message of version 1, because someone took it back there.
    expect(run(home, ["said", "as before"]).exitCode).toBe(1);
    // Version 1 wrote while version 2 took the sessions over, so both have messages from after its start.
    const all = shown(home, ses(1));
    change(home, (db) => {
      db.run("DELETE FROM message WHERE id LIKE '%back'");
      db.run(
        "UPDATE kv SET time_created = (SELECT max(time_created) FROM message WHERE id IN (SELECT id FROM session_message))",
      );
    });
    expect(shown(home, ses(1))).toEqual(all);
  });

  test("a session that someone deleted in version 2 is gone, though version 1 still has it", () => {
    const kept = own([{ you: "Another pool" }], { id: ses(2), late: [] });
    const steps = [{ you: "One pool" }, { you: "Two pools" }];
    const gone = homeOf(own(steps, { late: [], deleted: true }), kept);
    expect(last(run(gone, ["said", "pool"]).stdout)).toBe(
      "1 match in 1 of 1 session.",
    );
    // Only what someone adds with version 1 later comes back.
    const more = own(steps, { late: [{ you: "A new pool" }], deleted: true });
    const again = homeOf(more, kept);
    expect(shown(again, ses(1)).map(({ text }) => text)).toEqual([
      "A new pool",
    ]);
    // It looked empty in version 2 when its messages were from 2025. They are gone with it all the same.
    const old = homeOf(own(steps, { late: [], deleted: true, early: 9 }), kept);
    expect(last(run(old, ["said", "pool"]).stdout)).toBe(
      "1 match in 1 of 1 session.",
    );
    const later = homeOf({ ...more, early: 9 }, kept);
    expect(shown(later, ses(1))).toEqual(shown(again, ses(1)));
  });

  test("what version 1 imports later is found, though it keeps its old times", () => {
    const kept = own([{ you: "Another pool" }], { id: ses(2), late: [] });
    const steps = [{ you: "One pool" }, { you: "Two pools" }];
    const elsewhere = own([{ you: "A pool elsewhere" }, { agent: "Seen" }], {
      id: ses(3),
      written: "first",
      brought: true,
    });
    const home = homeOf(kept, elsewhere);
    expect(shown(home, ses(3)).map(({ text }) => text)).toEqual([
      "A pool elsewhere",
      "Seen",
    ]);
    // A newer state of a session that both know, and one that someone had deleted in version 2.
    const newer = { late: [{ you: "Three pools" }], brought: true };
    const texts = (more: Partial<Story>) =>
      shown(homeOf(own(steps, { ...newer, ...more }), kept), ses(1)).map(
        ({ text }) => text,
      );
    expect(texts({})).toEqual(["Three pools", "One pool", "Two pools"]);
    expect(texts({ deleted: true })).toEqual(["Three pools"]);
  });

  // The recordings have no such session, and don't say when a part was written. So these rows are made by hand, from what
  // OpenCode 1.19.6 and 2.6.7 do. An odd number of sessions has the index that puts the messages in order.
  test.each([[[2]], [[2, 3]]])(
    "what version 1 was still answering when version 2 took it over isn't new, beside %j",
    (others) => {
      const steps = [{ you: "One pool" }, { you: "Two pools" }];
      const more = others.map((n) =>
        own([{ you: "Another pool" }], { id: ses(n), late: [] }),
      );
      const homeFor = (how: Partial<Story>) =>
        homeOf(own(steps, { late: [], running: true, ...how }), ...more);
      // Someone took a later message back in version 2, and it ended after the takeover, too.
      const texts = shown(homeFor({}), ses(1)).map(({ text }) => text);
      expect(texts).toEqual(["One pool", "Two pools"]);
      const gone = homeFor({ deleted: true });
      expect(run(gone, ["show", ses(1)]).stdout).toBe("");
      expect(run(gone, ["sessions"]).stdout).not.toContain(ses(1).slice(0, 12));
      // What someone brings into it later is new, and comes between the others.
      const late = { late: [{ you: "Three pools" }], brought: true };
      const brought = homeFor({ ...late, deleted: true });
      expect(shown(brought, ses(1)).map(({ text }) => text)).toEqual([
        "Three pools",
      ]);
      expect(run(brought, ["said", "three", "pools"]).exitCode).toBe(0);
    },
  );

  test("what someone throws away in the tables of version 1 is still in those of version 2", () => {
    const steps: ReadonlyArray<Step> = [
      { you: "Test the pool" },
      { run: "bun test", prints: "2 fail", exit: 1 },
      { run: "true", prints: "", exit: 0 },
      { writes: `${W}/a.ts` },
      { agent: "Two fail" },
    ];
    const whole = shown(homeOf(own(steps, { late: [] })), ses(1), "--output");
    const failed = { result: "failed", exit: 1, output: "2 fail" };
    expect(whole).toMatchObject([{}, failed, { result: "ok" }, {}, {}]);
    for (const emptied of ["parts", "outputs", "fields"] as const) {
      const home = homeOf(own(steps, { late: [], emptied }));
      expect(shown(home, ses(1), "--output")).toEqual(whole);
      // Some programs write JSON with a space after each colon.
      change(home, (db) => {
        db.run(`UPDATE part SET data = replace(data, '":', '": ')`);
      });
      expect(shown(home, ses(1), "--output")).toEqual(whole);
    }
    const home = homeOf(own(steps, { late: [] }));
    change(home, (db) => db.run("DROP TABLE part"));
    expect(shown(home, ses(1), "--output")).toEqual(whole);
    expect(run(home, ["said", "pool"]).stderr).toBe("");
  });

  test("messages of 2025, which version 2 can't read and skipped", () => {
    const words = ["One", "Two", "Three", "Four", "Five", "Six"];
    const steps = words.map((you) => ({ you }));
    const home = homeOf(own(steps, { late: [] }));
    const texts = () => shown(home, ses(1)).map(({ text }) => text);
    const set = (...all: ReadonlyArray<string>) => {
      change(home, (db) => {
        for (const sql of all) db.run(sql);
      });
    };
    const noAgent = "UPDATE message SET data = json_remove(data, '$.agent')";
    // Version 2 has none of them, as with most sessions from then. All are older than the takeover.
    set("DELETE FROM session_message", "UPDATE kv SET time_created = 9e12");
    expect(run(home, ["show", ses(1)]).stdout).not.toContain("One");
    set(noAgent);
    const before = ["One", "Two", "Three", "Four", "deploy the pool as before"];
    expect(texts()).toEqual(before);
    // Someone took the second one back in version 2, and with it all that came after it.
    const agent = (id: string) =>
      `UPDATE message SET data = json_set(data, '$.agent', 'build') WHERE id = '${id}'`;
    const db = new Database(path.join(home, FILE), { readonly: true });
    const ids = db
      .query<{ id: string }, []>("SELECT id FROM message ORDER BY time_created")
      .all()
      .map(({ id }) => id);
    db.close();
    const [one = "", two = "", three = ""] = ids;
    set(agent(two));
    expect(texts()).toEqual(["One"]);
    // Version 2 still has the third one, so nobody took back what comes before it.
    set(
      `INSERT INTO session_message (id, session_id, type, seq, time_created, time_updated, data)
         SELECT id, session_id, 'user', 1, time_created, time_updated, '{"text":"Three"}' FROM message WHERE id = '${three}'`,
      agent(one),
    );
    expect(texts()).toEqual(before);
    expect(readAll(home)[0]?.messages.map(({ text }) => text)).toEqual(before);
  });

  test("a takeover that isn't done yet", () => {
    const home = homeOf(
      ...[1, 2, 3].map((n) =>
        own([{ you: `Pool ${String(n)}` }], { id: ses(n), late: [] }),
      ),
    );
    // Version 2 goes from the last ID down. It has done the third and the second, and someone deleted the second there.
    change(home, (db) => {
      for (const n of [1, 2]) {
        db.query("DELETE FROM session_v2 WHERE id = ?").run(ses(n));
        db.query("DELETE FROM session_message WHERE session_id = ?").run(
          ses(n),
        );
      }
      db.query("UPDATE kv SET value = ?").run(
        JSON.stringify({ phase: "sessions", cursor: ses(2) }),
      );
    });
    const texts = () =>
      new Set(
        run(home, ["said", "pool", "--json"])
          .stdout.matchAll(/"text":"(Pool[^"]*)"/g)
          .map(([, text]) => text),
      );
    expect(texts()).toEqual(new Set(["Pool 1", "Pool 3"]));
    // It hasn't come to any session yet, or notes that in a way that past doesn't know.
    for (const value of ['{"phase":"sessions"}', "{}", "deploy"]) {
      change(home, (db) => db.query("UPDATE kv SET value = ?").run(value));
      expect(texts()).toEqual(new Set(["Pool 1", "Pool 2", "Pool 3"]));
    }
  });

  test("a session that only version 1 went on with is as new as that", () => {
    const home = homeOf(
      own([{ you: "One" }], {
        late: [{ you: "a" }, { you: "b" }],
        pace: 86_400,
      }),
    );
    expect(run(home, ["sessions"]).stdout).toContain("  2026-12-02 11:00\n");
  });

  test.each([true, false])(
    "the first form of version 2, a beta: with numbers %p",
    (isNumbered) => {
      const steps: Array<Step> = [
        { you: "Fix the pool" },
        { run: "bun test", prints: "1 fail", exit: 1 },
        { edits: `${W}/src/pool.ts` },
        { writes: `${W}/docs/pool.md` },
        { asks: "How big?", options: [["Small"]], answer: "Small" },
        { byHand: "ls", prints: "a pool" },
        { agent: "Done" },
      ];
      const later = homeOf(own(steps, { written: "inside" }));
      const home = homeOf(own(steps, { written: "inside" }));
      const beta = `${OPENCODE}/opencode-next.db`;
      fs.renameSync(path.join(home, FILE), path.join(home, beta));
      change(
        home,
        (db) => {
          db.run("ALTER TABLE session_v2 RENAME TO session");
          // What a tool noted had another name, and what your command printed was the text itself.
          db.run(
            `UPDATE session_message SET data = replace(data, '"metadata":', '"structured":')`,
          );
          db.run(
            "UPDATE session_message SET data = json_set(data, '$.output', json_extract(data, '$.output.output')) WHERE type = 'shell'",
          );
          if (isNumbered) return;
          const columns =
            "id, session_id, type, time_created, time_updated, data";
          for (const sql of [
            `CREATE TEMP TABLE kept AS SELECT ${columns} FROM session_message`,
            "DROP TABLE session_message",
            "CREATE TABLE session_message (id text PRIMARY KEY, session_id text NOT NULL, type text NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL)",
            "CREATE INDEX session_message_session_time_created_id_idx ON session_message (session_id, time_created, id)",
            `INSERT INTO session_message SELECT ${columns} FROM temp.kept`,
          ])
            db.run(sql);
        },
        beta,
      );
      const all = shown(home, ses(1), "--output");
      expect(all).toEqual(shown(later, ses(1), "--output"));
      expect(all.length).toBeGreaterThan(7);
      expect(run(home, ["said", "pool"]).stderr).toBe("");
    },
  );

  test("a session in two databases counts once, unless both went on", () => {
    const steps = [{ you: "One pool" }, { you: "Two pools" }];
    const more = [...steps, { you: "Three pools" }, { you: "Four pools" }];
    const beta = `${OPENCODE}/opencode-next.db`;
    const both = (one: typeof steps, two: typeof steps, taken: string) => {
      const home = homeOf(own(one));
      fs.copyFileSync(path.join(homeOf(own(two)), FILE), path.join(home, beta));
      change(home, (db) =>
        db
          .query("INSERT INTO kv VALUES ('migration.v1-v2', '{}', ?, ?)")
          .run(Date.parse(taken), Date.parse(taken)),
      );
      const { stdout } = run(home, ["said", "pool"]);
      const show = run(home, ["show", ses(1)]);
      expect([show.exitCode, show.stderr]).toEqual([0, ""]);
      return [last(stdout), show.stdout.split("pool").length - 1];
    };
    // The messages come at 10:00:00, 10:00:20, 10:00:40, and 10:01:00.
    const before = "2026-12-01T10:00:30.000Z";
    expect(both(steps, steps, before)).toEqual([
      "2 matches in 1 of 1 session.",
      2,
    ]);
    expect(both(more, steps, before)).toEqual([
      "4 matches in 1 of 1 session.",
      4,
    ]);
    expect(both(steps, more, before)).toEqual([
      "4 matches in 1 of 1 session.",
      4,
    ]);
    // Now each has a message that the other could lack.
    const early = "2026-12-01T10:00:10.000Z";
    expect(both(steps, more, early)).toEqual([
      "6 matches in 1 of 1 session.",
      4,
    ]);
  });

  test.each(["first", "inside"] as const)(
    "a session is as new as its last message: %s",
    (written) => {
      const steps = [{ you: "a pool" }, { you: "the pool" }];
      const home = homeOf(own(steps, { written, pace: 86_400 }));
      const { stdout } = run(home, ["sessions"]);
      expect(stdout).toContain(`  ${ses(1).slice(0, 12)}  2026-12-02 11:00\n`);
      const since = run(home, ["said", "pool", "--since", "2026-12-02"]);
      expect(last(since.stdout)).toBe("1 match in 1 of 1 session.");
    },
  );

  test("the messages of version 1 come by their time, and then by their ID", () => {
    const home = homeOf(
      own([], { written: "first" }),
      own([{ you: "pool" }], { id: ses(2), written: "first" }),
    );
    const db = new Database(path.join(home, FILE));
    const day = Date.parse("2026-12-03T10:00:00.000Z");
    for (const [id, days] of [
      ["msg_1", 1],
      ["msg_3", 0],
      ["msg_2", 0],
      ["msg_4", -1],
    ] as const) {
      const at = day + days * 86_400_000;
      db.query("INSERT INTO message VALUES (?, ?, ?, ?, ?)").run(
        id,
        ses(1),
        at,
        at,
        '{"role":"user"}',
      );
      db.query("INSERT INTO part VALUES (?, ?, ?, 1, 1, ?)").run(
        `prt_${id}`,
        id,
        ses(1),
        JSON.stringify({ type: "text", text: id }),
      );
    }
    db.close();
    expect(shown(home, ses(1)).map(({ text }) => text)).toEqual([
      "msg_4",
      "msg_2",
      "msg_3",
      "msg_1",
    ]);
    expect(run(home, ["sessions"]).stdout).toContain("  2026-12-04 11:00\n");
  });

  test("a title with line breaks and terminal codes stays on its line", () => {
    const home = homeOf(own([{ you: "a" }], { title: "The\n\u001b[31mpool" }));
    const { stdout } = run(home, ["sessions"]);
    expect(stdout).toMatch(/^web · OpenCode · The .*pool\n/);
    expect(stdout).not.toContain("\u001b");
  });

  test.each([
    ["New session - who pays", "New session - who pays"],
    ["Child session - 2026 plans", "Child session - 2026 plans"],
    ["New session - 2026-12-01T10:00:00.000Z", "The pool"],
    ["Child session - 2026-12-01T10:00:00.000Z", "The pool"],
    // What a copy of a session without a title is called.
    ["New session - 2026-12-01T10:00:00.000Z (fork #1)", "The pool"],
  ])("a title that the app made up isn't one: %s", (title, shown) => {
    const home = homeOf(own([{ you: "The pool" }], { title }));
    expect(run(home, ["sessions"]).stdout).toStartWith(
      `web · OpenCode · ${shown}\n`,
    );
  });

  test("the first message is the title until the app has one", () => {
    const { title: _, ...untitled } = own([{ you: "The pool" }]);
    for (const written of ["first", "inside"] as const)
      expect(
        run(homeOf({ ...untitled, written }), ["sessions"]).stdout,
      ).toContain("web · OpenCode · The pool\n");
  });

  test("new types of messages and parts are named, and new tools aren't", () => {
    const home = homeOf(
      own([
        { you: "hello" },
        raw({ type: "brand-new", text: "pool" }),
        raw({ type: "assistant", content: [{ type: "newer", text: "pool" }] }),
        raw({
          type: "assistant",
          content: [
            { ...start, name: "newest", state: { input: { text: "pool" } } },
          ],
        }),
      ]),
    );
    const { exitCode, stderr } = run(home, ["said", "pool"]);
    const at = `of session ${ses(1)} in ${home}/${FILE} may have your text, in a form that past doesn't know:`;
    expect([exitCode, stderr]).toEqual([
      1,
      `past: line 2 ${at} 'brand-new'\npast: line 3 ${at} 'newer'\n`,
    ]);
    expect(run(home, ["said", "hello"]).stderr).toBe("");
  });

  test("an index that leads to no row is damage, and is named", () => {
    for (const [written, table] of [
      ["first", "message"],
      ["first", "part"],
      ["inside", "session_message"],
      ["apart", "session_part"],
    ] as const) {
      const home = homeOf(
        own([{ you: "the pool" }, { agent: "a pool" }], { written }),
        story([{ you: "my pool" }]),
      );
      misnumbered(path.join(home, FILE), table);
      const { stdout, stderr } = run(home, ["said", "pool"]);
      expect(stderr).toBe(damagedIn(home, ses(1)));
      expect(stdout).toContain("my pool");
    }
  });

  /** The note about a session that can't be read. */
  const damagedIn = (home: string, id: string) =>
    `past: can't read session ${id} in ${path.join(home, FILE)}: the database is damaged\n`;

  test.each([
    ["first", "message_session_time_created_id_idx"],
    ["inside", "session_message_session_seq_idx"],
  ] as const)(
    "a bad entry for the last message of a session hides no other session: %s",
    (written, index) => {
      const home = homeOf(
        ...[1, 2, 3].map((n) =>
          own([{ you: "the pool" }, { agent: "a pool" }], {
            id: ses(n),
            written,
          }),
        ),
      );
      misfiled(path.join(home, FILE), index, ses(2), { nth: -1 });
      const { stdout, stderr } = run(home, ["said", "pool"]);
      expect(last(stdout)).toBe("4 matches in 2 of 3 sessions.");
      expect(stderr).toBe(damagedIn(home, ses(2)));
      expect(last(run(home, ["sessions"]).stdout)).toBe("3 sessions.");
    },
  );

  test("a deleted session that version 1 went on with is named when its last message can't be found", () => {
    const kept = [2, 3].map((n) =>
      own([{ you: "Another pool" }], { id: ses(n), late: [] }),
    );
    const late = [{ you: "A new pool" }];
    const home = homeOf(
      ...kept,
      own([{ you: "One pool" }], { late, deleted: true }),
    );
    misfiled(
      path.join(home, FILE),
      "message_session_time_created_id_idx",
      ses(1),
      { nth: -1 },
    );
    const { stdout, stderr } = run(home, ["said", "pool"]);
    expect(last(stdout)).toBe("2 matches in 2 of 3 sessions.");
    expect(stderr).toBe(damagedIn(home, ses(1)));
  });

  test("an entry that is smaller than those before it is damage", () => {
    const home = homeOf(
      own(Array.from({ length: 30 }, () => ({ you: "the pool" }))),
      own([{ you: "my pool" }], { id: ses(2) }),
    );
    const said = ["said", "pool", "--limit", "100"];
    expect(last(run(home, said).stdout)).toBe("31 matches in 2 of 2 sessions.");
    // The search for the first one looks at the entries 15, 7, 3, 1 and 0 only.
    misfiled(path.join(home, FILE), "session_message_session_seq_idx", ses(1), {
      nth: 10,
      smaller: true,
    });
    const { stdout, stderr } = run(home, said);
    expect(last(stdout)).toBe("1 match in 1 of 2 sessions.");
    expect(stderr).toBe(damagedIn(home, ses(1)));
  });

  // Neither app has one of these where the program looks. SQLite would use them for other questions.
  test.each([
    "(session_id, seq)\nWHERE type = 'user'",
    "(session_id, seq)WHERE(type = 'user')",
    "(session_id DESC, seq)",
    "(session_id, seq DESC)",
    "(session_id COLLATE NOCASE, seq)",
    "(session_id || type, seq)",
    "((data), session_id, seq)",
  ])("an index of another kind before those of the app: %s", (columns) => {
    // In the order of their bytes, and in another one when large and small letters are the same.
    const ids = ["ses_B", "ses_C", "ses_a"].map((id) => id.padEnd(30, "0"));
    const home = homeOf(
      ...ids.map((id) =>
        own([{ you: "the pool" }, { agent: "a pool" }, { agent: "my pool" }], {
          id,
        }),
      ),
    );
    change(home, (db) => {
      const all = db
        .query(
          "SELECT name, sql FROM sqlite_schema WHERE type = 'index' AND tbl_name = 'session_message' AND sql IS NOT NULL",
        )
        .values();
      for (const [name] of all) db.run(`DROP INDEX ${String(name)}`);
      db.run(`CREATE INDEX odd ON session_message ${columns}`);
      for (const [, sql] of all) db.run(String(sql));
    });
    const { stdout, stderr } = run(home, ["said", "pool"]);
    expect([last(stdout), stderr]).toEqual([
      "9 matches in 3 of 3 sessions.",
      "",
    ]);
    for (const id of ids)
      expect(shown(home, id).map(({ text }) => text)).toEqual([
        "the pool",
        "a pool",
        "my pool",
      ]);
  });

  test("a damaged message is named, and those around it are found", () => {
    const home = homeOf(
      own([
        { you: "pool one" },
        { raw: '{"type":"user","text":"pool two' },
        { you: "pool three" },
      ]),
    );
    const { stdout, stderr } = run(home, ["said", "pool"]);
    expect(last(stdout)).toBe("2 matches in 1 of 1 session.");
    expect(stderr).toBe(
      `past: line 2 of session ${ses(1)} in ${home}/${FILE} may have your text, but it isn't whole, so it was left out\n`,
    );
  });

  test("a message of many megabytes is searched, and one over the limit is named", () => {
    const long = "x ".repeat(5_000_000);
    const home = homeOf(
      own([
        { you: "first needle" },
        { you: `${long} needle` },
        { you: `${long}${long} needle` },
        { you: "last needle" },
      ]),
    );
    const { stdout, stderr } = run(home, ["said", "needle"]);
    expect(last(stdout)).toBe("3 matches in 1 of 1 session.");
    expect(stderr).toBe(
      `past: left out line 3 of session ${ses(1)} in ${home}/${FILE}, because it is longer than 16 MiB\n`,
    );
  });

  test("a message whose part is over the limit is named", () => {
    const steps = [{ you: "a needle" }, { agent: "x".repeat(17 << 20) }];
    const home = homeOf(
      own([...steps, { you: "b needle" }], { written: "apart" }),
    );
    const { stdout, stderr } = run(home, ["said", "needle"]);
    expect(last(stdout)).toBe("2 matches in 1 of 1 session.");
    expect(stderr).toContain("left out line 2 of ");
  });

  test("texts of every length, however the database splits them", () => {
    // With pages this small, most rows go on in other pages. Every second message has another field, and with it the
    // rows of one session are all even or all odd.
    for (const [pageSize, least] of [
      [512, 330],
      [512, 331],
      [1024, 330],
    ] as const) {
      const lengths = Array.from({ length: 900 }, (_, i) => least + i);
      const steps = lengths.map((n) => ({ you: `${"x".repeat(n)}end` }));
      const home = homeKept({ pageSize }, own(steps, { pace: 1 }));
      const { stdout } = run(home, [
        "said",
        "xend",
        "--json",
        "--limit",
        "1000",
      ]);
      const found = [...stdout.matchAll(/"text":"(x+)end"/g)].map(
        ([, text = ""]) => text.length,
      );
      expect(found.toSorted((a, b) => a - b)).toEqual(lengths);
    }
  });

  test("IDs of every length, however the index splits them", () => {
    const stories = Array.from({ length: 700 }, (_, i) =>
      own([{ you: "pool" }], {
        id: `ses_${String(i).padStart(3, "0")}${"x".repeat(i)}`,
      }),
    );
    const home = homeKept({ pageSize: 512 }, ...stories);
    const { stdout, stderr } = run(home, ["said", "pool"]);
    expect(last(stdout)).toStartWith("700 matches in 700 of 700 sessions. ");
    expect(stderr).toBe("");
  });

  test("messages of no session, and columns of any kind, are in nobody's way", () => {
    const home = homeOf(own([{ you: "the pool" }, { agent: "a pool" }]));
    const db = new Database(path.join(home, FILE));
    db.run(
      `CREATE TABLE copy AS SELECT *, x'' AS no_bytes FROM session_message`,
    );
    db.run("DROP TABLE session_message");
    db.run("ALTER TABLE copy RENAME TO session_message");
    // An index has the first of these before the texts, and the others after them. A search by halves meets both.
    db.transaction(() => {
      for (const [id, count] of [
        ["NULL", 40],
        ["x'ff'", 9],
      ] as const)
        for (let i = 0; i < count; i++)
          db.run(
            `INSERT INTO session_message SELECT id, ${id}, type, ${String(i)}, 1, 1, data, no_bytes FROM session_message LIMIT 1`,
          );
    })();
    db.run("CREATE INDEX of_session ON session_message (session_id, seq)");
    db.close();
    const { stdout, stderr } = run(home, ["said", "pool"]);
    expect([last(stdout), stderr]).toEqual([
      "2 matches in 1 of 1 session.",
      "",
    ]);
  });

  test("no session yet, and a database that isn't there, are no trouble", () => {
    const home = homeOf(own([{ you: "pool" }]));
    const db = new Database(path.join(home, FILE));
    db.run("DELETE FROM session_v2");
    db.close();
    for (const env of [{}, { OPENCODE_DB: "none.db" }]) {
      const { exitCode, stderr } = run(home, ["said", "pool"], env);
      expect(exitCode).toBe(1);
      expect(stderr).toStartWith("past: there are no logs in ");
    }
  });

  test("where the databases can be", () => {
    const home = homeOf(own([{ you: "The usual pool" }]));
    const folder = path.join(home, OPENCODE);
    const [other] = fs.readdirSync(folder);
    expect(other).toBe("opencode.db");
    const second = homeOf(own([{ you: "The other pool" }], { id: ses(2) }));
    fs.copyFileSync(path.join(second, FILE), `${folder}/opencode-pr-12.db`);
    for (const name of ["opencode.db.bak", "other.db", "opencode-pr-12.db-old"])
      fs.writeFileSync(path.join(folder, name), "no database");
    const said = (env: Record<string, string>, at = home) => {
      const { stdout, stderr } = run(at, ["said", "pool"], env);
      return [last(stdout), stderr];
    };
    expect(said({})).toEqual(["2 matches in 2 of 2 sessions.", ""]);
    const one = ["1 match in 1 of 1 session.", ""];
    expect(said({ OPENCODE_DB: "opencode-pr-12.db" })).toEqual(one);
    expect(said({ OPENCODE_DB: path.join(second, FILE) })).toEqual(one);
    expect(
      said({ XDG_DATA_HOME: path.join(second, ".local/share") }, "/nowhere"),
    ).toEqual(one);
  });

  test.each(["none", "beside", "shared"] as const)(
    "a link to a database, whose log lies beside the file itself: %s",
    (log) => {
      const home = homeKept(
        { log },
        own([{ you: "One pool" }, { you: "Two pools" }]),
      );
      const folder = path.join(home, OPENCODE);
      const elsewhere = path.join(home, "elsewhere");
      fs.renameSync(folder, elsewhere);
      fs.mkdirSync(folder);
      fs.symlinkSync(
        path.join(elsewhere, "opencode.db"),
        path.join(folder, "opencode.db"),
      );
      const { stdout, stderr } = run(home, ["said", "pool"]);
      expect([last(stdout), stderr]).toEqual([
        "2 matches in 1 of 1 session.",
        "",
      ]);
    },
  );

  test.each([12, 255])("%i bytes of each page can be reserved", (reserved) => {
    const words = (n: number) => `pool ${"deploy it ".repeat(n)}`.trim();
    // Some of these fill a page, and some go on in others.
    const texts = [1, 380, 385, 390, 395, 400, 900, 9000].map(words);
    const home = homeOf(own(texts.map((you) => ({ you }))));
    change(home, (db) => {
      db.fileControl(38, new Int32Array([reserved, 0]));
      db.run("VACUUM");
    });
    expect(fs.readFileSync(path.join(home, FILE))[20]).toBe(reserved);
    expect(shown(home, ses(1)).map(({ text }) => text)).toEqual(texts);
  });

  test("two databases of the same size and time are two", () => {
    const home = homeOf(own([{ you: "One pool" }]));
    const other = homeOf(own([{ you: "Two pool" }], { id: ses(2) }));
    const files = [FILE, `${OPENCODE}/opencode-dev.db`].map((name) =>
      path.join(home, name),
    );
    const [first = "", second = ""] = files;
    fs.copyFileSync(path.join(other, FILE), second);
    for (const file of files) fs.utimesSync(file, 1, 1);
    expect(fs.statSync(second).size).toBe(fs.statSync(first).size);
    const { stdout } = run(home, ["said", "pool"]);
    expect(last(stdout)).toBe("2 matches in 2 of 2 sessions.");
    expect(stdout).toContain("One pool");
    expect(stdout).toContain("Two pool");
  });

  test("a path of a database needs the ID when there are more sessions in it", () => {
    const one = homeOf(own([{ you: "pool" }]));
    expect(run(one, ["show", path.join(one, FILE)]).stdout).toContain("pool\n");
    const two = homeOf(own([{ you: "pool" }]), own([], { id: ses(2) }));
    const { exitCode, stderr } = run(two, ["show", path.join(two, FILE)]);
    expect(exitCode).toBe(2);
    expect(stderr).toContain(ses(1));
  });
});

describe("a file that someone made to keep the program busy", () => {
  /**
   * Makes every cell in the only page of `name` lead to its first row, whose text goes on in a page that leads to itself.
   * So a small file seems to have much more in it than its length.
   */
  const inflated = (
    name: "session_v2" | "i",
    length: number,
    order: "seq" | "id" = "seq",
  ) => {
    const home = homeOf();
    const file = path.join(home, FILE);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const db = new Database(file, { create: true });
    const size = 65_536;
    db.run(`PRAGMA page_size = ${String(size)}`);
    db.run(
      "CREATE TABLE session_v2 (id text, directory text, title text, time_updated integer)",
    );
    db.run(
      "CREATE TABLE session_message (id text, session_id text, type text, seq integer, time_created integer, time_updated integer, data text)",
    );
    db.run(`CREATE INDEX i ON session_message (session_id, ${order})`);
    const long = "x".repeat(length);
    db.query("INSERT INTO session_v2 VALUES ('ses_1', '/w', ?, 1)").run(
      name === "i" ? "T" : long,
    );
    db.query(
      "INSERT INTO session_message VALUES ('m', 'ses_1', 'user', 1, 1, 1, ?)",
    ).run(long);
    // A second session, whose last message is newer than its own row says.
    if (order === "id") {
      db.run("INSERT INTO session_v2 VALUES ('ses_2', '/w', 'T', 1)");
      db.run(
        "INSERT INTO session_message VALUES ('n', 'ses_2', 'user', 1, 1, 1764579600000, '{}')",
      );
    }
    const rows = db
      .query("SELECT name, rootpage FROM sqlite_schema")
      .values()
      .map(([of, page]) => [String(of), (Number(page) - 1) * size] as const);
    const roots = new Map(rows);
    db.close();
    const bytes = fs.readFileSync(file);
    // The last page that the long text goes on in leads to itself, and the length of the text says that more come.
    const start = roots.get(name) ?? 0;
    const cell = bytes.readUInt16BE(start + 8);
    const cells = 1000;
    const second = order === "id" ? bytes.readUInt16BE(start + 10) : cell;
    bytes.writeUInt16BE(cells, start + 3);
    for (let i = 0; i < cells; i++)
      bytes.writeUInt16BE(i === cells - 1 ? second : cell, start + 8 + 2 * i);
    fs.writeFileSync(file, bytes);
    fs.utimesSync(file, 1, 1);
    return home;
  };

  test("an index with a thousand entries for one message", () => {
    const home = inflated("i", 3_000_000);
    const { exitCode, stdout, stderr } = run(home, ["said", "pool"]);
    expect([exitCode, stdout, stderr]).toEqual([
      2,
      "No match in 1 session.\n",
      `past: can't read session ses_1 in ${path.join(home, FILE)}: the database is damaged\n`,
    ]);
  });

  test("one such session leaves the others their time", () => {
    const home = inflated("i", 3_000_000, "id");
    const { stdout } = run(home, ["sessions", "--json"]);
    const all = stdout.trim().split("\n");
    expect(all.map((line): unknown => JSON.parse(line))).toMatchObject([
      { session: "ses_2", time: "2025-12-01T09:00:00.000Z" },
      { session: "ses_1" },
    ]);
  });

  test("a table with a thousand entries for one title", () => {
    const home = inflated("session_v2", 3_000_000);
    const { exitCode, stderr } = run(home, ["sessions"]);
    expect([exitCode, stderr]).toEqual([
      2,
      `past: can't read ${path.join(home, FILE)}: the database is damaged\n`,
    ]);
  });
});

describe("the databases that apps write to", () => {
  const sessions = [
    own([{ you: "The pool" }, { agent: "Yes, the pool" }]),
    own([{ you: "Go" }, { you: "The pool of old" }], {
      id: ses(2),
      written: "first",
    }),
    story([{ you: "The pool" }], {
      app: "antigravity",
      id: "3d1f8a11-4b0e-4c55-9d0a-2f6f7c1e52d0",
    }),
  ];
  const ANSWER = "4 matches in 3 of 3 sessions.";
  /** What the folder holds, down to the last byte. */
  const state = (home: string) =>
    fs
      .readdirSync(home, { recursive: true, encoding: "utf8" })
      .toSorted()
      .map((name) => {
        const file = path.join(home, name);
        const { mtimeMs, ctimeMs, size, mode, ino } = fs.statSync(file);
        const hash = fs.statSync(file).isFile()
          ? Bun.hash(fs.readFileSync(file)).toString()
          : "";
        return [name, mtimeMs, ctimeMs, size, mode, ino, hash];
      });

  test.each(["none", "beside", "shared"] as const)(
    "stay as they are: log %s",
    (kept) => {
      for (const pageSize of [512, 4096, 65_536]) {
        const home = homeKept({ log: kept, pageSize }, ...sessions);
        const before = state(home);
        const ask = () => {
          for (const args of [
            ["said", "pool"],
            ["ran", "--output", "a"],
            ["touched", "src/"],
            ["sessions", "--project", "web"],
            ["show", ses(1)],
          ])
            expect(run(home, args).stderr).toBe("");
          return last(run(home, ["said", "pool"]).stdout);
        };
        expect(ask()).toBe(ANSWER);
        expect(state(home)).toEqual(before);
        // Not even a lock is possible here.
        const folder = path.join(home, OPENCODE);
        for (const name of fs.readdirSync(folder))
          fs.chmodSync(path.join(folder, name), 0o444);
        fs.chmodSync(folder, 0o555);
        const locked = state(home);
        expect(ask()).toBe(ANSWER);
        expect(state(home)).toEqual(locked);
        fs.chmodSync(folder, 0o755);
      }
    },
    60_000,
  );

  const damaged = (change: (bytes: Buffer) => Buffer): Array<LogFile> => {
    const home = homeOf(...sessions);
    const claude = homeOf(story([{ you: "The pool" }]));
    const file = path.join(home, FILE);
    return [
      { path: FILE, bytes: change(fs.readFileSync(file)) },
      ...fs
        .readdirSync(claude, { recursive: true, encoding: "utf8" })
        .filter((name) => name.endsWith(".jsonl"))
        .map((name) => ({
          path: name,
          bytes: new Uint8Array(fs.readFileSync(path.join(claude, name))),
        })),
    ];
  };
  test.each([
    ["it isn't a database that past knows", () => Buffer.from("no database")],
    ["it isn't a database that past knows", (b: Buffer) => b.fill("x", 0, 9)],
    [
      "it isn't a database that past knows",
      // In UTF-16.
      (b: Buffer) => Buffer.from(b.with(59, 2)),
    ],
    [
      "it isn't a database that past knows",
      // In a form that a later SQLite may bring.
      (b: Buffer) => Buffer.from(b.with(19, 3)),
    ],
    ["the database is damaged", (b: Buffer) => b.subarray(0, 4096)],
    ["the database is damaged", (b: Buffer) => b.fill(0, 100, 200)],
  ])("one that can't be read is named: %s", (why, change) => {
    const home = homeWith(damaged(change));
    const { exitCode, stdout, stderr } = run(home, ["said", "pool"]);
    expect([exitCode, last(stdout)]).toEqual([0, "1 match in 1 of 1 session."]);
    expect(stderr).toBe(`past: can't read ${home}/${FILE}: ${why}\n`);
    expect(run(home, ["said", "nothing like it"]).exitCode).toBe(2);
  });

  test("pages that lead round in a circle don't hold it up", () => {
    const long = Array.from({ length: 40 }, () => ({
      you: "pool ".repeat(80),
    }));
    for (const wanted of [
      "session_message",
      "session_message_session_seq_idx",
    ]) {
      const home = homeKept({ pageSize: 512 }, own(long));
      const file = path.join(home, FILE);
      const db = new Database(file);
      const { root } = db
        .query<{ root: number }, string>(
          "SELECT rootpage root FROM sqlite_schema WHERE name = ?",
        )
        .get(wanted) ?? { root: 0 };
      db.close();
      const bytes = fs.readFileSync(file);
      const page = (root - 1) * 512;
      // Each page below the first one is that one again.
      expect([2, 5]).toContain(bytes[page] ?? 0);
      const cells = bytes.readUInt16BE(page + 3);
      for (let i = 0; i < cells; i++)
        bytes.writeUInt32BE(root, page + bytes.readUInt16BE(page + 12 + 2 * i));
      bytes.writeUInt32BE(root, page + 8);
      fs.writeFileSync(file, bytes);
      const { exitCode, stderr } = run(home, ["said", "pool"]);
      expect([wanted, exitCode]).toEqual([wanted, 2]);
      expect(stderr).toContain("the database is damaged");
    }
  });

  test("a session of Antigravity whose folder can't be told is found without one", () => {
    const home = homeOf(
      story([{ you: "pool" }], {
        app: "antigravity",
        id: "3d1f8a11-4b0e-4c55-9d0a-2f6f7c1e52d0",
      }),
    );
    const file = path.join(
      home,
      ".gemini/antigravity/conversation_summaries.db",
    );
    for (const list of [
      "",
      "null",
      "[]",
      "[7]",
      "{",
      '["vscode-remote://a/web"]',
    ]) {
      const db = new Database(file);
      db.query("UPDATE conversation_summaries SET workspace_uris = ?").run(
        list,
      );
      db.close();
      const { stdout, stderr } = run(home, ["said", "pool"]);
      expect([list, stdout.split("\n")[0], stderr]).toEqual([
        list,
        "(unknown folder) · Antigravity · Pool",
        "",
      ]);
    }
    fs.writeFileSync(file, "");
    expect(run(home, ["said", "pool"]).stderr).toBe("");
  });

  test("one of another program is named, and one that is still empty isn't", () => {
    const home = homeOf();
    fs.mkdirSync(path.join(home, OPENCODE), { recursive: true });
    const file = path.join(home, FILE);
    fs.writeFileSync(file, "");
    const { exitCode, stderr } = run(home, ["said", "pool"]);
    expect(exitCode).toBe(1);
    expect(stderr).toStartWith("past: there are no logs in ");
    const db = new Database(file);
    db.run("CREATE TABLE notes (a)");
    db.close();
    expect(run(home, ["said", "pool"]).stderr).toBe(
      `past: can't read ${home}/${FILE}: it isn't a database that past knows\n`,
    );
    // Sessions whose messages are in no table, or only in that of the other version.
    for (const tables of [["session"], ["session_v2", "message"]]) {
      const strange = homeOf(own([{ you: "pool" }], { written: "first" }));
      change(strange, (db) => {
        for (const name of ["session", "message"])
          if (!tables.includes(name)) db.run(`DROP TABLE ${name}`);
        if (tables.includes("session_v2"))
          db.run("CREATE TABLE session_v2 (id text PRIMARY KEY)");
      });
      const answer = run(strange, ["said", "pool"]);
      expect(answer.exitCode).toBe(2);
      expect(answer.stderr).toEndWith(
        ": it isn't a database that past knows\n",
      );
    }
  });

  test("a change that was never finished gets a note, because only the app can take it back", () => {
    const home = homeOf(...sessions);
    const journal = Buffer.alloc(512);
    Buffer.from([0xd9, 0xd5, 0x05, 0xf9, 0x20, 0xa1, 0x63, 0xd7]).copy(journal);
    fs.writeFileSync(path.join(home, `${FILE}-journal`), journal);
    const { stdout, stderr } = run(home, ["said", "pool"]);
    expect(last(stdout)).toBe("1 match in 1 of 1 session.");
    expect(stderr).toBe(`past: can't read ${home}/${FILE}: ${CHANGING}\n`);
    // The app leaves such a file behind, and has made its start empty.
    fs.writeFileSync(path.join(home, `${FILE}-journal`), Buffer.alloc(512));
    expect(last(run(home, ["said", "pool"]).stdout)).toBe(ANSWER);
  });

  test("random damage never stops it", () => {
    const codes = new Set<number | null>();
    for (let seed = 1; seed <= 12; seed++) {
      const home = homeKept(
        { log: seed % 2 === 0 ? "shared" : "none", pageSize: 512 },
        ...sessions,
      );
      const file = path.join(home, seed % 4 === 0 ? `${FILE}-wal` : FILE);
      const bytes = fs.readFileSync(file);
      for (let i = 0; i < 30; i++)
        bytes[(Math.imul(seed * 31 + i, 0x9e3779b1) >>> 0) % bytes.length] =
          (seed * 37 + i * 11) % 256;
      fs.writeFileSync(file, bytes);
      for (const args of [["said", "a"], ["sessions"], ["touched", "src/"]])
        codes.add(run(home, args).exitCode);
    }
    expect([...codes].every((c) => c === 0 || c === 1 || c === 2)).toBe(true);
  }, 60_000);

  test.each(["first", "inside", "late"] as const)(
    "a long session that grows while it is read has each message once: %s",
    async (written) => {
      // The last kind is a session that version 2 took over and that version 1 went on with.
      const home = homeOf(
        own([{ you: "0 pool" }], {
          id: "ses_1",
          ...(written === "late" ? { late: [] } : { written }),
        }),
      );
      const db = new Database(path.join(home, FILE));
      db.run("PRAGMA journal_mode = WAL");
      const day = Date.parse("2026-12-03T10:00:00.000Z");
      const add = (id: string, at: number, text: string) => {
        if (written === "inside") {
          db.query(
            "INSERT INTO session_message VALUES (?, 'ses_1', 'user', ?, 1, 1, ?)",
          ).run(id, at, JSON.stringify({ text }));
          return;
        }
        db.query("INSERT INTO message VALUES (?, 'ses_1', ?, 1, ?)").run(
          id,
          day + at,
          '{"role":"user"}',
        );
        db.query("INSERT INTO part VALUES (?, ?, 'ses_1', 1, 1, ?)").run(
          `prt_${id}`,
          id,
          JSON.stringify({ type: "text", text }),
        );
      };
      let n = 0;
      const grow = (count: number) => {
        db.transaction(() => {
          for (let i = 0; i < count; i++) {
            n += 1;
            const text = `${String(n)} pool ${"x".repeat(9000)}`;
            add(`msg_${String(n)}`, n + 9, text);
          }
        })();
      };
      grow(300);
      let least = 0;
      const until = Date.now() + 3000;
      while (Date.now() < until) {
        const child = Bun.spawn(
          [PROGRAM, "said", "--json", "--limit", "1000", "pool"],
          { env: { HOME: home }, stdout: "pipe", stderr: "pipe" },
        );
        const out = new Response(child.stdout).text();
        const err = new Response(child.stderr).text();
        while (child.exitCode === null && n < 900) {
          grow(1);
          await Bun.sleep(1);
        }
        expect(await err).toBe("");
        const lines = [
          ...(await out).matchAll(/"line":(\d+),.*?"text":"(\d+) pool/g),
        ].map(([, line, text]) => [Number(line), Number(text)] as const);
        const numbers = lines.map(([, text]) => text).toSorted((a, b) => a - b);
        expect(numbers).toEqual(numbers.map((_, i) => i));
        // The made-up session that only version 1 has gets a summary as its second message.
        const more = written === "first" ? 2 : 1;
        expect(
          lines.every(
            ([line, text]) => line === text + (text === 0 ? 1 : more),
          ),
        ).toBe(true);
        expect(numbers.length).toBeGreaterThanOrEqual(Math.max(least, 301));
        least = numbers.length;
      }
      db.close();
    },
    60_000,
  );

  test.each(["wal", "delete"])(
    "an answer is always from one moment while another program writes: %s",
    async (mode) => {
      const home = homeOf(own([{ you: "left -1" }], { id: "ses_1" }));
      const file = path.join(home, FILE);
      const writer = Bun.spawn([
        process.execPath,
        path.join(import.meta.dirname, "writer.ts"),
        file,
        mode,
        "6",
      ]);
      let answers = 0;
      let tries = 0;
      let newest = -1;
      while (writer.exitCode === null) {
        tries += 1;
        const child = Bun.spawn(
          [PROGRAM, "said", "--json", "--limit", "1000", "--", " "],
          { env: { HOME: home }, stdout: "pipe", stderr: "pipe" },
        );
        const [stdout, stderr, code] = await Promise.all([
          new Response(child.stdout).text(),
          new Response(child.stderr).text(),
          child.exited,
        ]);
        if (stderr !== "") {
          // It can be busy all the time, and then the answer says so.
          expect(stderr).toContain(CHANGING);
          expect(code).toBe(2);
          continue;
        }
        const pairs = new Map<number, string>();
        for (const [, side = "", n = ""] of stdout.matchAll(
          /"text":"(left|right) (\d+)/g,
        ))
          pairs.set(Number(n), `${pairs.get(Number(n)) ?? ""}${side} `);
        const numbers = [...pairs.keys()].toSorted((a, b) => a - b);
        expect(new Set(pairs.values()).size).toBeLessThanOrEqual(1);
        const [least = 0] = numbers;
        expect(numbers).toEqual(numbers.map((_, i) => least + i));
        const most = numbers.at(-1) ?? -1;
        expect(most).toBeGreaterThanOrEqual(newest);
        newest = most;
        answers += 1;
      }
      expect(await writer.exited).toBe(0);
      expect(tries).toBeGreaterThan(3);
      expect(answers).toBeGreaterThan(0);
      expect(newest).toBeGreaterThan(20);
    },
    60_000,
  );
});
