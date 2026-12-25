/** Checks the built program on the threads of T3 Code. */
import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import * as path from "node:path";
import { PROGRAM, run } from "./compare.ts";
import { filesOf } from "./files.ts";
import { EVERY_THREAD, threadFormsIn } from "./forms.ts";
import { homes, ID, last, shown, story } from "./homes.ts";
import type { InT3, Step, Story } from "./made-up-logs.ts";
import seen from "./t3-forms.json";

const { homeOf, homeWith } = homes();

const W = "/home/ada/web";
const THREAD = "4a5c2f0e-1b7d-4c1e-9a63-2f1d0c9b8e77";
const LINK =
  "https://app.t3.codes/threads/0f6b2c4e-9d1a-4a77-8b25-61c3d5e7f901/";
/** A thread, whose app has a log of it unless it is `gone`. */
const inT3 = (
  steps: ReadonlyArray<Step>,
  t3: Partial<InT3> = {},
  more: Partial<Story> = {},
) =>
  story(steps, {
    t3: { thread: THREAD, title: "Mend the pool", ...t3 },
    ...more,
  });
const apart = (n: number) => `${String(n)}d1f8a11-4b0e-4c55-9d0a-2f6f7c1e52d0`;

const STEPS: ReadonlyArray<Step> = [
  { you: "Fix the pool" },
  { agent: "On it" },
  { hears: "Mind the queue", sender: "someone" },
  { thinks: "The pool is small" },
  { run: "bun test", prints: "1 fail", complains: "late", exit: 1 },
  { run: "ls", prints: "", exit: 0 },
  { run: "sleep 9", prints: "" },
  { run: "rm -r lib", prints: "", refused: "person" },
  { reads: `${W}/src/pool.ts` },
  { edits: `${W}/src/pool.ts` },
  { edits: `${W}/src/other.ts`, fails: true },
  { edits: `${W}/a.ts`, renamed: `${W}/b.ts` },
  { writes: `${W}/docs/pool.md` },
  { deletes: `${W}/c.ts` },
  {
    asks: "How big?",
    options: [["Small", "one file"], ["Large"]],
    answer: "Fine",
  },
  { plans: "1. Make it bigger" },
  { sends: "Look at the queue", receiver: "It is short" },
  { agent: "Done" },
];

describe("a thread whose app has no log of it", () => {
  test.each([
    ["claude", undefined, "Claude Code in T3 Code"],
    ["codex", undefined, "Codex in T3 Code"],
    ["antigravity", undefined, "Antigravity in T3 Code"],
    ["opencode", undefined, "OpenCode in T3 Code"],
    ["claude", "cursor", "Cursor in T3 Code"],
    ["claude", "githubCopilot", "GitHub Copilot in T3 Code"],
    ["claude", "brandNew", "brandNew in T3 Code"],
  ] as const)("everything that it can hold: %s %s", (app, agent, name) => {
    const home = homeOf(
      inT3(
        STEPS,
        { gone: true, ...(agent === undefined ? {} : { agent }) },
        { app },
      ),
    );
    // Claude Code tells T3 Code only how some of the commands ended that failed, and moves and deletes files with others.
    const isClaude = agent === undefined && app === "claude";
    const isCodex = agent === undefined && app === "codex";
    const canMove = agent !== undefined || isCodex || app === "opencode";
    // The others don't tell T3 Code that a command was refused, so it failed there.
    const knowsRefused = isClaude || isCodex;
    expect(shown(home, THREAD, "--output")).toEqual(
      [
        { role: "you", text: "Fix the pool" },
        { role: "agent", text: "On it" },
        { role: "lead agent", text: "Mind the queue" },
        {
          command: "bun test",
          result: "failed",
          exit: 1,
          output: "1 fail\nlate",
        },
        { command: "ls", result: "ok", ...(isClaude ? {} : { exit: 0 }) },
        { command: "sleep 9", result: "ended" },
        {
          command: "rm -r lib",
          result: knowsRefused ? "refused" : "failed",
        },
        // Codex reads files with commands.
        ...(isCodex ? [] : [{ file: `${W}/src/pool.ts`, how: "read" }]),
        { file: `${W}/src/pool.ts`, how: "changed" },
        ...(canMove
          ? [
              // The other apps copied it.
              {
                file: `${W}/a.ts`,
                how: agent === undefined ? "changed" : "read",
              },
              { file: `${W}/b.ts`, how: "created" },
            ]
          : []),
        { file: `${W}/docs/pool.md`, how: "created" },
        ...(canMove ? [{ file: `${W}/c.ts`, how: "deleted" }] : []),
        {
          role: "agent",
          text: "How big?\n- Small: one file\n- Large: A choice",
        },
        { role: "you", text: "Fine" },
        { role: "agent", text: "1. Make it bigger" },
        { role: "agent", text: "Look at the queue" },
        { role: "agent", text: "It is short" },
        { role: "agent", text: "Done" },
      ].map((entry) => ({ project: W, title: "Mend the pool", ...entry })),
    );
    const { stdout, stderr } = run(home, ["ran", "bun test"]);
    expect(stderr).toBe("");
    expect(stdout).toContain(`web · ${name} · Mend the pool\n`);
    expect(stdout).toContain(`  open again: ${LINK}${THREAD}\n`);
    expect(stdout).not.toContain(isCodex ? "bash -lc" : "in T3 Code:");
    expect(
      run(home, ["ran", "--failed", "--json"])
        .stdout.trim()
        .split("\n")
        .map((line) => {
          const value: unknown = JSON.parse(line);
          return value;
        }),
    ).toMatchObject(
      [...(knowsRefused ? [] : ["rm -r lib"]), "bun test"].map((command) => ({
        app: (agent ?? app).toLowerCase(),
        session: THREAD,
        thread: THREAD,
        link: `${LINK}${THREAD}`,
        command,
      })),
    );
    // What T3 Code writes itself, and its notes about what happened.
    expect(run(home, ["said", "deploy"]).exitCode).toBe(1);
    expect(run(home, ["ran", "deploy"]).exitCode).toBe(1);
    expect(last(run(home, ["touched", "src/pool.ts"]).stdout)).toBe(
      `${isCodex ? "1 match" : "2 matches"} in 1 of 1 session.`,
    );
    expect(run(home, ["touched", "other.ts"]).exitCode).toBe(1);
  });

  test("the first message is the title until T3 Code has one", () => {
    for (const title of ["New thread", "Untitled thread"])
      expect(
        run(homeOf(inT3(STEPS, { gone: true, title })), ["sessions"]).stdout,
      ).toContain("web · Claude Code in T3 Code · Fix the pool\n");
  });

  test("a long output is searched when that is asked for, and what stands behind it is found", () => {
    const home = homeOf(
      inT3(
        [
          {
            run: "bun run build",
            prints: `${"some words of output ".repeat(4000)}needle`,
            exit: 1,
          },
          { run: "bun run deploy", prints: "x".repeat(40_000), exit: 0 },
          { reads: `${W}/a.ts`, prints: "y".repeat(40_000) },
        ],
        { gone: true },
        { app: "antigravity" },
      ),
    );
    expect(run(home, ["ran", "needle"]).exitCode).toBe(1);
    expect(last(run(home, ["ran", "needle", "--output"]).stdout)).toBe(
      "1 match in 1 of 1 session.",
    );
    expect(run(home, ["ran", "--failed"]).stdout).toContain("exit 1");
    expect(run(home, ["ran", "deploy"]).stdout).toContain("bun run deploy");
    expect(last(run(home, ["touched", "a.ts"]).stdout)).toBe(
      "1 match in 1 of 1 session.",
    );
    expect(run(home, ["ran", "words of"]).stderr).toBe("");
  });

  test("the numbers of its entries lead back to them", () => {
    const home = homeOf(inT3(STEPS, { gone: true }));
    const { stdout } = run(home, ["ran", "bun test"]);
    const place = /^ +(\S+:\d+) /m.exec(stdout)?.[1] ?? "";
    expect(place).toStartWith("4a5c2f0e:");
    const around = run(home, ["show", place]).stdout;
    expect(around).toContain("bun test");
    expect(around).toContain("On it");
    expect(around).not.toContain("Done");
  });
});

describe("a thread whose app has a log of it", () => {
  test.each(["claude", "codex", "antigravity", "opencode"] as const)(
    "everything counts once, and comes from the log: %s",
    (app) => {
      const id = app === "opencode" ? "ses_1f3a9c1b2d4eQmZkT7vXw0LpR1" : ID;
      const steps: ReadonlyArray<Step> = [
        { you: "Fix the pool" },
        { run: "bun test", prints: "ok", exit: 0 },
        { writes: `${W}/a.ts` },
      ];
      const home = homeOf(inT3(steps, {}, { app, id, title: "Pool" }));
      const said = run(home, ["said", "pool"]);
      expect([last(said.stdout), said.stderr]).toEqual([
        "1 match in 1 of 1 session.",
        "",
      ]);
      expect(said.stdout).toContain(" in T3 Code · Mend the pool\n");
      // No command opens a session of Antigravity's app.
      const words = app === "antigravity" ? "open again" : "in T3 Code";
      expect(said.stdout).toContain(`${words}: ${LINK}${THREAD}\n`);
      expect(last(run(home, ["ran", "bun"]).stdout)).toBe(
        "1 match in 1 of 1 session.",
      );
      expect(last(run(home, ["touched", "a.ts"]).stdout)).toBe(
        "1 match in 1 of 1 session.",
      );
      expect(last(run(home, ["sessions"]).stdout)).toBe("1 session.");
      // Both IDs name it.
      const whole = shown(home, id);
      expect(whole).toHaveLength(3);
      expect(shown(home, THREAD)).toEqual(whole);
      expect(shown(home, THREAD.slice(0, 8))).toEqual(whole);
      const [line = ""] = run(home, ["said", "pool", "--json"]).stdout.split(
        "\n",
      );
      expect(JSON.parse(line)).toMatchObject({
        app,
        session: id,
        thread: THREAD,
        title: "Mend the pool",
        link: `${LINK}${THREAD}`,
      });
    },
  );

  test("of two sessions in one thread, only the one without a log comes from T3 Code", () => {
    const home = homeOf(
      inT3(
        [{ you: "Fix the pool" }, { agent: "The pool is fixed" }],
        {},
        { id: apart(1) },
      ),
      inT3(
        [{ you: "Now test the pool" }],
        { gone: true },
        { id: apart(2), app: "codex", start: "2026-12-02T10:00:00.000Z" },
      ),
    );
    const { stdout } = run(home, ["said", "pool"]);
    expect(last(stdout)).toBe("3 matches in 1 of 1 session.");
    expect(stdout).toContain("Codex in T3 Code");
    expect(stdout).toContain("Claude Code in T3 Code");
  });

  test("the ID of a thread with more sessions gives those to choose from", () => {
    const home = homeOf(
      inT3(STEPS, {}, { id: apart(1) }),
      inT3(STEPS, {}, { id: apart(2) }),
    );
    const { stderr, exitCode } = run(home, ["show", THREAD]);
    expect(exitCode).toBe(2);
    expect(stderr).toBe(
      `past: 2 sessions ran in the thread '${THREAD}'. Write the ID of one instead:\npast: ${apart(1)}\npast: ${apart(2)}\n`,
    );
    expect(run(home, ["show", "4a5c"]).stderr).toContain(
      "2 sessions ran in threads that start with '4a5c'.",
    );
    expect(run(home, ["show", `${THREAD}:3`]).exitCode).toBe(2);
  });
});

const P = "orchestration_v2_projection_";
const change = (home: string, ...statements: ReadonlyArray<string>) => {
  const db = new Database(path.join(home, ".t3/userdata/statev2.sqlite"));
  for (const statement of statements) db.run(statement);
  db.close();
};

describe("a thread of which some runs have a log", () => {
  const first = [{ you: "Fix the pool" }, { agent: "On it" }];
  const second = [{ you: "Now test the pool" }, { agent: "It holds" }];
  /** The app went on under another ID, as Claude Code does after a compaction in the background. */
  const twice = (gone: boolean) =>
    homeOf(
      inT3(first, { gone, renamed: apart(2) }, { id: apart(1) }),
      inT3(
        second,
        {},
        { id: apart(2), start: "2026-12-02T10:00:00.000Z", title: "Other" },
      ),
    );
  const threadsIn = (home: string, ...args: ReadonlyArray<string>) =>
    run(home, [...args, "--json"])
      .stdout.trim()
      .split("\n")
      .map((line) => {
        const value: unknown = JSON.parse(line);
        return value;
      });

  test("a session that went on under another ID keeps its thread", () => {
    const home = twice(false);
    expect(last(run(home, ["said", "pool"]).stdout)).toBe(
      "2 matches in 1 of 1 session.",
    );
    expect(threadsIn(home, "said", "pool")).toMatchObject(
      [apart(2), apart(1)].map((session) => ({
        app: "claude",
        session,
        thread: THREAD,
        title: "Mend the pool",
      })),
    );
    expect(run(home, ["show", THREAD]).stderr).toContain("2 sessions ran in");
  });

  test("its runs come from T3 Code when their log is gone", () => {
    const home = twice(true);
    expect(last(run(home, ["said", "pool"]).stdout)).toBe(
      "2 matches in 1 of 1 session.",
    );
    expect(threadsIn(home, "said", "pool")).toMatchObject([
      { session: apart(2), text: "Now test the pool" },
      { session: THREAD, text: "Fix the pool" },
    ]);
    const { stdout, stderr } = run(home, ["show", THREAD]);
    expect(stdout).toContain("On it");
    expect(stdout).not.toContain("It holds");
    expect(stderr).toBe(
      `past: that is what no log has. This thread also ran in 1 session that has one:\npast: ${apart(2)}\n`,
    );
  });

  test("a run that never started counts, and its thread's log still has the rest", () => {
    const unsent = [
      { you: "Never mind the queue" },
      { run: "ls queue", prints: "" },
    ];
    const home = homeOf(inT3(first, { unsent }));
    expect(threadsIn(home, "said", "the")).toMatchObject([
      { session: THREAD, text: "Never mind the queue" },
      { session: ID, text: "Fix the pool" },
    ]);
    expect(threadsIn(home, "ran", "ls")).toMatchObject([{ session: THREAD }]);
    expect(last(run(home, ["touched", "queue"]).stdout)).toBe(
      "1 match in 1 of 1 session.",
    );
    expect(shown(home, THREAD)).toHaveLength(2);
    const whole = homeOf(inT3(first, { unsent, gone: true }));
    expect(shown(whole, THREAD)).toHaveLength(4);
    expect(run(whole, ["show", THREAD]).stderr).toBe("");
  });

  test("an entry that belongs to no run and no session is in no log", () => {
    const home = homeOf(
      inT3(first, { gone: true }, { id: apart(1), app: "codex" }),
      inT3(second, {}, { id: apart(2), start: "2026-12-02T10:00:00.000Z" }),
    );
    change(
      home,
      `UPDATE ${P}turn_items SET run_id = NULL, provider_thread_id = NULL WHERE payload_json LIKE '%Fix the pool%'`,
    );
    expect(threadsIn(home, "said", "pool")).toMatchObject([
      { session: apart(2), text: "Now test the pool" },
      { session: THREAD, text: "Fix the pool" },
    ]);
  });

  test("a session that two threads name belongs to the one that has it now", () => {
    const home = homeOf(
      inT3(first, {}, { id: apart(1) }),
      inT3(
        second,
        { thread: "thread:other", title: "Other", earlier: apart(1) },
        { id: apart(2), start: "2026-12-02T10:00:00.000Z" },
      ),
    );
    expect(threadsIn(home, "said", "fix")).toMatchObject([
      { session: apart(1), thread: THREAD, title: "Mend the pool" },
    ]);
  });

  test("it has the name of the app that ran last", () => {
    const unsent = [{ you: "Never mind the queue" }];
    const home = homeOf(
      inT3(first, {}, { id: apart(1), app: "codex" }),
      inT3(second, { unsent }, { id: apart(2) }),
    );
    expect(threadsIn(home, "said", "queue")).toMatchObject([
      { session: THREAD, app: "claude" },
    ]);
  });

  test("a run whose session T3 Code didn't note was in the one that it has", () => {
    const home = homeOf(inT3(first, { unnamed: true }));
    expect(threadsIn(home, "said", "pool")).toMatchObject([{ session: ID }]);
    expect(shown(home, THREAD)).toHaveLength(2);
    expect(
      shown(homeOf(inT3(first, { unnamed: true, gone: true })), THREAD),
    ).toHaveLength(2);
  });
});

test("a run counts from the log of an earlier start, and from no other place", () => {
  const steps = [{ you: "Fix the pool" }, { agent: "On it" }];
  const home = homeOf(
    story(steps, { id: apart(1) }),
    inT3(steps, { gone: true, earlier: apart(1) }, { id: apart(2) }),
  );
  const { stdout } = run(home, ["said", "on it", "--json"]);
  expect(stdout.trim().split("\n").length).toBe(1);
  expect(JSON.parse(stdout)).toMatchObject({
    session: apart(1),
    thread: THREAD,
    title: "Mend the pool",
  });
});

test("a log keeps its own title until its thread has one", () => {
  for (const title of ["New thread", "Untitled thread"])
    expect(run(homeOf(inT3(STEPS, { title })), ["sessions"]).stdout).toContain(
      "web · Claude Code in T3 Code · Pool\n",
    );
});

describe("threads that agents started", () => {
  const lead = inT3(
    [{ you: "Fix the pool" }, { agent: "The pool needs more hands" }],
    { gone: true },
  );
  const child = (t3: Partial<InT3>, more: Partial<Story> = {}) =>
    inT3(
      [{ you: "Look at the pool" }, { agent: "The pool is fine" }],
      {
        thread: "thread:delegated-task:9b2e7f10a4",
        title: "Look",
        parent: THREAD,
        gone: true,
        ...t3,
      },
      { id: apart(1), start: "2026-12-02T10:00:00.000Z", ...more },
    );

  test("they belong to the one that started them", () => {
    const home = homeOf(lead, child({}));
    expect(last(run(home, ["said", "pool"]).stdout)).toBe(
      "4 matches in 1 of 1 session.",
    );
    const { stdout } = run(home, ["sessions"]);
    expect(last(stdout)).toBe("1 session.");
    expect(stdout).toContain("Mend the pool");
    const lines = run(home, ["said", "fine", "--json"]).stdout.trim();
    expect(JSON.parse(lines)).toMatchObject({
      session: "thread:delegated-task:9b2e7f10a4",
      parent: THREAD,
      title: "Look",
    });
    expect(run(home, ["said", "fine"]).stdout).toContain(`· Look (subagent)\n`);
    expect(run(home, ["said", "fine"]).stdout).toContain(
      `${LINK}thread%3Adelegated-task%3A9b2e7f10a4\n`,
    );
  });

  test("their IDs have colons, and a line can still follow", () => {
    const home = homeOf(lead, child({}));
    const id = "thread:delegated-task:9b2e7f10a4";
    expect(shown(home, id)).toHaveLength(2);
    const place =
      /(thread:\S+:\d+) /.exec(run(home, ["said", "fine"]).stdout)?.[1] ?? "";
    expect(place).toStartWith("thread:delegated-task:9b2e7f10");
    expect(run(home, ["show", place]).stdout).toContain("The pool is fine");
    expect(run(home, ["show", "thread:delegated-task:"]).exitCode).toBe(0);
    expect(run(home, ["show", "thread:delegated-task:zz"]).stderr).toBe(
      "past: 'thread:delegated-task:zz' isn't a SESSION:LINE, such as 7c1e52d0:28\n",
    );
    expect(run(home, ["show", "thread:other:7"]).stderr).toBe(
      "past: no session starts with 'thread:other'\n",
    );
  });

  test("one that has a log belongs to the thread above it too", () => {
    const home = homeOf(lead, child({ gone: false }));
    expect(last(run(home, ["said", "pool"]).stdout)).toBe(
      "4 matches in 1 of 1 session.",
    );
    expect(last(run(home, ["sessions"]).stdout)).toBe("1 session.");
  });

  test("a side chat and a thread from another computer", () => {
    const fork = homeOf(lead, child({ relation: "fork" }));
    expect(last(run(fork, ["sessions"]).stdout)).toBe("2 sessions.");
    const { parent: _, ...far } = child({ far: true }).t3 ?? { thread: "" };
    const other = homeOf({ ...child({}), t3: far });
    expect(last(run(other, ["sessions"]).stdout)).toBe("No sessions.");
    expect(run(other, ["said", "fine"]).stdout).toContain("(subagent)");
  });

  test("a subagent that the app keeps for itself has its log, or its thread", () => {
    const sub = (gone: boolean) =>
      child(
        { thread: "thread:subagent:77", native: true, gone },
        { id: "a51c0f3e9b7d24680", parent: ID, app: "claude" },
      );
    const both = homeOf(inT3([{ you: "Fix the pool" }]), sub(false));
    expect(last(run(both, ["said", "pool"]).stdout)).toBe(
      "3 matches in 1 of 1 session.",
    );
    expect(run(both, ["said", "fine", "--json"]).stdout).toContain(
      '"session":"agent-a51c0f3e9b7d24680"',
    );
    const { stdout } = run(both, ["said", "pool", "--json"]);
    // SQLite makes an index without a statement for each rule of a table, and only the first one is about the ID.
    const db = new Database(path.join(both, ".t3/userdata/statev2.sqlite"));
    const [made] = db
      .query(
        `SELECT replace(sql, '${P}subagents', 'other') FROM sqlite_master WHERE name = ?`,
      )
      .values(`${P}subagents`)
      .flat();
    const at = String(made).lastIndexOf(")");
    db.run(`${String(made).slice(0, at)}, UNIQUE (payload_json))`);
    db.run(`INSERT INTO other SELECT * FROM ${P}subagents`);
    db.run(`DROP TABLE ${P}subagents`);
    db.run(`ALTER TABLE other RENAME TO ${P}subagents`);
    db.run(`CREATE INDEX child ON ${P}subagents (child_thread_id)`);
    db.close();
    expect(run(both, ["said", "pool", "--json"]).stdout).toBe(stdout);
    expect(shown(both, "thread:subagent:77")).toHaveLength(2);
    const one = homeOf(inT3([{ you: "Fix the pool" }]), sub(true));
    expect(last(run(one, ["said", "pool"]).stdout)).toBe(
      "3 matches in 1 of 1 session.",
    );
    expect(run(one, ["said", "fine", "--json"]).stdout).toContain(
      '"session":"thread:subagent:77"',
    );
    const none = homeOf(lead, sub(true));
    expect(last(run(none, ["said", "pool"]).stdout)).toBe(
      "4 matches in 1 of 1 session.",
    );
    // Its link leads to its own thread, and not to the one above it.
    for (const home of [both, one, none])
      expect(run(home, ["said", "fine", "--json"]).stdout).toContain(
        `"link":"${LINK}thread%3Asubagent%3A77"`,
      );
  });

  test("the app of a subagent is known without a thread above it, and below one of two apps", () => {
    const sub = child(
      { thread: "thread:subagent:77", native: true },
      { id: "call_77", app: "opencode" },
    );
    const app = (...above: ReadonlyArray<Story>) =>
      run(homeOf(...above, sub), ["said", "fine", "--json"]).stdout;
    expect(app()).toContain('"app":"opencode"');
    const codex = inT3(
      [{ agent: "Here too" }],
      { gone: true },
      { id: apart(2), app: "codex" },
    );
    expect(
      app(
        lead,
        { ...codex, app: "opencode", id: `ses_${"4".repeat(26)}` },
        codex,
      ),
    ).toContain('"app":"opencode"');
  });

  test("one whose app never started is found, though the thread above it has a log", () => {
    const home = homeOf(
      // Claude Code would say which log a subagent has.
      inT3([{ you: "Fix the pool" }], {}, { app: "codex" }),
      child({ unsent: [{ hears: "Mind the queue", sender: "someone" }] }),
    );
    const id = "'thread:delegated-task:9b2e7f10a4'";
    change(
      home,
      `DELETE FROM ${P}provider_threads WHERE thread_id = ${id}`,
      `DELETE FROM ${P}run_attempts WHERE thread_id = ${id}`,
      `DELETE FROM ${P}turn_items WHERE thread_id = ${id} AND payload_json NOT LIKE '%queue%'`,
    );
    const { stdout } = run(home, ["said", "queue", "--json"]);
    expect(JSON.parse(stdout)).toMatchObject({
      session: "thread:delegated-task:9b2e7f10a4",
      parent: THREAD,
    });
  });
});

describe("which threads", () => {
  test("--app keeps the sessions of one app, and t3 those of all that ran there", () => {
    const home = homeOf(
      inT3([{ you: "the pool" }], {}, { id: apart(1) }),
      inT3(
        [{ you: "the pool" }],
        { thread: "b", gone: true, agent: "cursor" },
        { id: apart(2) },
      ),
      inT3(
        [{ you: "the pool" }],
        { thread: "c", gone: true },
        { id: apart(3), app: "codex" },
      ),
      story([{ you: "the pool" }], { id: apart(4) }),
      story([{ you: "the pool" }], {
        id: apart(5),
        app: "antigravity",
        place: "t3",
      }),
    );
    const found = (app: string) =>
      last(run(home, ["said", "pool", "--app", app]).stdout);
    expect(
      ["t3", "T3", "claude", "cursor", "codex", "antigravity", "opencode"].map(
        found,
      ),
    ).toEqual([
      "4 matches in 4 of 4 sessions.",
      "4 matches in 4 of 4 sessions.",
      "2 matches in 2 of 2 sessions.",
      "1 match in 1 of 1 session.",
      "1 match in 1 of 1 session.",
      "1 match in 1 of 1 session.",
      "No match in 0 sessions.",
    ]);
    expect(last(run(home, ["sessions", "--app", "t3"]).stdout)).toBe(
      "4 sessions.",
    );
    const wrong = run(home, ["said", "pool", "--app", "vim"]);
    expect(wrong.exitCode).toBe(2);
    expect(wrong.stderr).toBe(
      "past: --app takes claude, codex, antigravity, opencode, t3, or cursor, not 'vim'\n",
    );
  });

  test("deleted ones are left out, and their logs aren't", () => {
    const gone = inT3([{ you: "the pool" }], { gone: true, state: "deleted" });
    expect(
      last(
        run(homeOf(gone, story([{ you: "Hello" }], { id: apart(2) })), [
          "said",
          "pool",
        ]).stdout,
      ),
    ).toBe("No match in 1 session.");
    const kept = inT3([{ you: "the pool" }], { state: "deleted" });
    const { stdout } = run(homeOf(kept), ["said", "pool"]);
    expect(last(stdout)).toBe("1 match in 1 of 1 session.");
    expect(stdout).not.toContain("T3 Code");
    const old = inT3([{ you: "the pool" }], { gone: true, state: "archived" });
    expect(last(run(homeOf(old), ["said", "pool"]).stdout)).toBe(
      "1 match in 1 of 1 session.",
    );
  });

  test("--project and --since look at the thread", () => {
    const home = homeOf(
      inT3([{ you: "the pool" }], { gone: true }),
      inT3(
        [{ you: "the pool" }],
        { gone: true, thread: "b" },
        {
          id: apart(2),
          folder: "/home/ada/trees/pool",
          start: "2026-12-09T10:00:00.000Z",
        },
      ),
    );
    expect(
      last(run(home, ["said", "pool", "--project", "ada/web"]).stdout),
    ).toBe("1 match in 1 of 1 session.");
    expect(last(run(home, ["said", "pool", "--project", "trees"]).stdout)).toBe(
      "1 match in 1 of 1 session.",
    );
    expect(
      last(run(home, ["said", "pool", "--since", "2026-12-05"]).stdout),
    ).toBe("1 match in 1 of 1 session.");
  });
});

/** What T3 Code writes around a message or in its place, as an app has it in its log. */
describe("messages in the log of an app that T3 Code runs", () => {
  const SENT =
    "[T3 Code: agent in thread 12ab sent this message, not the user.]\nMind the pool";
  const OWN = [
    'Delegated task "the pool" [completed] (…a1b2):\nThe pool is fine',
    "Delegated tasks finished. Call task_status once for the pool",
    "Note: the T3 server restarted, and the pool is gone",
    "Continue where you left off. Your last turn was cut short by the pool",
  ];
  test.each(["claude", "codex", "antigravity", "opencode"] as const)(
    "%s",
    (app) => {
      const id = app === "opencode" ? "ses_1f3a9c1b2d4eQmZkT7vXw0LpR1" : ID;
      const home = homeOf(
        story(
          [
            { you: SENT },
            ...OWN.map((text) => ({ you: text })),
            {
              you: "Note: the T3 server restarted, and the queue is gone\n\nFill the pool",
            },
            {
              you: "[T3 Code: schedule 7 sent this prompt, not the user typing in this chat.]\n\nEmpty the pool",
            },
            { you: "Delegated tasks are hard for the pool" },
          ],
          { app, id },
        ),
      );
      expect(shown(home, id).map(({ role, text }) => [role, text])).toEqual([
        ["lead agent", "Mind the pool"],
        ["you", "Fill the pool"],
        ["you", "Empty the pool"],
        ["you", "Delegated tasks are hard for the pool"],
      ]);
      expect(last(run(home, ["said", "pool"]).stdout)).toBe(
        "4 matches in 1 of 1 session.",
      );
    },
  );
});

describe("the database", () => {
  test("one of a new form is named, and the logs are searched", () => {
    const home = homeOf(inT3([{ you: "the pool" }]));
    change(home, `ALTER TABLE ${P}threads RENAME COLUMN title TO name`);
    const { stdout, stderr } = run(home, ["said", "pool"]);
    expect(last(stdout)).toBe("1 match in 1 of 1 session.");
    expect(stderr).toStartWith("past: can't read ");
    expect(stderr).toContain("statev2.sqlite: ");
  });

  test("the fields of a thread and of a session can come in any order", () => {
    const steps = [{ you: "the pool" }, { agent: "It is small" }];
    const pools = [{ you: "Look at the pool" }];
    const home = homeOf(
      inT3(steps, {}, { folder: "/home/ada/queue" }),
      inT3(
        pools,
        { thread: "thread:other", parent: THREAD, gone: true },
        { id: apart(1) },
      ),
    );
    const said = () =>
      run(home, ["said", "pool", "--project", "a", "--json"]).stdout;
    const before = said();
    // This is what `past` reads up to, in a row that takes more than one page.
    for (const [table, field] of [
      ["threads", "createdAt"],
      ["provider_threads", "nativeConversationHeadRef"],
    ] as const)
      change(
        home,
        `UPDATE ${P}${table} SET payload_json = json_set(json_object('${field}', NULL, 'long', '${"y".repeat(6000)}'), ${["id", "projectId", "worktreePath", "creationSource", "lineage", "driver", "nativeThreadRef"].map((name) => `'$.${name}', json_extract(payload_json, '$.${name}')`).join(", ")})`,
      );
    expect(said()).toBe(before);
    expect(before.trim().split("\n").length).toBe(2);
  });

  test("one that is still empty is no trouble", () => {
    const home = homeWith([
      { path: ".t3/userdata/statev2.sqlite", bytes: new Uint8Array() },
      ...filesOf([story([{ you: "the pool" }])]),
    ]);
    const { stdout, stderr } = run(home, ["said", "pool"]);
    expect([last(stdout), stderr]).toEqual(["1 match in 1 of 1 session.", ""]);
  });

  test("each entry is found once while T3 Code writes, and only whole changes", async () => {
    const long = Array.from({ length: 400 }, (_, i) => ({
      agent: `stays ${String(i)} ${"y".repeat(3000)}`,
    }));
    const home = homeOf(
      inT3(long, { thread: "thread-long", gone: true }, { id: apart(1) }),
      inT3(
        [{ agent: "left -1" }],
        { thread: "thread-pairs", gone: true },
        { id: apart(2) },
      ),
    );
    const writer = Bun.spawn([
      process.execPath,
      path.join(import.meta.dirname, "writer.ts"),
      path.join(home, ".t3/userdata/statev2.sqlite"),
      "wal",
      "6",
    ]);
    const ask = async (...args: ReadonlyArray<string>) => {
      const child = Bun.spawn([PROGRAM, ...args, "--json", "--limit", "1000"], {
        env: { HOME: home },
        stdout: "pipe",
        stderr: "pipe",
      });
      expect(await new Response(child.stderr).text()).toBe("");
      return new Response(child.stdout).text();
    };
    let newest = -1;
    let answers = 0;
    while (writer.exitCode === null) {
      const stays = await ask("said", "stays");
      const numbers = [...stays.matchAll(/"text":"stays (\d+) /g)].map(
        ([, n]) => Number(n),
      );
      expect(numbers.toSorted((a, b) => a - b)).toEqual(long.map((_, i) => i));
      const pairs = Map.groupBy(
        (await ask("said", " "))
          .matchAll(/"text":"(left|right) (\d+)/g)
          .map(([, side, n]) => ({ side, n: Number(n) })),
        ({ n }) => n,
      );
      const own = [...pairs.keys()].toSorted((a, b) => a - b);
      expect([...pairs.values()].every((two) => two.length === 2)).toBe(true);
      expect(own).toEqual(own.map((_, i) => (own[0] ?? 0) + i));
      expect(own.at(-1) ?? -1).toBeGreaterThanOrEqual(newest);
      newest = own.at(-1) ?? -1;
      answers += 1;
    }
    expect(await writer.exited).toBe(0);
    expect(answers).toBeGreaterThan(3);
    expect(newest).toBeGreaterThan(20);
  }, 60_000);

  test("a damaged entry is named, and those around it are found", () => {
    const home = homeOf(
      inT3(
        [
          { you: "the pool" },
          { raw: '{"type":"assistant_message","text":"the pool' },
          { agent: "a pool" },
        ],
        { gone: true },
      ),
    );
    const { stdout, stderr } = run(home, ["said", "pool"]);
    expect(last(stdout)).toBe("2 matches in 1 of 1 session.");
    expect(stderr).toMatch(
      /^past: line \d+ of thread 4a5c2f0e-\S+ in \S+statev2\.sqlite may have your text, but it isn't whole, so it was left out\n$/,
    );
  });

  test("where the folder of T3 Code can be, and a computer without a name", () => {
    const home = homeOf(inT3([{ you: "the pool" }], { gone: true }));
    const elsewhere = { HOME: "/nowhere", T3CODE_HOME: path.join(home, ".t3") };
    expect(last(run(home, ["said", "pool"], elsewhere).stdout)).toBe(
      "1 match in 1 of 1 session.",
    );
  });
});

/**
 * What the made-up threads have and `t3-forms.json` doesn't, as `KIND: PLACE`. Look for it with `scripts/record-threads.ts`
 * before you add to this list, because a form that both the program and its tests guess wrongly goes unnoticed.
 */
const NOT_SEEN: ReadonlyArray<RegExp> = [
  // Made to look like what the program needs, or like something new.
  /^brand_new /,
  /^dynamic_tool of \w+: input\.output/,
  /^dynamic_tool of codex: output/,
  /^thread: pullRequests/,
  /^checkpoint of codex: files/,
  // These were read only in the source of T3 Code.
  /^proposed_plan /,
  /^user_message of (antigravity|codex): idleCompaction/,
  /^(user|assistant)_message of \w+: startedAt: null/,
  /^user_input_request of codex: questionAnswer\.answers\.\*\[\]/,
  /^command_execution of codex: toolNonExecutionKind/,
  /^file_change of codex: (changes\[\]\.oldPath|status: failed)/,
  /^subagent of codex: (childThreadId: null|remoteChild)/,
  // The computers had few threads of these apps, and of subagents that aren't Claude Code's.
  / of (cursor|opencode)\b/,
  / of none: /,
];

test("the made-up threads have the forms of real ones", () => {
  const home = homeWith(filesOf(EVERY_THREAD));
  const real = new Map(
    Object.entries(seen).map(([kind, { places }]) => [kind, new Set(places)]),
  );
  const made = threadFormsIn(path.join(home, ".t3/userdata/statev2.sqlite"));
  const missing = [...made].flatMap(([kind, places]) =>
    [...places]
      .filter((place) => real.get(kind)?.has(place) !== true)
      .map((place) => `${kind}: ${place}`),
  );
  expect(
    missing.filter((one) => !NOT_SEEN.some((form) => form.test(one))),
  ).toEqual([]);
  // A form that was seen since has to leave the list.
  expect(
    NOT_SEEN.filter((form) => !missing.some((one) => form.test(one))),
  ).toEqual([]);
});
