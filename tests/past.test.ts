/** Checks the built program from the outside. Blood's own tests are the `*_tests.blood` files in `src`. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { argumentsOf, compare, keysOf, PROGRAM, run } from "./compare.ts";
import { example, writeFiles } from "./example.ts";
import { render } from "./made-up-logs.ts";
import type { LogFile, Step, Story } from "./made-up-logs.ts";
import { readAll } from "./oracle.ts";
import type { Question } from "./oracle.ts";
import { PLACES, randomFrom, randomLogs, TEXTS } from "./random-logs.ts";

let root = "";
beforeAll(() => {
  root = fs.mkdtempSync(path.join(tmpdir(), "past-test-"));
});
afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

let homes = 0;
function homeWith(files: ReadonlyArray<LogFile>): string {
  homes += 1;
  const home = path.join(root, String(homes));
  fs.mkdirSync(home);
  writeFiles(home, files);
  return home;
}

const ID = "7c1e52d0-4b0e-4c55-9d0a-2f6f3d1f8a11";
const story = (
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
const homeOf = (...stories: ReadonlyArray<Story>) =>
  homeWith(stories.map((s) => render(s)));
const encoder = new TextEncoder();
const typed = (text: string) =>
  JSON.stringify({
    type: "user",
    timestamp: "2026-12-01T10:00:00.000Z",
    cwd: "/home/ada/web",
    message: { role: "user", content: text },
  });
/** A log of Claude Code with exactly this text in it. */
const log = (text: string, id = ID): LogFile => ({
  path: `.claude/projects/-home-ada-web/${id}.jsonl`,
  bytes: encoder.encode(text),
});
const last = (text: string) => text.trimEnd().split("\n").at(-1);

describe("the answers are those of a simple reader", () => {
  const questions: ReadonlyArray<Question> = [
    ...TEXTS.flatMap((words) => [
      { said: words },
      { ran: words },
      { ran: words, output: true },
      { ran: words, output: true, failed: true },
    ]),
    ...PLACES.map((touched) => ({ touched })),
    { ran: [], project: "web" },
    { ran: [], failed: true },
    { ran: [], since: "2026-11-25T00:00:00.000Z" },
    { touched: "pool.ts", since: "2026-11-25T00:00:00.000Z", project: "SRC" },
  ];
  test.each([1, 2, 3, 4, 5, 6, 7, 8])(
    "random logs %i",
    (seed) => {
      const home = homeWith(randomLogs(seed));
      const sessions = readAll(home);
      let matches = 0;
      for (const q of questions) {
        const difference = compare(home, sessions, q);
        matches += difference.matches;
        expect({ q, ...difference }).toEqual({
          q,
          matches: difference.matches,
          missing: [],
          extra: [],
        });
      }
      // Without matches the comparison would say nothing.
      expect(matches).toBeGreaterThan(100);
    },
    60_000,
  );
});

describe("logs that aren't whole", () => {
  test("a line that was cut off is left out, and the lines around it are found", () => {
    const home = homeWith([
      log(
        `${typed("pool one")}\n${typed("pool two").slice(0, -4)}\n${typed("pool three")}\n`,
      ),
    ]);
    const { exitCode, stdout, stderr } = run(home, ["said", "pool"]);
    expect([exitCode, last(stdout)]).toEqual([
      0,
      "2 matches in 1 of 1 session.",
    ]);
    expect(stderr).toBe(
      `past: line 2 of ${home}/${log("").path} has your text but isn't whole, so it was left out\n`,
    );
    expect(run(home, ["said", "three"]).stderr).toBe("");
    // That line has only one of these words.
    expect(run(home, ["said", "pool", "one"]).stderr).toBe("");
  });

  test("a line that the app is still writing is no reason for a note", () => {
    const home = homeWith([
      log(`${typed("pool one")}\n${typed("pool two").slice(0, -4)}`),
    ]);
    const { stdout, stderr } = run(home, ["said", "pool"]);
    expect([last(stdout), stderr]).toEqual(["1 match in 1 of 1 session.", ""]);
  });

  test("the last line counts when only its end is missing", () => {
    expect(
      last(run(homeWith([log(typed("pool"))]), ["said", "pool"]).stdout),
    ).toBe("1 match in 1 of 1 session.");
  });

  test("a line of many megabytes is searched, and one over the limit is named", () => {
    const long = `${"x ".repeat(6_000_000)} needle ${"y ".repeat(1_000_000)}`;
    const home = homeWith([
      log(
        `${typed("first needle")}\n${typed(long)}\n${typed("last needle")}\n`,
      ),
    ]);
    const { stdout, stderr } = run(home, ["said", "needle"]);
    expect([last(stdout), stderr]).toEqual([
      "3 matches in 1 of 1 session.",
      "",
    ]);
    // The excerpt shows the match and not the megabytes around it.
    expect(
      Math.max(...stdout.split("\n").map((line) => line.length)),
    ).toBeLessThan(250);

    const longer = homeWith([
      log(
        `${typed("first needle")}\n${typed("x".repeat(17 << 20))}\n${typed("last needle")}\n`,
      ),
    ]);
    const answer = run(longer, ["said", "needle"]);
    expect(last(answer.stdout)).toBe("2 matches in 1 of 1 session.");
    expect(answer.stderr).toBe(
      `past: left out line 2 of ${longer}/${log("").path}, because it is longer than 16 MiB\n`,
    );
  });

  test("nothing found is no clean answer when a line was left out", () => {
    expect(
      run(homeWith([log(`${typed("x".repeat(17 << 20))}\n`)]), [
        "said",
        "needle",
      ]).exitCode,
    ).toBe(2);
  });

  test("an unknown record with the text is named", () => {
    const home = homeWith([
      log(`${typed("hello")}\n{"type":"brand\\nnew","text":"the pool"}\n`),
    ]);
    const { exitCode, stderr } = run(home, ["said", "pool"]);
    expect([exitCode, stderr]).toEqual([
      1,
      `past: line 2 of ${home}/${log("").path} has your text in a record of the unknown type 'brand new'\n`,
    ]);
    expect(run(home, ["said", "hello"]).stderr).toBe("");
  });

  test("empty files, other files and odd names are no trouble", () => {
    const home = homeWith([
      log(""),
      log("\n\n", "a"),
      { path: ".claude/projects/note.txt", bytes: encoder.encode("pool") },
      {
        path: ".claude/projects/-home-ada-web/memory/pool.md",
        bytes: encoder.encode("pool"),
      },
      {
        path: `.claude/projects/-home-ada-web/${ID}/subagents/agent-a1.meta.json`,
        bytes: encoder.encode("pool\n"),
      },
      {
        path: ".codex/sessions/2026/12/01/rollout-é.jsonl",
        bytes: encoder.encode("pool"),
      },
      {
        path: ".codex/sessions/2026/12/01/notes.jsonl.zst",
        bytes: encoder.encode("pool"),
      },
      {
        path: ".codex/sessions/2026/12/01/rollout-2026-12-01T10-00-00-x.jsonl.zst",
        bytes: new Uint8Array(),
      },
    ]);
    fs.mkdirSync(
      path.join(home, ".claude/projects/-home-ada-web/folder.jsonl"),
    );
    fs.symlinkSync(
      "deleted.jsonl",
      path.join(home, ".claude/projects/-home-ada-web/link.jsonl"),
    );
    const { exitCode, stderr } = run(home, ["said", "pool"]);
    expect([exitCode, stderr.split("\n").length]).toEqual([2, 2]);
    expect(stderr).toContain(
      "rollout-2026-12-01T10-00-00-x.jsonl.zst: its compressed data is damaged",
    );
  });

  test("text that isn't UTF-8 hides only its own line", () => {
    const bytes = Buffer.concat([
      encoder.encode(`${typed("pool one")}\n`),
      Buffer.from(
        '{"type":"user","message":{"content":"pool \xff"}}\n',
        "latin1",
      ),
      encoder.encode(`${typed("pool three")}\n`),
    ]);
    const { exitCode, stdout } = run(homeWith([{ ...log(""), bytes }]), [
      "said",
      "pool",
    ]);
    expect([exitCode, last(stdout)]).toEqual([
      0,
      "2 matches in 1 of 1 session.",
    ]);
  });

  test("a log that is there in both forms counts once", () => {
    const codex = story([{ you: "pool" }], {
      app: "codex",
      id: "01a19c3e-77aa-7d10-8f52-6b1d0c9e4f20",
    });
    const home = homeOf(codex, { ...codex, compressed: true });
    expect(last(run(home, ["said", "pool"]).stdout)).toBe(
      "1 match in 1 of 1 session.",
    );
  });

  test("a damaged packed log gives what comes before the damage, and a note", () => {
    const steps = Array.from({ length: 4000 }, (_, i): Step => ({
      you: `pool ${String(i * 7919)} ${String(i * 104_729)}`,
    }));
    const file = render(
      story(steps, {
        app: "codex",
        id: "01a19c3e-77aa-7d10-8f52-6b1d0c9e4f20",
        compressed: true,
      }),
    );
    const home = homeWith([
      { ...file, bytes: file.bytes.slice(0, file.bytes.length - 9) },
    ]);
    const { exitCode, stdout, stderr } = run(home, ["said", "pool"]);
    expect(exitCode).toBe(0);
    expect(Number(last(stdout)?.split(" ")[0])).toBeGreaterThan(1000);
    expect(stderr).toContain("its compressed data is damaged");
    const none = run(home, ["said", "zebra"]);
    expect(none.exitCode).toBe(2);
  });

  test("random damage never stops it", () => {
    const codes = new Set<number | null>();
    for (let seed = 1; seed <= 40; seed++) {
      const random = randomFrom(seed);
      const home = homeWith(
        randomLogs(seed).map((file) => {
          let bytes = Buffer.from(file.bytes);
          for (let i = 0; i < 6 && bytes.length > 0; i++) {
            const at = Math.floor(random() * bytes.length);
            const size = Math.floor(random() * 300);
            const kind = random();
            if (kind < 0.4) bytes[at] = Math.floor(random() * 256);
            else if (kind < 0.7)
              bytes = Buffer.concat([
                bytes.subarray(0, at),
                bytes.subarray(at + size),
              ]);
            else
              bytes = Buffer.concat([
                bytes.subarray(0, at),
                Buffer.alloc(size, '[{"\\u'),
                bytes.subarray(at),
              ]);
          }
          return { path: file.path, bytes };
        }),
      );
      for (const args of [
        ["said", "a"],
        ["ran", "--output", "deploy"],
        ["touched", "src/"],
        ["sessions"],
      ])
        codes.add(run(home, args).exitCode);
    }
    expect(
      [...codes].every((code) => code === 0 || code === 1 || code === 2),
    ).toBe(true);
  }, 60_000);

  test("a log that grows while it is read", async () => {
    const home = homeWith([log(`${typed("pool")}\n`.repeat(20_000))]);
    const file = path.join(home, log("").path);
    const line = `${typed("pool")}\n`;
    const writer = setInterval(() => {
      // Two halves, so that the program can meet a line without its end.
      fs.appendFileSync(file, line.slice(0, 50));
      fs.appendFileSync(file, line.slice(50).repeat(1));
    }, 0);
    try {
      let before = 20_000;
      for (let i = 0; i < 30; i++) {
        const child = Bun.spawn([PROGRAM, "said", "pool"], {
          env: { HOME: home },
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout, stderr, code] = await Promise.all([
          new Response(child.stdout).text(),
          new Response(child.stderr).text(),
          child.exited,
        ]);
        const found = Number(last(stdout)?.split(" ")[0]);
        expect([code, stderr]).toEqual([0, ""]);
        expect(found).toBeGreaterThanOrEqual(before);
        before = found;
      }
    } finally {
      clearInterval(writer);
    }
  }, 60_000);
});

describe("what a person sees", () => {
  test("terminal codes in a log aren't sent to the terminal", () => {
    const home = homeOf(
      story(
        [
          {
            run: "printf '\u001b[31mred\u001b]0;title\u0007'",
            prints: "\u001b[2Jred \u009b1mbold",
            exit: 1,
          },
        ],
        { title: "A\u001b[1mB" },
      ),
    );
    for (const args of [
      ["ran", "printf"],
      ["ran", "--output", "red"],
      ["show", "7c1e", "--output"],
      ["sessions"],
    ]) {
      const { stdout } = run(home, args);
      expect(stdout).not.toMatch(/[^\P{Cc}\n]/u);
      expect(stdout).toContain("AB");
    }
  });

  test("the command that opens a session", () => {
    const codex = "01a19c3e-77aa-7d10-8f52-6b1d0c9e4f20";
    const open = (home: string, ...args: ReadonlyArray<string>) =>
      run(home, args)
        .stdout.split("\n")
        .filter((line) => line.includes("open again:"))
        .map((line) => line.trim());
    expect(
      open(
        homeOf(story([{ you: "pool" }], { folder: "/srv/it's here" })),
        "said",
        "pool",
      ),
    ).toEqual([
      String.raw`open again: cd '/srv/it'\''s here' && claude --resume ${ID}  (that folder is gone)`,
    ]);
    expect(
      open(homeOf(story([{ you: "pool" }], { folder: root })), "said", "pool"),
    ).toEqual([`open again: cd ${root} && claude --resume ${ID}`]);
    // The ID comes from a log too, and people paste this command.
    const odd = {
      app: "codex",
      id: codex,
      parent: "x; rm -r y",
      folder: root,
    } as const;
    expect(open(homeOf(story([{ you: "pool" }], odd)), "said", "pool")).toEqual(
      [`open again: cd ${root} && codex resume 'x; rm -r y'`],
    );
    expect(
      open(
        homeOf(
          story([{ you: "pool" }], {
            app: "codex",
            id: codex,
            archived: true,
            folder: root,
          }),
        ),
        "said",
        "pool",
      ),
    ).toEqual([
      `open again: cd ${root} && codex unarchive ${codex} && codex resume ${codex}`,
    ]);
  });

  test.each([
    "two  spaces",
    "a tab\tand a line\nbreak",
    "it's \\ $(id) `id`",
    "\u001b['; exit 3 #",
    "\u001b]'\u0007'; exit 3; '",
    "turned \u202eround",
  ])("the command that opens a session goes to its folder %j", (name) => {
    const folder = path.join(root, "odd", name);
    fs.mkdirSync(folder, { recursive: true });
    const home = homeOf(story([{ you: "pool" }], { folder }));
    const open = (args: ReadonlyArray<string>, mark: RegExp) =>
      mark.exec(run(home, args).stdout)?.[1] ?? "";
    const printed = open(["said", "pool"], /open again: (.*)\n/);
    expect(printed).not.toMatch(/[\p{Cc}\p{Cf}]/u);
    // The shell reads what a person would paste.
    const { stdout } = Bun.spawnSync(
      ["bash", "-c", `claude() { pwd; }; ${printed}`],
      { cwd: "/" },
    );
    expect(stdout.toString()).toBe(`${folder}\n`);
  });

  test("a subagent's match names its log, and opens the session that started it", () => {
    const home = homeOf(
      story([{ you: "Go" }], { folder: root }),
      story([{ you: "Look at the pool" }], {
        id: "a51c0f3e9b",
        title: "Its own",
        parent: ID,
        folder: root,
      }),
    );
    const { stdout } = run(home, ["said", "pool"]);
    expect(stdout).toContain(
      "Claude Code · Pool (subagent)\n  agent-a51c0f3e:",
    );
    expect(stdout).toContain("lead agent  Look at the pool");
    expect(stdout).toContain(`claude --resume ${ID}`);
    expect(last(stdout)).toBe("1 match in 1 of 1 session.");
    expect(last(run(home, ["sessions"]).stdout)).toBe("1 session.");
  });

  test("a session that was continued as a new one counts its old messages once", () => {
    const original = render(story([{ you: "pool" }]));
    const lines = new TextDecoder()
      .decode(original.bytes)
      .split("\n")
      .filter((line) => line.includes('"uuid"'));
    const other = "bbbbbbbb-4b0e-4c55-9d0a-2f6f3d1f8a11";
    const copy = lines
      .map(
        (line) =>
          `${line.slice(0, -1)},"forkedFrom":{"sessionId":"${ID}","messageUuid":"x"}}\n`,
      )
      .join("");
    expect(
      last(
        run(homeWith([original, log(`${copy}${typed("queue")}\n`, other)]), [
          "said",
          "pool",
        ]).stdout,
      ),
    ).toBe("1 match in 1 of 2 sessions.");
    // When the first session is gone, the copy is all there is.
    expect(
      last(run(homeWith([log(copy, other)]), ["said", "pool"]).stdout),
    ).toBe("1 match in 1 of 1 session.");
  });

  test("a line of JSON has no empty fields", () => {
    const { title: _, ...untitled } = story([{ run: "ls", prints: "" }]);
    const { stdout } = run(homeOf(untitled), ["ran", "ls", "--json"]);
    expect(stdout).toContain(`"command":"ls","result":"unknown"`);
    expect(stdout).not.toContain(`""`);
  });

  test("a line of JSON says when its text was cut", () => {
    const home = homeOf(
      story([{ you: "pool" }, { you: `pool ${"and so on ".repeat(900)}` }]),
    );
    const lines = run(home, ["said", "pool", "--json"])
      .stdout.trim()
      .split("\n");
    expect(lines.map((line) => line.includes('"cut":true'))).toEqual([
      true,
      false,
    ]);
  });

  test("the limit keeps the newest", () => {
    const home = homeOf(
      story(
        Array.from({ length: 30 }, (_, i): Step => ({
          you: `pool ${String(i)}`,
        })),
      ),
    );
    const { stdout } = run(home, ["said", "pool", "--limit", "2"]);
    expect(stdout).toContain("pool 29\n");
    expect(stdout).toContain("pool 28\n");
    expect(stdout).not.toContain("pool 27\n");
    expect(last(stdout)).toBe(
      "30 matches in 1 of 1 session. These are the newest 2. --limit shows more.",
    );
  });

  test("--since takes a date or a span, in the time zone of the computer", () => {
    const home = homeOf(
      story([{ you: "pool" }], { start: "2026-12-01T23:30:00.000Z" }),
    );
    const found = (since: string, zone: string) =>
      run(home, ["said", "pool", "--since", since], { TZ: zone }).exitCode;
    // It was half past midnight on 2 December in Copenhagen.
    expect(found("2026-12-02", "Europe/Copenhagen")).toBe(0);
    expect(found("2026-12-02", "UTC")).toBe(1);
    expect(found("100000d", "UTC")).toBe(0);
    const recent = homeOf(
      story([{ you: "pool" }], {
        start: new Date(Date.now() - 3 * 3_600_000).toISOString(),
      }),
    );
    expect(run(recent, ["said", "pool", "--since", "2h"]).exitCode).toBe(1);
    expect(run(recent, ["said", "pool", "--since", "4h"]).exitCode).toBe(0);
  });

  test("a wrong call ends with 2 and says why", () => {
    const home = homeOf(story([{ you: "pool" }]));
    for (const args of [
      [],
      ["said"],
      ["said", ""],
      ["found", "x"],
      ["said", "pool", "--since", "soon"],
      ["said", "pool", "--since", "999999d"],
      ["said", "pool", "--limit", "0"],
      ["said", "pool", "--limit", "1001"],
      ["touched"],
      ["touched", ""],
      ["show"],
      ["show", "7c1e:x"],
      ["show", ":3"],
    ]) {
      const { exitCode, stdout, stderr } = run(home, args);
      expect([args, exitCode, stdout, stderr === ""]).toEqual([
        args,
        2,
        "",
        false,
      ]);
    }
    expect(run(home, ["show", "ffff"]).exitCode).toBe(1);
  });

  test("no logs at all", () => {
    const home = homeWith([]);
    const { exitCode, stderr } = run(home, ["said", "pool"]);
    expect([exitCode, stderr]).toEqual([
      1,
      `past: there are no logs in ${home}/.claude or ${home}/.codex\n`,
    ]);
  });

  test("the folders can be elsewhere", () => {
    const home = homeOf(story([{ you: "pool" }]));
    const env = {
      CLAUDE_CONFIG_DIR: path.join(home, ".claude"),
      CODEX_HOME: path.join(home, "none"),
    };
    expect(run("/nowhere", ["said", "pool"], env).exitCode).toBe(0);
  });
});

describe("past show", () => {
  const steps = Array.from({ length: 12 }, (_, i): Step => ({
    run: `echo ${String(i)}`,
    prints: `printed ${String(i)}`,
    exit: i % 2,
  }));
  test("a whole session, in order", () => {
    const home = homeOf(
      story([
        { you: "Start\nhere" },
        ...steps,
        { run: "sleep 9", prints: "" },
        { agent: "Done" },
      ]),
    );
    const { exitCode, stdout } = run(home, ["show", "7c1e"]);
    expect(exitCode).toBe(0);
    expect(
      [...stdout.matchAll(/echo (\d+)/g)].map((m) => Number(m[1])),
    ).toEqual(steps.map((_, i) => i));
    expect(stdout).toContain("you\n    Start\n    here\n");
    expect(stdout).toMatch(/no end {2}sleep 9\n[^]*agent\n {4}Done\n/);
    expect(stdout).not.toContain("printed");
    expect(run(home, ["show", "7c1e", "--output"]).stdout).toContain(
      "exit 1  echo 1\n    printed 1\n",
    );
    expect(stdout).toContain(
      `  open again: cd /home/ada/web && claude --resume ${ID}`,
    );
    const json = run(home, ["show", "7c1e", "--json"]).stdout;
    expect(keysOf(json).length).toBe(steps.length + 3);
  });
  test("a line that was cut off is named, and the unfinished last one isn't", () => {
    const cut = typed("two").slice(0, -4);
    const show = (text: string) => run(homeWith([log(text)]), ["show", ID]);
    const { stdout, stderr } = show(
      `${typed("one")}\n${cut}\n${typed("three")}\n`,
    );
    expect(stdout).toMatch(/one\n[^]*three\n/);
    expect(stderr).toMatch(
      /^past: left out 1 line of .* that can't be read\n$/,
    );
    expect(show(`${typed("one")}\n${cut}`).stderr).toBe("");
  });

  test("the ten entries around a line", () => {
    const home = homeOf(story(steps));
    const lines = keysOf(run(home, argumentsOf({ ran: ["echo"] })).stdout)
      .map((key) => Number(/,(\d+),/.exec(key)?.[1]))
      .toSorted((a, b) => a - b);
    const shown = (line: number) =>
      [
        ...run(home, ["show", `7c1e:${String(line)}`]).stdout.matchAll(
          /echo (\d+)/g,
        ),
      ].map((m) => Number(m[1]));
    expect(shown(lines[6] ?? 0)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(shown(1)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(shown(9999)).toEqual([7, 8, 9, 10, 11]);
  });
  test("a session of many pieces, to its end", () => {
    const said = Array.from({ length: 40 }, (_, i): Step => ({
      you: `${String(i)} ${"and so on ".repeat(2000)}`,
    }));
    const { stdout } = run(homeOf(story(said)), ["show", ID, "--json"]);
    expect(keysOf(stdout).length).toBe(said.length);
  });
  test("the short IDs in the results fit one session each", () => {
    const home = homeOf(
      story([{ you: "pool" }]),
      story([{ you: "pool" }], { id: `${ID.slice(0, -1)}0` }),
      story([{ you: "pool" }], { id: `${ID.slice(0, 20)}0000-000000000000` }),
    );
    const { stdout } = run(home, ["said", "pool"]);
    const places = [...stdout.matchAll(/^ {2}([0-9a-f-]+:\d+) /gm)];
    expect(places.length).toBe(3);
    for (const [, place = ""] of places)
      expect(run(home, ["show", place]).exitCode).toBe(0);
  });
  test("an ID that fits two sessions", () => {
    const home = homeOf(
      story([{ you: "a" }]),
      story([{ you: "b" }], { id: "7c1e0000-4b0e-4c55-9d0a-2f6f3d1f8a11" }),
    );
    const { exitCode, stderr } = run(home, ["show", "7c1e"]);
    expect(exitCode).toBe(2);
    expect(stderr).toContain(ID);
    expect(run(home, ["show", "7c1e5"]).exitCode).toBe(0);
    expect(run(homeWith([log("")]), ["show", ID]).exitCode).toBe(1);
  });
});

describe("it only reads", () => {
  test("the logs and their folder stay as they are, and nothing is added", () => {
    const home = homeWith(randomLogs(3));
    const state = () =>
      fs
        .readdirSync(home, { recursive: true, encoding: "utf8" })
        .toSorted()
        .map((name) => {
          const { mtimeMs, size, mode } = fs.statSync(path.join(home, name));
          return [name, mtimeMs, size, mode];
        });
    const before = state();
    for (const args of [
      ["said", "a"],
      ["ran", "--output", "a"],
      ["touched", "src/"],
      ["sessions"],
    ])
      run(home, args);
    expect(state()).toEqual(before);
  });
});

test("the examples in the README are what the program prints", () => {
  const home = path.join(root, "readme");
  // The folders have to be there, and /home/ada isn't on every computer.
  const stories = example(home);
  for (const { folder } of stories) fs.mkdirSync(folder, { recursive: true });
  writeFiles(
    home,
    stories.map((s) => render(s)),
  );
  const readme = fs.readFileSync(
    path.join(import.meta.dirname, "../README.md"),
    "utf8",
  );
  const examples = [
    ...readme.matchAll(/```console\n\$ past (.+)\n([^]*?)```/g),
  ];
  expect(examples.length).toBeGreaterThan(3);
  for (const [, call = "", printed = ""] of examples) {
    const args = [...call.matchAll(/"([^"]*)"|(\S+)/g)].map(
      (m) => m[1] ?? m[2] ?? "",
    );
    expect(
      `${call}\n${run(home, args).stdout.replaceAll(home, "/home/ada")}`,
    ).toBe(`${call}\n${printed}`);
  }
});

test("sessions of Codex: subagents belong to the one that started them, and --project looks at the folder", () => {
  const ids = [
    "01a19c3e-77aa-7d10-8f52-6b1d0c9e4f20",
    "01a19c3f-77aa-7d10-8f52-6b1d0c9e4f21",
    "01a19c40-77aa-7d10-8f52-6b1d0c9e4f22",
  ] as const;
  const codex = (id: string, more: Partial<Story>) =>
    story([{ you: "Look at the pool" }], {
      app: "codex",
      id,
      folder: root,
      ...more,
    });
  const home = homeOf(
    codex(ids[0], {}),
    codex(ids[1], { parent: ids[0] }),
    codex(ids[2], { parent: ids[1] }),
    story([{ you: "Go" }], { folder: "/srv/Other" }),
  );
  const all = run(home, ["sessions"]).stdout;
  expect(last(all)).toBe("2 sessions.");
  expect(all).not.toContain(ids[1]);
  const { stdout } = run(home, ["said", "pool"]);
  expect(last(stdout)).toBe("3 matches in 1 of 2 sessions.");
  expect(stdout.split(`codex resume ${ids[0]}`).length).toBe(4);
  expect(last(run(home, ["sessions", "--project", "other"]).stdout)).toBe(
    "1 session.",
  );
  expect(run(home, ["sessions", "--project", "nowhere"]).exitCode).toBe(1);
  const sessionsIn = (stdout: string) =>
    stdout
      .trim()
      .split("\n")
      .map(
        (line) => line.match(/"(?:session|parent)":"[^"]*"/g)?.join() ?? line,
      )
      .toSorted((a, b) => a.localeCompare(b));
  expect(sessionsIn(run(home, ["sessions", "--json"]).stdout)).toEqual([
    `"session":"${ids[0]}"`,
    `"session":"${ID}"`,
  ]);
  expect(sessionsIn(run(home, ["said", "pool", "--json"]).stdout)).toEqual([
    `"session":"${ids[0]}"`,
    `"session":"${ids[1]}","parent":"${ids[0]}"`,
    `"session":"${ids[2]}","parent":"${ids[1]}"`,
  ]);
  expect(last(run(home, ["sessions", "--limit", "1"]).stdout)).toBe(
    "The newest 1. --limit shows more.",
  );
});
