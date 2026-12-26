/** Checks the built program from the outside. Blood's own tests are the `*_tests.blood` files in `src`. */
import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { argumentsOf, compare, keysOf, PROGRAM, run } from "./compare.ts";
import { example, writeFiles } from "./example.ts";
import { homes, ID, last, shown, story } from "./homes.ts";
import { render, VERSIONS } from "./made-up-logs.ts";
import type { LogFile, Step, Story, Version } from "./made-up-logs.ts";
import { readAll, standsInFor } from "./oracle.ts";
import type { Question, Session } from "./oracle.ts";
import {
  phrases,
  placeQuestions,
  randomFrom,
  randomLogs,
  TEXTS,
} from "./random-logs.ts";

const { root, homeWith, homeOf } = homes();

/** Those that this computer has. */
const SHELLS = ["bash", "zsh"].filter((shell) => Bun.which(shell) !== null);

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

describe("the answers are those of a simple reader", () => {
  const questions: ReadonlyArray<Question> = [
    ...TEXTS.flatMap((words) => [
      { said: words },
      { ran: words },
      { ran: words, output: true },
      { ran: words, output: true, failed: true },
    ]),
    ...placeQuestions,
    { ran: [], project: "web" },
    { ran: [], failed: true },
    { ran: [], since: "2026-11-25T00:00:00.000Z" },
    { touched: "pool.ts", since: "2026-11-25T00:00:00.000Z", project: "SRC" },
    ...["t3", "claude", "cursor"].flatMap((app) => [
      { said: ["pool"], app },
      { ran: [], app },
    ]),
  ];
  test.each([1, 2, 3, 4, 5, 6, 7, 8])(
    "random logs %i",
    (seed) => {
      const home = homeWith(randomLogs(seed));
      const kept = new Map<string, Array<Session>>();
      const sessionsOf = (q: Question) => {
        const key = `${q.app ?? ""}\0${q.project ?? ""}`;
        const cached = kept.get(key);
        if (cached !== undefined) return cached;
        const found = readAll(home, standsInFor(q));
        kept.set(key, found);
        return found;
      };
      const sessions = sessionsOf({});
      let matches = 0;
      for (const q of [...questions, ...phrases(sessions, seed, 40)]) {
        const difference = compare(home, sessionsOf(q), q);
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
      `past: line 2 of ${home}/${log("").path} may have your text, but it isn't whole, so it was left out\n`,
    );
    expect(run(home, ["said", "three"]).stderr).toBe("");
    // That line has only one of these words.
    expect(run(home, ["said", "pool", "one"]).stderr).toBe("");
    expect(run(home, ["said", "pool one"]).stderr).toBe("");
  });

  test("a cut line is named for a file only when it has the file's name", () => {
    const home = homeWith([
      log(`${typed("hello")}\n${typed("src/pool.ts is slow").slice(0, -4)}\n`),
    ]);
    const file = `${home}/${log("").path}`;
    expect(run(home, ["touched", "pool.ts"]).stderr).toBe(
      `past: line 2 of ${file} may have your text, but it isn't whole, so it was left out\n`,
    );
    expect(run(home, ["touched", "cache.ts"]).stderr).toBe("");
  });

  test.each([
    [3, []],
    [4, ["past: and 1 more note like these"]],
    [5, ["past: and 2 more notes like these"]],
  ])("of %i notes of one kind, three are written out", (count, rest) => {
    const cut = `${typed("pool one").slice(0, -4)}\n`;
    const home = homeWith([log(`${typed("hello")}\n${cut.repeat(count)}`)]);
    const notes = run(home, ["said", "pool"]).stderr.trimEnd().split("\n");
    expect(notes.slice(3)).toEqual(rest);
    expect(notes.slice(0, 3).every((note) => /line \d of/.test(note))).toBe(
      true,
    );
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
      `past: line 2 of ${home}/${log("").path} may have your text, in a form that past doesn't know: 'brand new'\n`,
    ]);
    expect(run(home, ["said", "hello"]).stderr).toBe("");
  });

  test.each([
    [
      "claude",
      "assistant/brand_new",
      {
        type: "assistant",
        message: { content: [{ type: "brand_new", text: "pool" }] },
      },
    ],
    [
      "codex",
      "event_msg/brand_new",
      { type: "event_msg", payload: { type: "brand_new", text: "pool" } },
    ],
    [
      "codex",
      "item_completed/BrandNew",
      {
        type: "event_msg",
        payload: {
          type: "item_completed",
          item: { type: "BrandNew", text: "pool" },
        },
      },
    ],
  ] as const)(
    "a new part of %s's records is named: %s",
    (app, kind, record) => {
      const home = homeOf(
        story([{ you: "hello" }, { raw: JSON.stringify(record) }], { app }),
      );
      const { exitCode, stderr } = run(home, ["said", "pool"]);
      expect(exitCode).toBe(1);
      expect(stderr).toContain(`in a form that past doesn't know: '${kind}'`);
      expect(run(home, ["said", "hello"]).stderr).toBe("");
    },
  );

  const codex = {
    app: "codex",
    id: "01a19c3e-77aa-7d10-8f52-6b1d0c9e4f20",
  } as const;
  const damaged = (file: LogFile) => ({
    ...file,
    bytes: file.bytes.slice(0, 40),
  });
  test.each([
    [
      "its compressed data is damaged",
      damaged(render(story([{ you: "pool" }], { ...codex, compressed: true }))),
    ],
    ["left out line 1 of", log(`${typed("x".repeat(17 << 20))}\n`)],
    [
      "can't tell the folder of ",
      ((file: LogFile) => ({ ...file, bytes: file.bytes.slice(90) }))(
        render(story([{ you: "pool" }], codex)),
      ),
    ],
  ])("with --project, a log that can't be read is named: %s", (why, file) => {
    const home = homeWith([file]);
    for (const args of [
      ["said", "pool", "--project", "web"],
      ["sessions", "--project", "web"],
    ]) {
      const { exitCode, stderr } = run(home, args);
      expect([args, exitCode]).toEqual([args, 2]);
      expect(stderr).toContain(why);
    }
    // Without --project, the list has the log, and says so too.
    const all = run(home, ["sessions"]);
    expect([all.exitCode, last(all.stdout)]).toEqual([0, "1 session."]);
    expect(all.stderr).toContain(why);
    // Another log can still have the answer.
    writeFiles(home, [
      render(story([{ you: "pool" }], { id: `${ID.slice(0, -1)}0` })),
    ]);
    const some = run(home, ["said", "pool", "--project", "web"]);
    expect([some.exitCode, last(some.stdout)]).toEqual([
      0,
      "1 match in 1 of 1 session.",
    ]);
    expect(some.stderr).toContain(why);
  });

  test("only a whole first line that is damaged says nothing about the folder", () => {
    const { bytes, ...file } = render(story([{ you: "hello" }], codex));
    const said = ["said", "pool", "--project", "web"];
    const cut = '{"type":"event_msg","payload":{"message":"pool\n';
    // A later line keeps the usual note, and so does the first one of Claude Code, whose other lines have the folder.
    for (const [home, line] of [
      [
        homeWith([
          { ...file, bytes: Buffer.concat([bytes, Buffer.from(cut)]) },
        ]),
        "",
      ],
      [homeWith([log(`${cut}${typed("hello")}\n`)]), "line 1 of "],
    ] as const) {
      const { exitCode, stderr } = run(home, said);
      expect(exitCode).toBe(2);
      expect(stderr).toMatch(new RegExp(`^past: ${line}.*may have your text`));
    }
    // The app is still writing this one.
    const home = homeWith([{ ...file, bytes: bytes.slice(0, 90) }]);
    for (const args of [said, ["sessions", "--project", "web"]]) {
      const { exitCode, stderr } = run(home, args);
      expect([args, exitCode, stderr]).toEqual([args, 1, ""]);
    }
  });

  test("a log without read permission is named, with --project too", () => {
    const home = homeOf(story([{ you: "pool" }]));
    const file = path.join(home, log("").path);
    fs.chmodSync(file, 0o000);
    // The administrator can read it all the same.
    if (process.getuid?.() === 0) return;
    for (const args of [
      ["said", "pool", "--project", "web"],
      ["sessions", "--project", "web"],
      ["show", ID],
    ]) {
      const { exitCode, stderr } = run(home, args);
      expect([args, exitCode]).toEqual([args, 2]);
      expect(stderr).toContain(`past: can't read ${file}: `);
    }
  });

  test("a log without a folder has no matches with --project, and no note", () => {
    const home = homeWith([
      log(`{"type":"user","message":{"content":"pool"}}\n`),
    ]);
    const { exitCode, stdout, stderr } = run(home, [
      "said",
      "pool",
      "--project",
      "web",
    ]);
    expect([exitCode, stdout, stderr]).toEqual([
      1,
      "No match in 0 sessions.\n",
      "",
    ]);
    expect(run(home, ["said", "pool"]).exitCode).toBe(0);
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

  test("a log that Codex is unpacking counts once", () => {
    const codex = story([{ you: "pool" }], {
      app: "codex",
      id: "01a19c3e-77aa-7d10-8f52-6b1d0c9e4f20",
    });
    const plain = render(codex);
    const home = homeWith([
      plain,
      { ...plain, path: `${plain.path}.decompress.12.1.tmp` },
      render({ ...codex, compressed: true }),
    ]);
    expect(last(run(home, ["said", "pool"]).stdout)).toBe(
      "1 match in 1 of 1 session.",
    );
  });

  test("a log that Codex packs after its folder was listed is found", () => {
    const file = render(
      story([{ you: "pool" }], {
        app: "codex",
        id: "01a19c3e-77aa-7d10-8f52-6b1d0c9e4f20",
        compressed: true,
      }),
    );
    const home = homeWith([file]);
    // A link to nothing is in the list, and is gone when the program looks at it.
    fs.symlinkSync("nothing", path.join(home, file.path.slice(0, -4)));
    const { exitCode, stdout, stderr } = run(home, ["said", "pool"]);
    expect([exitCode, last(stdout), stderr]).toEqual([
      0,
      "1 match in 1 of 1 session.",
      "",
    ]);
  });

  test("logs that Codex packs while their large folder is listed are found", async () => {
    const count = 3000;
    const home = homeWith([]);
    const folder = path.join(home, ".codex/archived_sessions");
    fs.mkdirSync(folder, { recursive: true });
    const plain = render(
      story([{ you: "pool" }], { app: "codex", id: "x" }),
    ).bytes;
    const packed = Bun.zstdCompressSync(plain);
    const names = Array.from(
      { length: count },
      (_, i) =>
        `rollout-2026-12-01T10-00-00-01a19c3e-77aa-7d10-8f52-${String(i).padStart(12, "0")}.jsonl`,
    );
    for (const name of names) fs.writeFileSync(path.join(folder, name), plain);
    let done = 0;
    // As Codex does it: the new name is there before the old one goes.
    const packer = setInterval(() => {
      for (const name of names.slice(done, done + 4)) {
        const file = path.join(folder, name);
        fs.writeFileSync(path.join(folder, "new.tmp"), packed);
        fs.renameSync(path.join(folder, "new.tmp"), `${file}.zst`);
        fs.unlinkSync(file);
      }
      done += 4;
    }, 0);
    try {
      while (done < count) {
        const child = Bun.spawn([PROGRAM, "said", "pool", "--limit", "1"], {
          env: { HOME: home },
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout, stderr] = await Promise.all([
          new Response(child.stdout).text(),
          new Response(child.stderr).text(),
        ]);
        expect([last(stdout)?.split(".")[0], stderr]).toEqual([
          `${count} matches in ${count} of ${count} sessions`,
          "",
        ]);
      }
    } finally {
      clearInterval(packer);
    }
  }, 60_000);

  test("a log that the system can't look at is named", () => {
    const { path: name } = render(
      story([], { app: "codex", id: "01a19c3e-77aa-7d10-8f52-6b1d0c9e4f20" }),
    );
    const home = homeOf(story([{ you: "hello" }]));
    const at = path.join(home, name);
    fs.mkdirSync(path.dirname(at), { recursive: true });
    // A link to itself.
    fs.symlinkSync(at, at);
    const { exitCode, stderr } = run(home, ["said", "pool"]);
    expect(exitCode).toBe(2);
    expect(stderr).toStartWith(`past: can't read ${at}: `);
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

  test.each([1, 11, 21, 31])(
    "random damage never stops it (%i)",
    (first) => {
      const codes = new Set<number | null>();
      for (let seed = first; seed < first + 10; seed++) {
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
    },
    60_000,
  );

  test("what Claude says as a second thought, also where a piece ends", () => {
    const thinks = (id: number, thinking: string) =>
      JSON.stringify({
        type: "assistant",
        timestamp: "2026-12-01T10:00:00.000Z",
        message: {
          id: `msg_${String(id)}`,
          model: "claude-opus-5-6",
          content: [{ type: "thinking", thinking }],
        },
      });
    const count = 4000;
    const text = Array.from({ length: count }, (_, i) =>
      [
        thinks(i, `A pool ${"x".repeat(i % 97)}`),
        thinks(i, `Now the pool ${"y".repeat(i % 89)}`),
      ].join("\n"),
    ).join("\n");
    const home = homeWith([log(`${typed("Go")}\n${text}\n`)]);
    for (const [word, found] of [
      ["pool", count],
      ["now", count],
      ["a pool", 0],
    ] as const)
      expect(last(run(home, ["said", word]).stdout) ?? "").toMatch(
        found === 0
          ? /^No match in 1 session/
          : new RegExp(`^${String(found)} matches in 1 of 1`),
      );
  });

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
    // These would be options.
    expect(
      open(
        homeOf(story([{ you: "pool" }], { ...odd, parent: "--last" })),
        "said",
        "pool",
      ),
    ).toEqual([`open again: cd ${root} && codex resume -- --last`]);
    expect(
      open(homeWith([log(`${typed("pool")}\n`, "--help")]), "said", "pool"),
    ).toEqual([
      "open again: cd /home/ada/web && claude --resume=--help  (that folder is gone)",
    ]);
    expect(
      open(
        homeOf(
          story([{ you: "pool" }], {
            app: "codex",
            id: "-x",
            folder: "-P",
            archived: true,
          }),
        ),
        "said",
        "pool",
      ),
    ).toEqual([
      "open again: cd -- -P && codex unarchive -- -x && codex resume -- -x  (that folder is gone)",
    ]);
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
    "a family \u{1f469}\u200d\u{1f467}",
    "\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645",
    "ends in \\",
    "\\' both \\\\''",
    "$'a'",
    "-n",
    "\u001b[1",
  ])("the command that opens a session goes to its folder %j", (name) => {
    const folder = path.join(root, "odd", name);
    fs.mkdirSync(folder, { recursive: true });
    const home = homeOf(story([{ you: "pool" }], { folder }));
    const open = (args: ReadonlyArray<string>, mark: RegExp) =>
      mark.exec(run(home, args).stdout)?.[1] ?? "";
    const printed = open(["said", "pool"], /open again: (.*)\n/);
    expect(printed).not.toMatch(/[\p{Cc}\p{Cf}]/u);
    // These shells read what a person would paste.
    for (const shell of SHELLS) {
      const { stdout } = Bun.spawnSync(
        [shell, "-c", `claude() { pwd; }; ${printed}`],
        { cwd: "/" },
      );
      expect([shell, stdout.toString()]).toEqual([shell, `${folder}\n`]);
    }
  });

  test.each([
    '--config=x={command="touch",args=["made"]}',
    "-x y",
    "-'; exit 3 #",
    "-\\",
    "-\u001b[1",
    "--",
    "-",
    "x -y",
  ])("an ID from a log is never an option of the app: %j", (odd) => {
    const codex = {
      app: "codex",
      id: "01a19c3e-77aa-7d10-8f52-6b1d0c9e4f20",
    } as const;
    const dash = odd.startsWith("-");
    const resume = ["resume", ...(dash ? ["--"] : []), odd];
    const cases = [
      [
        homeOf(
          story([{ you: "pool" }], { ...codex, folder: root, parent: odd }),
        ),
        resume,
      ],
      [
        homeWith([
          log(
            `${JSON.stringify({ type: "user", cwd: root, message: { content: "pool" } })}\n`,
            odd,
          ),
        ]),
        dash ? [`--resume=${odd}`] : ["--resume", odd],
      ],
      [
        homeOf(
          story([{ you: "pool" }], {
            ...codex,
            id: odd,
            folder: root,
            archived: true,
          }),
        ),
        ["unarchive", ...resume.slice(1), ...resume],
      ],
    ] as const;
    for (const [home, words] of cases) {
      const printed =
        /open again: (.*)\n/.exec(run(home, ["said", "pool"]).stdout)?.[1] ??
        "";
      for (const shell of SHELLS) {
        const { stdout } = Bun.spawnSync(
          [
            shell,
            "-c",
            `codex() { printf '%s\\0' "$@"; }; claude() { codex "$@"; }; ${printed}`,
          ],
          { cwd: "/" },
        );
        expect([shell, stdout.toString().split("\0").slice(0, -1)]).toEqual([
          shell,
          [...words],
        ]);
      }
    }
  });

  test("an ID with signs in it can't end its quotes, also in a shell that doesn't know them", () => {
    const parent = "x\u001b'; touch made #";
    const home = homeOf(
      story([{ you: "pool" }], {
        app: "codex",
        id: "01a19c3e-77aa-7d10-8f52-6b1d0c9e4f20",
        parent,
        folder: root,
      }),
    );
    const printed =
      /open again: (.*)\n/.exec(run(home, ["said", "pool"]).stdout)?.[1] ?? "";
    expect(printed).toEndWith(
      String.raw`codex resume $'x\033\047; touch made #'`,
    );
    for (const shell of [...SHELLS, "sh"])
      Bun.spawnSync([shell, "-c", `codex() { :; }; ${printed}`], {
        cwd: root,
      });
    expect(fs.existsSync(path.join(root, "made"))).toBe(false);
  });

  test("names of files are cleaned before they reach the terminal", () => {
    const odd = "7c1e\u001b]0;title\u0007\u001b[31m52d0";
    const home = homeWith([
      log(`${typed("pool")}\n{"cut\n`, odd),
      log("", `${odd}\u202e`),
    ]);
    for (const args of [
      ["said", "pool"],
      ["sessions"],
      ["show", "7c1e"],
      ["show", `${odd}\u001b`],
      ["show", odd],
    ]) {
      const { stdout, stderr } = run(home, args);
      expect(stdout + stderr).not.toMatch(/[^\P{Cc}\n]|\u202e/u);
      expect(stdout + stderr).not.toBe("");
    }
  });

  test("results that can't be written are an error, and a reader that has enough isn't", () => {
    const home = homeOf(
      story(Array.from({ length: 900 }, () => ({ you: "pool ".repeat(90) }))),
    );
    const ends = (args: string, to: string) => {
      const { exitCode, stdout, stderr } = Bun.spawnSync(
        [
          "bash",
          "-c",
          `"$0" ${args} ${to}; echo "${"$"}{PIPESTATUS[0]}"`,
          PROGRAM,
        ],
        { env: { HOME: home, PATH: process.env["PATH"] ?? "" } },
      );
      return [exitCode, last(stdout.toString()), stderr.toString()];
    };
    for (const args of [
      "said pool",
      "said nothing",
      "sessions",
      `show ${ID}`,
      "said pool --limit 900 --json",
    ]) {
      if (fs.existsSync("/dev/full"))
        expect([args, ...ends(args, "> /dev/full")]).toEqual([
          args,
          0,
          "2",
          "past: can't write the results: No space left on device\n",
        ]);
      const [, status, note] = ends(args, "| head -c 9 > /dev/null");
      expect(note).toBe("");
      // The reader can be gone before or after the last word, and the system can end the program then.
      expect(status).toMatch(/^(0|1|141)$/);
    }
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

  test("a subagent keeps its title when the session that started it has none", () => {
    const home = homeOf(
      story([{ agent: "Hello" }], { title: "" }),
      story([{ agent: "The pool is fine" }], {
        id: "a51c0f3e9b",
        title: "Its own",
        parent: ID,
      }),
    );
    expect(run(home, ["said", "pool"]).stdout).toContain(
      "Claude Code · Its own (subagent)\n",
    );
  });

  test("a phrase is found where the program puts it together from fields", () => {
    const home = homeOf(
      story([
        { you: "Start" },
        { slash: "/review", args: "the pool" },
        {
          asks: "How big?",
          options: [["Small", "one file"], ["Large"]],
          answer: "Small",
        },
        { you: ["Look at", "this picture"] },
        { run: "ls", prints: "out", complains: "err", exit: 0 },
      ]),
      story([{ raw: "" }], {
        app: "codex",
        id: "01a19c3e-77aa-7d10-8f52-6b1d0c9e4f20",
      }),
    );
    for (const text of [
      "/review the pool",
      "w t",
      "Small: one file",
      "How big?\n- Small",
      "file\n- Large",
      "How big?\nSmall",
      "at\nthis",
    ])
      expect([text, run(home, ["said", text]).exitCode]).toEqual([text, 0]);
    expect(run(home, ["ran", "--output", "out\nerr"]).exitCode).toBe(0);
  });

  test("the words of a Codex command that isn't a script", () => {
    const words = JSON.stringify({
      timestamp: "2026-12-01T10:00:00.000Z",
      type: "event_msg",
      payload: {
        type: "item_completed",
        item: {
          type: "CommandExecution",
          command: ["git", "add", "a b.ts"],
          exit_code: 0,
        },
      },
    });
    const home = homeOf(story([{ raw: words }], { app: "codex" }));
    expect(run(home, ["ran", "git add 'a b"]).exitCode).toBe(0);
    expect(run(home, ["touched", "a b.ts"]).exitCode).toBe(0);
  });

  test("letters that change their length in lower case", () => {
    const home = homeOf(
      story([
        { run: "echo \u212a/pool.ts \u023a\u023a", prints: "", exit: 0 },
        { run: `cat ${"\u1e9e".repeat(40)} pool.ts`, prints: "", exit: 0 },
        { run: "cat \u212aool.ts", prints: "", exit: 0 },
      ]),
    );
    const { exitCode, stdout } = run(home, ["touched", "pool.ts"]);
    expect([exitCode, last(stdout)]).toEqual([0, "1 match in 1 of 1 session."]);
    expect(stdout).toContain("2×");
    expect(run(home, ["touched", "\u023a\u023a"]).exitCode).toBe(0);
    expect(run(home, ["touched", "kool.ts"]).exitCode).toBe(1);
  });

  test("everything in the folder that the person is in", () => {
    const home = homeOf(
      story([{ writes: "/home/ada/web/src/pool.ts" }]),
      story([{ writes: "src/queue.ts" }], { id: `${ID.slice(0, -1)}0` }),
      story([{ writes: "/home/ada/website/pool.ts" }], {
        id: `${ID.slice(0, -1)}2`,
        folder: "/home/ada/website",
      }),
    );
    for (const [file, folder, matches] of [
      ["./", "/home/ada/web", 2],
      [".", "/home/ada/web/src", 2],
      ["..", "/home/ada/web/src", 2],
      ["../", "/home/ada/web", 3],
    ] as const)
      expect([
        file,
        run(home, ["touched", file], { PWD: folder }).stdout.match(/created/g)
          ?.length,
      ]).toEqual([file, matches]);
  });

  test("commands of the person, of the monitor, and those that never ran", () => {
    const home = homeOf(
      story([
        { byHand: "git status", prints: "clean tree" },
        { byHand: "git log", prints: "clean log" },
        { monitors: "git fetch" },
        { run: "git push", prints: "", refused: "person" },
        { run: "git pull", prints: "", refused: "hook" },
        { run: "git gc", prints: "broken", exit: 1 },
      ]),
    );
    const states = (...args: ReadonlyArray<string>) =>
      [
        ...run(home, args).stdout.matchAll(
          /^ {2}7c1e\S+ +\S+ \S+ {2}(.*\S)$/gm,
        ),
      ].map((m) => m[1]?.replace(/ {2,}/, " "));
    expect(states("ran", "git")).toEqual([
      "exit 1 git gc",
      "refused git pull",
      "refused git push",
      "background git fetch",
      "ended git log",
      "ended git status",
    ]);
    expect(states("ran", "--failed")).toEqual(["exit 1 git gc"]);
    expect(states("ran", "--output", "clean")).toEqual([
      "ended git log",
      "ended git status",
    ]);
    // The person said none of this.
    expect(run(home, ["said", "clean"]).exitCode).toBe(1);
    expect(run(home, ["said", "git"]).exitCode).toBe(1);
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
      `past: there are no logs in ${home}/.claude, ${home}/.codex, ${home}/.gemini, ${home}/.local/share/opencode, or ${home}/.t3\n`,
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
    expect(stderr).toContain("2 sessions start with '7c1e'");
    expect(stderr).toContain(ID);
    expect(run(home, ["show", "7c1e5"]).exitCode).toBe(0);
    expect(run(homeWith([log("")]), ["show", ID]).exitCode).toBe(1);
  });
  test("two logs with the same ID are told apart by their paths", () => {
    const other = render(story([{ you: "second" }]));
    const home = homeWith([
      render(story([{ you: "first" }])),
      // A colon in the path is no line.
      { ...other, path: `.claude/projects/web:2/${ID}.jsonl` },
      render(story([{ you: "third" }], { id: `${ID}0` })),
    ]);
    const { stdout } = run(home, ["said", "second"]);
    const [, place = ""] = /^ {2}(\S+)/m.exec(stdout) ?? [];
    expect(place).toBe(`${ID}:2`);
    const { exitCode, stderr } = run(home, ["show", place]);
    expect(stderr).toContain(`2 logs have the ID '${ID}'`);
    const paths = [...stderr.matchAll(/^past: (\/.*)$/gm)].map(
      ([, file = ""]) => file,
    );
    expect([exitCode, paths.length]).toEqual([2, 2]);
    const texts = paths.map((file) => {
      const whole = run(home, ["show", file]).stdout;
      expect(run(home, ["show", `${file}:2`]).stdout).toBe(whole);
      return / {4}(first|second)\n/.exec(whole)?.[1];
    });
    expect(new Set(texts)).toEqual(new Set(["first", "second"]));
  });
  test("a log by its path from the folder that the person is in", () => {
    const home = homeOf(story([{ you: "pool" }]));
    const folder = path.join(home, ".claude/projects");
    const [name = ""] = fs.readdirSync(folder);
    const whole = run(home, ["show", ID]).stdout;
    for (const [here, typed] of [
      [`${folder}/${name}`, `${ID}.jsonl`],
      [`${folder}/${name}`, `./${ID}.jsonl:1`],
      [folder, `./${name}/${ID}.jsonl`],
      [`${folder}/${name}`, `../${name}/${ID}.jsonl`],
    ] as const) {
      const shown = run(home, ["show", typed], { PWD: here });
      expect([typed, shown.exitCode, shown.stdout]).toEqual([typed, 0, whole]);
    }
    expect(run(home, ["show", `${ID}.jsonl`]).exitCode).toBe(1);
  });
  test("a log without one readable line", () => {
    const { exitCode, stderr } = run(homeWith([log('{"a\n{"b\n')]), [
      "show",
      ID,
    ]);
    expect(exitCode).toBe(2);
    expect(stderr).toContain("left out 2 lines");
  });
});

describe("the forms that Codex's logs had, by the version that wrote them", () => {
  const W = "/home/ada/web";
  const id = "01a19c3e-77aa-7d10-8f52-6b1d0c9e4f20";
  const steps: ReadonlyArray<Step> = [
    { you: "Fix the pool" },
    { run: "bun test", prints: "1 fail", complains: "timed out", exit: 1 },
    { edits: `${W}/src/pool.ts`, renamed: `${W}/lib/pool.ts` },
    { edits: `${W}/src/other.ts`, fails: true },
    { writes: `${W}/docs/pool.md` },
    { goes: `${W}/lib` },
    { deletes: `${W}/lib/old.ts` },
    { views: `${W}/lib/100% pool.png` },
    { views: `${W}/lib/none.png`, fails: true },
    { run: "rm -r lib", prints: "", refused: "person" },
    { byHand: "git status", prints: "clean" },
    { plans: "1. Test it" },
    { agent: "Done" },
  ];
  /** What Codex 0.144 kept of a command. */
  const inScript = (command: string) =>
    `const r = await tools.exec_command({ cmd: ${JSON.stringify(command)} });\ntext(r.output);\n`;
  test.each(VERSIONS)("%s", (version) => {
    const home = homeOf(story(steps, { app: "codex", id, version, folder: W }));
    const isScript = version === "0.144";
    const entries = run(home, ["show", id, "--json"])
      .stdout.trim()
      .split("\n")
      .map((line) => {
        const value: unknown = JSON.parse(line);
        const field = (key: string) =>
          typeof value === "object" && value !== null
            ? new Map<string, unknown>(Object.entries(value)).get(key)
            : undefined;
        return [
          field("role") ?? field("how") ?? field("result"),
          field("text") ?? field("file") ?? field("command"),
          field("exit"),
        ].filter((x) => x !== undefined);
      });
    expect(entries).toEqual([
      ["you", "Fix the pool"],
      isScript ? ["ended", inScript("bun test")] : ["failed", "bun test", 1],
      ["changed", `${W}/src/pool.ts`],
      ["created", `${W}/lib/pool.ts`],
      ["created", `${W}/docs/pool.md`],
      ["deleted", `${W}/lib/old.ts`],
      ["read", `${W}/lib/100% pool.png`],
      isScript ? ["unknown", inScript("rm -r lib")] : ["refused", "rm -r lib"],
      ["ok", "git status", 0],
      ["agent", "1. Test it"],
      ["agent", "Done"],
    ]);
    // The same through a search, which reads only some of the lines.
    for (const file of [
      "src/pool.ts",
      `${W}/lib/old.ts`,
      "100% pool.png",
      "lib/",
    ])
      expect([
        file,
        run(home, ["touched", file, "--project", "web"]).exitCode,
      ]).toEqual([file, 0]);
    expect(run(home, ["touched", "other.ts"]).exitCode).toBe(1);
    expect(run(home, ["ran", "--output", "timed out"]).exitCode).toBe(0);
  });

  test.each(["0.98", "0.136", "0.137", "0.180"])(
    "a subagent of %s belongs to the session that started it",
    (name) => {
      const other = "01a19c3f-77aa-7d10-8f52-6b1d0c9e4f21";
      // 0.136 was the last version without a field of its own for the parent.
      const version: Version = VERSIONS.find((v) => v === name) ?? "0.130";
      const home = homeOf(
        story([{ you: "Go" }], { app: "codex", id, version }),
        story([{ you: "Look at the pool" }], {
          app: "codex",
          id: other,
          parent: id,
          version,
        }),
      );
      expect(last(run(home, ["sessions"]).stdout)).toBe("1 session.");
      const { stdout } = run(home, ["said", "pool"]);
      expect(stdout).toContain("(subagent)\n");
      expect(stdout).toContain("lead agent  Look at the pool\n");
      expect(stdout).toContain(`codex resume ${id}\n`.replace("\n", ""));
    },
  );
});

describe("Antigravity", () => {
  const W = "/home/ada/web";
  const agy = {
    app: "antigravity",
    id: "3d1f8a11-4b0e-4c55-9d0a-2f6f7c1e52d0",
  } as const;
  /** The app's words in place of what a command printed that never ran. */
  const REFUSED: unknown = expect.stringContaining("Encountered error");

  test("everything that a session can hold", () => {
    const home = homeOf(
      story(
        [
          { you: "Fix the pool" },
          { thinks: "The pool is small" },
          { run: "bun test", prints: "1 fail", complains: "late", exit: 1 },
          { run: "ls", prints: "", exit: 0 },
          { reads: `${W}/src/pool.ts` },
          { edits: `${W}/src/pool.ts` },
          { edits: `${W}/src/other.ts`, fails: true },
          { writes: `${W}/docs/pool.md` },
          { run: "rm -r lib", prints: "", refused: "hook" },
          { run: "rm -r docs", prints: "", refused: "rule" },
          { run: "rm -r src", prints: "", refused: "person" },
          { run: "", prints: "", exit: 0 },
          { run: "rm", prints: "", refused: "app" },
          {
            asks: "How big?",
            options: [["Small", "one file"], ["Large"]],
            answer: "Small\nor so",
          },
          { run: "sleep 9", prints: "" },
          { agent: "Done" },
        ],
        agy,
      ),
    );
    expect(shown(home, "3d1f")).toEqual(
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
        { file: `${W}/docs/pool.md`, how: "created" },
        ...["rm -r lib", "rm -r docs", "rm -r src"].map((command) => ({
          command,
          result: "refused",
          output: REFUSED,
        })),
        // The agent asked in the same message, and what it says comes before what it runs.
        { role: "agent", text: "How big?\n- Small: one file\n- Large" },
        { role: "agent", text: "Anything else?" },
        { command: "rm", result: "refused", output: REFUSED },
        { role: "you", text: "Small\nor so" },
        { command: "sleep 9", result: "unknown" },
        { role: "agent", text: "Done" },
      ].map((entry) => ({ project: W, title: "Pool", ...entry })),
    );
    // The same through a search, which reads only some of the lines.
    expect(run(home, ["touched", "docs/pool.md"]).exitCode).toBe(0);
    expect(run(home, ["touched", "other.ts"]).exitCode).toBe(1);
    expect(run(home, ["said", "small"]).stdout).not.toContain("The pool is");
  });

  test("a command that was left running has the end that came later", () => {
    const home = homeOf(
      story(
        [
          { you: "Go" },
          { run: "bun a", prints: "bad", exit: 3, later: true },
          { run: "bun b", prints: "fine", exit: 0, later: true },
          { run: "bun c", prints: "", later: true },
          { run: "bun d", prints: "", exit: 0, later: true },
          { run: "bun e", prints: "so far", background: true },
          { agent: "They run" },
        ],
        agy,
      ),
    );
    const commands = shown(home, "3d1f").filter((entry) => "command" in entry);
    expect(commands).toEqual(
      [
        { command: "bun a", result: "failed", exit: 3, output: "bad" },
        { command: "bun b", result: "ok", exit: 0, output: "fine" },
        {
          command: "bun c",
          result: "ended",
          output: "Tool execution was canceled",
        },
        { command: "bun d", result: "ok", exit: 0 },
        { command: "bun e", result: "background", output: "so far" },
      ].map((entry) => ({ project: W, title: "Pool", ...entry })),
    );
    expect(run(home, ["ran", "--failed", "bun"]).stdout).toContain(
      "  exit 3  bun a\n",
    );
    expect(last(run(home, ["ran", "--failed"]).stdout)).toBe(
      "1 match in 1 of 1 session.",
    );
  });

  test("where a session ran decides how it is opened again", () => {
    const opened = (place: "app" | "cli" | "t3") => {
      const { stdout } = run(
        homeOf(story([{ you: "The pool" }], { ...agy, place })),
        ["said", "pool"],
      );
      expect(stdout).toContain("  you  The pool\n");
      expect(stdout).toContain(
        `Antigravity${place === "t3" ? " in T3 Code" : ""} · Pool\n`,
      );
      return /open again: (.*)\n/.exec(stdout)?.[1];
    };
    expect(opened("cli")).toBe(
      `cd ${W} && agy --conversation ${agy.id}  (that folder is gone)`,
    );
    expect(opened("app")).toBe("in the app");
    expect(opened("t3")).toBe("in T3 Code");
  });

  test("a subagent belongs to the session that started it, and its task is the lead agent's", () => {
    const child = "9b8c7d6e-4b0e-4c55-9d0a-2f6f7c1e52d1";
    const home = homeOf(
      story([{ you: "Go" }], agy),
      story([{ you: "Look at the pool" }, { you: "And the queue" }], {
        ...agy,
        id: child,
        parent: agy.id,
        title: "Its own",
      }),
    );
    const { stdout } = run(home, ["said", "pool"]);
    expect(stdout).toContain("Antigravity · Pool (subagent)\n");
    expect(stdout).toContain("lead agent  Look at the pool\n");
    expect(shown(home, child).map(({ role, text }) => [role, text])).toEqual([
      ["lead agent", "Look at the pool"],
      // The person can write to a subagent, too.
      ["you", "And the queue"],
    ]);
    expect(last(run(home, ["sessions"]).stdout)).toBe("1 session.");
    expect(run(home, ["said", "pool", "--json"]).stdout).toContain(
      `"session":"${child}","line":1,"parent":"${agy.id}"`,
    );
  });

  test("the task of a subagent is its title when nothing else gives one", () => {
    const { title: _, ...untitled } = story([{ you: "Look at the pool" }], {
      ...agy,
      parent: "9b8c7d6e-4b0e-4c55-9d0a-2f6f7c1e52d1",
    });
    expect(run(homeOf(untitled), ["said", "pool"]).stdout).toStartWith(
      "web · Antigravity · Look at the pool",
    );
  });

  test("a subagent's report is found once, in its own log, though the session that gets it has a copy", () => {
    const child = "9b8c7d6e-4b0e-4c55-9d0a-2f6f7c1e52d1";
    const report = "The cause is the uncached tokenizer step.";
    const home = homeOf(
      story(
        [{ you: "Why is the build slow?" }, { hears: report, sender: child }],
        agy,
      ),
      story([{ you: "Look at the build" }, { sends: report }], {
        ...agy,
        id: child,
        parent: agy.id,
      }),
    );
    const { stdout } = run(home, ["said", "tokenizer"]);
    expect(last(stdout)).toBe("1 match in 1 of 1 session.");
    expect(stdout).toContain(
      `9b8c7d6e:2  2026-12-01 11:00  agent  ${report}\n`,
    );
  });

  test("a file that was added to is changed, and one that was written is created", () => {
    const home = homeOf(
      story(
        [{ writes: `${W}/a.md` }, { writes: `${W}/b.md`, adds: true }],
        agy,
      ),
    );
    const { stdout } = run(home, ["touched", `${W}/`]);
    expect(stdout).toMatch(/ created +\S*a\.md\n/);
    expect(stdout).toMatch(/ changed +\S*b\.md\n/);
  });

  test("a line that only says that a command isn't done doesn't hide its end", () => {
    const steps = ["make a", "make b", "make c"].map((command, i) => ({
      run: command,
      prints: "",
      exit: i,
      waits: true,
    }));
    const { stdout } = run(homeOf(story(steps, agy)), ["ran", "make"]);
    expect(stdout).toMatch(/ ok +make a\n/);
    expect(stdout).toMatch(/ exit 1 +make b\n/);
    expect(stdout).toMatch(/ exit 2 +make c\n/);
  });

  test("a number that comes again gives its result to the last command that had it", () => {
    const step = (index: number, more: object) => ({
      raw: JSON.stringify({ step_index: index, status: "DONE", ...more }),
    });
    const calls = (index: number, ...commands: ReadonlyArray<string>) =>
      step(index, {
        type: "PLANNER_RESPONSE",
        tool_calls: commands.map((CommandLine) => ({
          name: "run_command",
          args: { CommandLine },
        })),
      });
    const content = "Command exited with code 1.";
    const home = homeOf(
      story(
        [
          calls(1, "make one", "make two", "make three"),
          step(2, { type: "USER_INPUT", content: "Stop" }),
          calls(3, "make four"),
          step(4, { type: "GENERIC", content }),
        ],
        agy,
      ),
    );
    // The first of these searches has no reason to read the message with the last command.
    expect(run(home, ["ran", "three"]).stdout).toMatch(/ no end +make three\n/);
    expect(run(home, ["ran", "four"]).stdout).toMatch(/ exit 1 +make four\n/);
  });

  test("only the start of a title's file is read, and a pipe in its place holds nothing up", () => {
    const { title: _, ...untitled } = story([{ you: "The pool" }], agy);
    const home = homeOf(untitled);
    const file = path.join(
      home,
      `.gemini/antigravity/annotations/${agy.id}.pbtxt`,
    );
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const said = () => {
      const { exitCode, stdout } = Bun.spawnSync([PROGRAM, "said", "pool"], {
        env: { HOME: home },
        timeout: 20_000,
      });
      return { exitCode, head: stdout.toString().split("\n")[0] ?? "" };
    };
    fs.writeFileSync(file, `title:"${"long ".repeat(100_000)}"\n`);
    const { exitCode, head } = said();
    expect(exitCode).toBe(0);
    expect(head).toContain("Antigravity · long long");
    expect(head.length).toBeLessThan(5000);
    fs.rmSync(file);
    expect(Bun.spawnSync(["mkfifo", file]).exitCode).toBe(0);
    expect(said()).toEqual({
      exitCode: 0,
      head: "web · Antigravity · The pool",
    });
  }, 60_000);

  test("an agent that T3 Code started finds the same sessions", () => {
    const home = homeOf(
      story([{ you: "pool" }], { ...agy, place: "t3" }),
      story([{ you: "pool" }], { ...agy, id: `${agy.id.slice(0, -1)}1` }),
    );
    const accounts = `${home}/.t3/userdata/providers/antigravity`;
    const [account = ""] = fs.readdirSync(accounts);
    for (const env of [{}, { GEMINI_HOME: `${accounts}/${account}` }]) {
      const { stdout } = run(home, ["said", "pool"], env);
      expect(last(stdout)).toBe("2 matches in 2 of 2 sessions.");
      expect(stdout).toContain("open again: in T3 Code\n");
    }
    const env = { GEMINI_HOME: `${home}/.gemini` };
    expect(last(run("/nowhere", ["said", "pool"], env).stdout)).toBe(
      "1 match in 1 of 1 session.",
    );
  });

  test("a title with other letters, quotes and line breaks", () => {
    const title = 'Ærø\'s "big" pool \\ 日本';
    const home = homeOf(story([{ you: "pool" }], { ...agy, title }));
    expect(run(home, ["said", "pool"]).stdout).toContain(` ${title}\n`);
  });

  test("the folder is in a database beside the logs", () => {
    const home = homeOf(
      story([{ you: "pool" }], { ...agy, folder: "/srv/Ærø 100%" }),
      story([{ you: "pool" }], { ...agy, id: ID }),
    );
    const { stdout } = run(home, ["said", "pool", "--project", "ærø 1"]);
    expect(last(stdout)).toBe("1 match in 1 of 1 session.");
    expect(stdout).toContain("Ærø 100% · Antigravity · Pool\n");
  });

  test("--project leaves out a session whose folder isn't known", () => {
    const home = homeWith([
      render(
        story(
          [{ you: "pool" }, { raw: '{"type":"NEW","content":"pool"}' }],
          agy,
        ),
      ),
      render(story([{ you: "pool" }])),
    ]);
    const { stdout, stderr } = run(home, ["said", "pool", "--project", "web"]);
    expect(last(stdout)).toBe("1 match in 1 of 1 session.");
    expect(stderr).toBe("");
    expect(last(run(home, ["said", "pool"]).stdout)).toBe(
      "2 matches in 2 of 2 sessions.",
    );
  });

  test("a new type of record is named", () => {
    const home = homeOf(
      story(
        [{ you: "hello" }, { raw: '{"type":"NEW","content":"pool"}' }],
        agy,
      ),
    );
    const { exitCode, stderr } = run(home, ["said", "pool"]);
    expect(exitCode).toBe(1);
    expect(stderr).toContain("in a form that past doesn't know: 'NEW'");
  });

  test("other files in its folders are no trouble", () => {
    const at = `.gemini/antigravity/brain/${agy.id}`;
    const home = homeWith([
      render(story([{ you: "pool" }], agy)),
      {
        path: ".gemini/antigravity/brain/note.txt",
        bytes: encoder.encode("a"),
      },
      { path: `${at}/task.md`, bytes: encoder.encode("pool") },
      {
        path: `${at}/.system_generated/subagents/odd.json`,
        bytes: encoder.encode("{"),
      },
      {
        path: ".gemini/antigravity/brain/empty/.system_generated/logs/transcript_full.jsonl",
        bytes: new Uint8Array(),
      },
      {
        path: `.gemini/antigravity/annotations/${agy.id}.pbtxt`,
        bytes: Buffer.from('title:"\\', "latin1"),
      },
    ]);
    const { exitCode, stdout, stderr } = run(home, ["said", "pool"]);
    expect([exitCode, last(stdout), stderr]).toEqual([
      0,
      "1 match in 1 of 1 session.",
      "",
    ]);
  });
});

describe("the folder that a session started in", () => {
  test("is named when it is the top one", () => {
    const home = homeOf(story([{ you: "pool" }], { folder: "/" }));
    expect(run(home, ["sessions"]).stdout).toStartWith(
      "/ · Claude Code · Pool",
    );
  });
  test("is found in the other case, with the letters that have two forms", () => {
    const home = homeOf(
      story([{ you: "pool" }, { edits: "/w/ΟΔΟΣ/ΛΟΓΟΣ.ts" }], {
        folder: "/w/ΟΔΟΣ",
      }),
      story([{ you: "pool" }], { id: `${ID}0`, folder: "/w/İzmir" }),
    );
    const sessions = readAll(home);
    for (const project of ["οδος", "οδοσ", "ΟΔΟΣ", "izmir", "İzmir"]) {
      const q = { said: ["pool"], project };
      expect({ project, ...compare(home, sessions, q) }).toEqual({
        project,
        matches: 1,
        missing: [],
        extra: [],
      });
      expect(run(home, ["sessions", "--project", project]).exitCode).toBe(0);
    }
    for (const touched of ["λογος.ts", "λογοσ.ts", "οδος/"])
      expect({ touched, ...compare(home, sessions, { touched }) }).toEqual({
        touched,
        matches: 1,
        missing: [],
        extra: [],
      });
  });
  const at = (cwd: string, text: string) =>
    JSON.stringify({
      type: "user",
      timestamp: "2026-12-01T10:00:00.000Z",
      cwd,
      message: { role: "user", content: text },
    });

  test("is the first one in the log, also when a later line has the text and another folder", () => {
    const lines = [
      '{"type":"summary","summary":"Hello"}',
      at("/home/ada/web", "hello"),
      at("/home/ada/other", "the pool"),
    ];
    const home = homeWith([log(`${lines.join("\n")}\n`)]);
    const found = (project: string) =>
      run(home, ["said", "pool", "--project", project]).exitCode;
    expect([found("web"), found("other")]).toEqual([0, 1]);
  });

  test("completes the short path of a file", () => {
    const home = homeOf(
      story([{ you: "Go" }, { edits: "src/pool.ts" }], {
        app: "codex",
        id: "01a19c3e-77aa-7d10-8f52-6b1d0c9e4f20",
      }),
    );
    const { stdout } = run(home, ["touched", "/home/ada/web/"]);
    expect(stdout).toMatch(/ changed +src\/pool\.ts\n/);
  });

  test("can be far above the first message, which is the title when there is no other", () => {
    const start = '{"type":"system","cwd":"/home/ada/web"}';
    const long = JSON.stringify({
      type: "file-history-snapshot",
      snapshot: "x".repeat(60_000),
    });
    const lines = [
      start,
      ...Array.from({ length: 10 }, () => long),
      typed("the pool"),
    ];
    const home = homeWith([log(`${lines.join("\n")}\n`)]);
    expect(run(home, ["sessions"]).stdout).toContain(
      "web · Claude Code · the pool\n",
    );
  });

  test("is found below a long start that doesn't name it", () => {
    const long = JSON.stringify({
      type: "file-history-snapshot",
      snapshot: "x".repeat(60_000),
    });
    const lines = [
      ...Array.from({ length: 10 }, () => long),
      typed("the pool"),
    ];
    const home = homeWith([log(`${lines.join("\n")}\n`)]);
    const { stdout } = run(home, ["sessions", "--project", "web"]);
    expect(last(stdout)).toBe("1 session.");
    expect(stdout).toContain("web · Claude Code · the pool\n");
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

test("the install steps in the README put only the program into the folder", () => {
  const readme = fs.readFileSync(
    path.join(import.meta.dirname, "../README.md"),
    "utf8",
  );
  const steps = [...readme.matchAll(/^tar -xzf (\S+\.tar\.gz).*$/gm)];
  expect(steps.length).toBe(2);
  for (const [step, archive = ""] of steps) {
    const from = fs.mkdtempSync(path.join(root, "release-"));
    const to = fs.mkdtempSync(path.join(root, "project-"));
    const files = ["past", "LICENSE", "THIRD-PARTY-NOTICES"];
    for (const name of files) fs.writeFileSync(path.join(from, name), "ours");
    fs.writeFileSync(path.join(to, "LICENSE"), "theirs");
    Bun.spawnSync(["tar", "-czf", path.join(to, archive), ...files], {
      cwd: from,
    });
    Bun.spawnSync(["bash", "-c", step], { cwd: to });
    expect(fs.readdirSync(to).toSorted()).toEqual(["LICENSE", "past", archive]);
    expect(fs.readFileSync(path.join(to, "LICENSE"), "utf8")).toBe("theirs");
  }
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

test("the program says the version of the package", () => {
  const about = fs.readFileSync(
    path.join(import.meta.dirname, "../package.blood"),
    "utf8",
  );
  const version = /version: "(.+)"/.exec(about)?.[1] ?? "none";
  expect(run(root, ["--version"]).stdout).toBe(`${version}\n`);
});

test("the second log of a continued Codex session opens by the ID of the first", () => {
  const first = "01a19c3e-77aa-7d10-8f52-6b1d0c9e4f20";
  const id = `${first}_01a19c3f-77aa-7d10-8f52-6b1d0c9e4f21`;
  const home = homeOf(story([{ you: "pool" }], { app: "codex", id }));
  const { stdout } = run(home, ["said", "pool"]);
  expect(/codex resume (\S+)/.exec(stdout)?.[1]).toBe(first);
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
