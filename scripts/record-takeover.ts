/**
 * Lets version 1 of OpenCode write a session for each state that one can be in, and version 2 take them over:
 * `bun scripts/record-takeover.ts OLDER… VERSION-1 VERSION-2 > tests/takeover-1.2.0.json`, with the paths of the programs.
 * The older ones each write sessions before that, because version 2 can't read all that they wrote. The recordings in
 * `tests/` have 0.6.10, 1.0.50, 1.0.150, 1.2.0, and 2.6.7 in one, and 1.19.6 and 2.6.7 in the other. The releases around
 * 1.2 took the files of 2025 into their database, except for those from before 0.6, and 1.19.6 doesn't do that any more.
 * It saves the rows from before, and those that are new or other after, so that the tests can compare what `past` finds in
 * both. How it runs the programs is in `record-opencode.ts`.
 */
import { Database } from "bun:sqlite";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { Console, Effect } from "effect";
import { FetchHttpClient } from "effect/http";
import type { HttpClient } from "effect/http";
import { Any } from "../tests/oracle.ts";
import {
  app,
  firstOf,
  MODEL,
  PATCHES,
  person,
  problem,
  rowsIn,
  turns,
  until,
  written,
} from "./record-opencode.ts";
import type { App, Call, RecordError, Turn } from "./record-opencode.ts";

const bash = (command: string, more: object = {}): Turn => [
  ["bash", { command, description: "x", ...more }],
];
const QUESTIONS = [
  {
    question: "How big?",
    header: "Size",
    options: [
      { label: "Small", description: "one file" },
      { label: "Large", description: "all" },
    ],
  },
];
/** A command that prints more than OpenCode keeps in its notes, and then `end`. */
const long = (end: string) =>
  bash(`head -c 48000 /dev/zero | tr '\\0' x; echo ${end}`);
const PICTURE =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

/** What a person does in version 1. */
const first = (call: Call, web: string) => {
  const model = (modelID: string) => ({ providerID: "acme", modelID });
  const made = (title: string) =>
    Effect.map(
      call("POST", "/session", { title }),
      (session) => session.get("id").text,
    );
  const send = (
    where: "message" | "prompt_async",
    id: string,
    parts: ReadonlyArray<object>,
    modelID = MODEL,
  ) =>
    call("POST", `/session/${id}/${where}`, { parts, model: model(modelID) });
  const text = (words: string) => [{ type: "text", text: words }];
  /** The person writes something, and the agent is done with it. */
  const done = (id: string, words: string, modelID?: string) =>
    send("message", id, text(words), modelID);
  /** The person writes something, and this comes back at once. */
  const say = (id: string, words: string) =>
    send("prompt_async", id, text(words));
  const messages = (id: string) => call("GET", `/session/${id}/message`);
  /** Waits until a tool of the session runs and has printed something, when it is a command. */
  const runs = (id: string) =>
    until(
      Effect.map(
        messages(id),
        (all) =>
          all.list
            .flatMap((message) => message.get("parts").list)
            .find((part) => {
              const state = part.get("state");
              return (
                state.get("status").text === "running" &&
                (part.get("tool").text !== "bash" ||
                  state.get("metadata").get("output").text !== "")
              );
            }) ?? new Any(undefined),
      ),
    );
  /** Waits until the session is quiet. */
  const quiet = (id: string) =>
    until(
      Effect.map(call("GET", "/session/status"), (all) =>
        all.get(id).get("type").text === "busy"
          ? new Any(undefined)
          : new Any(true),
      ),
    );
  const permission = (reply: object) =>
    Effect.gen(function* () {
      const asked = yield* until(
        Effect.map(call("GET", "/permission"), firstOf),
      );
      yield* call("POST", `/permission/${asked.get("id").text}/reply`, {
        ...reply,
      });
    });
  const question = Effect.map(
    until(Effect.map(call("GET", "/question"), firstOf)),
    (open) => open.get("id").text,
  );
  /** A message of the person with these words. */
  const find = (id: string, words: string) =>
    Effect.map(
      messages(id),
      (all) =>
        all.list
          .find((message) =>
            message
              .get("parts")
              .list.some((part) => part.get("text").text === words),
          )
          ?.get("info")
          .get("id").text ?? "",
    );
  return {
    call,
    web,
    model,
    made,
    send,
    done,
    say,
    messages,
    runs,
    quiet,
    permission,
    question,
    find,
  };
};
type First = ReturnType<typeof first>;

const commands = ({
  call,
  made,
  model,
  done,
  say,
  runs,
  quiet,
  permission,
}: First) =>
  Effect.gen(function* () {
    const id = yield* made("Commands");
    turns.push(
      bash("echo beta; exit 3"),
      bash("echo beta-ok"),
      bash("true"),
      bash("echo beta-slow; sleep 5", { timeout: 1000 }),
      bash("dd if=beta"),
      "Ran them",
    );
    yield* done(id, "Run beta");
    yield* call("POST", `/session/${id}/shell`, {
      agent: "build",
      command: "echo by hand",
      model: model(MODEL),
    });
    for (const reply of [
      { reply: "reject", message: "beta-no: keep that log" },
      { reply: "reject" },
    ]) {
      turns.push(bash("rm beta.log"));
      yield* say(id, "Clean up");
      yield* permission(reply);
      yield* Effect.sleep("1 second");
      yield* quiet(id);
      turns.length = 0;
    }
    const other = yield* made("Stopped");
    turns.push(bash("echo gamma-stop; sleep 60"));
    yield* say(other, "Wait for gamma");
    yield* runs(other);
    yield* call("POST", `/session/${other}/abort`);
    yield* quiet(other);
    turns.length = 0;
    yield* Effect.forkChild(
      Effect.ignore(
        call("POST", `/session/${other}/shell`, {
          agent: "build",
          command: "echo gamma-hand; sleep 60",
          model: model(MODEL),
        }),
      ),
    );
    yield* runs(other);
    yield* call("POST", `/session/${other}/abort`);
    yield* quiet(other);
    yield* Effect.sleep("1 second");
  });

/** Files, commands, and an answer from so long ago that version 1 marks their results as cleared. */
const cleared = ({ call, web, made, done, say, question }: First) =>
  Effect.gen(function* () {
    const id = yield* made("Cleared");
    const files = yield* made("Files");
    for (const one of [id, files]) {
      const at = `${web}/${one === id ? "old" : "new"}`;
      turns.push(
        [["write", { filePath: `${at}.ts`, content: "one\n" }]],
        [["write", { filePath: `${at}.ts`, content: "two\n" }]],
        [["read", { filePath: `${at}.ts` }]],
        [
          [
            "edit",
            { filePath: `${at}.ts`, oldString: "two", newString: "three" },
          ],
        ],
        [
          [
            "edit",
            { filePath: `${at}.ts`, oldString: "none", newString: "two" },
          ],
        ],
        [["read", { filePath: `${at}-none.ts` }]],
        "Changed them",
      );
      yield* done(one, "Make a file");
      const name = path.basename(at);
      turns.push(
        [
          [
            "apply_patch",
            {
              patchText: `*** Begin Patch\n*** Update File: ${name}.ts\n*** Move to: ${name}/moved.ts\n@@\n-three\n+four\n*** Add File: ${name}-added.ts\n+one\n*** End Patch`,
            },
          ],
        ],
        [
          [
            "apply_patch",
            {
              patchText: `*** Begin Patch\n*** Delete File: ${name}-added.ts\n*** End Patch`,
            },
          ],
        ],
        "Patched them",
      );
      yield* done(one, "Rename it", PATCHES);
    }
    turns.push([["question", { questions: QUESTIONS }]], "Small it is");
    yield* say(id, "Ask me");
    yield* call("POST", `/question/${yield* question}/reply`, {
      answers: [["Small", "or so"]],
    });
    yield* Effect.sleep("2 seconds");
    turns.length = 0;
    turns.push(
      bash("echo delta-needle; exit 2"),
      bash("true"),
      long("delta-end"),
      ...Array.from({ length: 7 }, () => long("filler")),
      "Printed a lot",
    );
    yield* done(id, "Print a lot");
    yield* done(id, "One more");
    yield* done(id, "And one more");
    yield* until(
      Effect.map(
        call("GET", `/session/${id}/message`),
        (all) =>
          all.list
            .flatMap((message) => message.get("parts").list)
            .find(
              (part) =>
                part.get("state").get("time").get("compacted").value !==
                undefined,
            ) ?? new Any(undefined),
      ),
    );
  });

/** Questions, summaries, messages taken back, copies, subagents, and files that the person sent. */
const talk = ({
  call,
  web,
  made,
  send,
  done,
  say,
  quiet,
  question,
  find,
}: First) =>
  Effect.gen(function* () {
    const asks = yield* made("Questions");
    for (const how of ["reply", "reject"] as const) {
      turns.push([["question", { questions: QUESTIONS }]], "I see");
      yield* say(asks, "Ask me");
      yield* call(
        "POST",
        `/question/${yield* question}/${how}`,
        how === "reply" ? { answers: [["Large"]] } : {},
      );
      yield* Effect.sleep("1 second");
      yield* quiet(asks);
      turns.length = 0;
    }
    const compacted = yield* made("Compacted");
    yield* done(compacted, "epsilon before");
    yield* call("POST", `/session/${compacted}/summarize`, {
      providerID: "acme",
      modelID: MODEL,
    });
    yield* quiet(compacted);
    yield* done(compacted, "epsilon after");
    for (const title of ["Taken back", "Taken back, then on"]) {
      const id = yield* made(title);
      yield* done(id, "zeta one");
      yield* done(id, "zeta two");
      yield* call("POST", `/session/${id}/revert`, {
        messageID: yield* find(id, "zeta two"),
      });
      if (title !== "Taken back") yield* done(id, "zeta three");
    }
    const source = yield* made("First");
    yield* done(source, "eta one");
    const fork = yield* call("POST", `/session/${source}/fork`, {});
    yield* done(fork.get("id").text, "eta two");
    const lead = yield* made("Lead");
    turns.push(
      [
        [
          "task",
          {
            description: "Look at theta",
            prompt: "Look at theta",
            subagent_type: "general",
          },
        ],
      ],
      bash("echo theta-inside"),
      "theta is fine",
      "The subagent is done",
    );
    yield* done(lead, "Send someone to theta");
    turns.push("iota is fine", "Checked iota");
    yield* call("POST", `/session/${lead}/command`, {
      command: "check",
      arguments: "iota",
    });
    turns.length = 0;
    fs.writeFileSync(path.join(web, "note.txt"), "a note\n");
    const sent = yield* made("Attachments");
    const note = {
      type: "file",
      mime: "text/plain",
      filename: "note.txt",
      url: `file://${web}/note.txt`,
    };
    yield* send("message", sent, [
      { type: "text", text: "Look at kappa" },
      { type: "file", mime: "image/png", filename: "a.png", url: PICTURE },
      note,
      { type: "text", text: "and at kappa-two" },
      { type: "agent", name: "general" },
    ]);
    yield* send("message", sent, [note]);
    for (const title of [
      "Deleted later",
      "Taken back later",
      "Went on later",
    ]) {
      const id = yield* made(title);
      yield* done(id, "lambda one");
      yield* done(id, "lambda two");
    }
  });

/**
 * What the releases of 2025 did. Each has its number in its titles, and one session goes through all of them. The first
 * ones can't give a session a title, so `titles` has it for later, with the ID.
 */
const YEARS = "Through the years";
const ADAPTER = "@ai-sdk/openai-compatible";
/** Puts what the oldest ones talk to a model with into `cache`. The newest one, which they would take, no longer fits. */
const adapter = (cache: string) =>
  Effect.try({
    try: () => {
      const { exitCode, stderr } = Bun.spawnSync(
        [process.execPath, "add", "--cwd", cache, `${ADAPTER}@1.0.22`],
        { env: { HOME: cache, PATH: "/usr/bin:/bin" } },
      );
      if (exitCode !== 0) throw new Error(stderr.toString());
      fs.writeFileSync(
        path.join(cache, "package.json"),
        `{"dependencies":{"${ADAPTER}":"latest"}}`,
      );
    },
    catch: problem,
  });
const early = (
  call: Call,
  web: string,
  number: string,
  titles: Map<string, string>,
) =>
  Effect.gen(function* () {
    const made = (title: string) =>
      Effect.map(call("POST", "/session", {}), (session) => {
        const id = session.get("id").text;
        titles.set(title, id);
        return id;
      });
    // The first ones want the model in two fields of their own.
    const say = (id: string, text: string) =>
      call("POST", `/session/${id}/message`, {
        parts: [{ type: "text", text }],
        model: { providerID: "acme", modelID: MODEL },
        providerID: "acme",
        modelID: MODEL,
      });
    const id = yield* made(`From ${number}`);
    const at = `${web}/nu-${number}.ts`;
    turns.push(
      bash("echo nu; exit 3"),
      bash("echo nu-ok; echo nu-late >&2"),
      bash("true"),
      bash("echo nu-slow; sleep 5", { timeout: 1000 }),
      bash("dd if=nu"),
      [["write", { filePath: at, content: "one\n" }]],
      [["read", { filePath: at }]],
      [["write", { filePath: at, content: "two\n" }]],
      [["edit", { filePath: at, oldString: "two", newString: "three" }]],
      [["edit", { filePath: at, oldString: "none", newString: "two" }]],
      "Looked at nu",
    );
    yield* say(id, "Look at nu");
    turns.length = 0;
    turns.push(bash("echo nu-stop; sleep 60"));
    yield* Effect.forkChild(Effect.ignore(say(id, "Wait for nu")));
    yield* until(
      Effect.map(
        call("GET", `/session/${id}/message`),
        (all) =>
          all.list
            .flatMap((message) => message.get("parts").list)
            .find(
              (part) => part.get("state").get("status").text === "running",
            ) ?? new Any(undefined),
      ),
    );
    yield* Effect.sleep("2 seconds");
    yield* call("POST", `/session/${id}/abort`);
    yield* Effect.sleep("2 seconds");
    turns.length = 0;
    const back = yield* made(`Taken back later, ${number}`);
    yield* say(back, "xi one");
    yield* say(back, "xi two");
    yield* say(
      titles.get(YEARS) ?? (yield* made(YEARS)),
      `omicron in ${number}`,
    );
  });

/** What was open when version 1 ended. */
const open = (
  { call, made, say, runs }: First,
  when: string,
  command: string,
) =>
  Effect.gen(function* () {
    const id = yield* made(`Command ${when}`);
    turns.push(bash(command));
    yield* say(id, "Start it");
    yield* runs(id);
    const asked = yield* made(`Question ${when}`);
    turns.push([["question", { questions: QUESTIONS }]]);
    yield* say(asked, "Ask me");
    yield* until(Effect.map(call("GET", "/question"), firstOf));
    const refused = yield* made(`Permission ${when}`);
    turns.push(bash("rm it"));
    yield* say(refused, "Remove it");
    yield* until(Effect.map(call("GET", "/permission"), firstOf));
    turns.length = 0;
  });

/** What a person does with some of the sessions once version 2 has them. */
const later = (call: Call, web: string, ids: ReadonlyMap<string, string>) =>
  Effect.gen(function* () {
    const { done } = person(call, web);
    const idOf = (title: string) => ids.get(title) ?? "";
    yield* call("DELETE", `/api/session/${idOf("Deleted later")}`);
    for (const [title, id] of ids) {
      if (!title.startsWith("Taken back later")) continue;
      const messages = yield* call(
        "GET",
        `/api/session/${id}/message?limit=100`,
      );
      const two = messages
        .get("data")
        .list.find((message) => message.get("text").text.endsWith(" two"));
      // Of some sessions, version 2 has no message that anyone could take back.
      if (two === undefined) continue;
      yield* call("POST", `/api/session/${id}/revert/stage`, {
        messageID: two.get("id").text,
        files: false,
      });
      yield* call("POST", `/api/session/${id}/revert/commit`);
    }
    yield* done(idOf("Went on later"), "lambda three");
    yield* Effect.sleep("1 second");
  });

/** Runs the program once, as a person does, and answers with what it prints. */
const once = (program: string, home: string, ...args: ReadonlyArray<string>) =>
  Effect.try({
    try: () => {
      const { exitCode, stdout, stderr } = Bun.spawnSync([program, ...args], {
        cwd: path.join(home, "web"),
        env: {
          HOME: home,
          PATH: "/usr/bin:/bin",
          OPENCODE_DISABLE_DEFAULT_PLUGINS: "1",
          // Version 1 stops at the settings of version 2, and needs none for this.
          XDG_CONFIG_HOME: path.join(home, "none"),
        },
      });
      if (exitCode !== 0) throw new Error(stderr.toString());
      return stdout.toString();
    },
    catch: problem,
  });

/** What version 1 wrote on another computer, as the files that a person brings along: one session twice, and one more. */
const elsewhere = (program: string, home: string) =>
  Effect.scoped(
    Effect.flatMap(app(program, home, true), ({ call }) =>
      Effect.gen(function* () {
        const { made, done } = first(call, path.join(home, "web"));
        const save = (id: string, name: string) =>
          Effect.map(once(program, home, "export", id), (text) => {
            const file = path.join(home, name);
            fs.writeFileSync(file, text.slice(text.indexOf("{")));
            return file;
          });
        const id = yield* made("Brought twice");
        yield* done(id, "rho one");
        const early = yield* save(id, "early.json");
        yield* done(id, "rho two");
        const other = yield* made("Brought later");
        yield* done(other, "rho elsewhere");
        const late = [
          yield* save(id, "late.json"),
          yield* save(other, "other.json"),
        ];
        return { early, late };
      }),
    ),
  );

/** Whether version 2 has taken every session over. */
const isTaken = (file: string) =>
  Effect.try({
    try: () => {
      const db = new Database(file, { readonly: true });
      try {
        const [row] = db
          .query<{ value: string }, []>(
            "SELECT value FROM kv WHERE key = 'migration.v1-v2'",
          )
          .all();
        return new Any(row?.value.includes("completed") === true || undefined);
      } finally {
        db.close();
      }
    },
    catch: problem,
  });

type Rows = Effect.Success<ReturnType<typeof rowsIn>>;

/** The rows of `after` that `before` lacks or has with other values. None may be gone. */
const changed = (before: Rows, after: Rows) =>
  Effect.gen(function* () {
    const out = Object.entries(after.rows).map(([table, rows]) => {
      const old = new Map(
        before.rows[table]?.map((row) => [row["id"], row] as const),
      );
      const isNew = rows.filter(
        (row) => !Bun.deepEquals(row, old.get(row["id"])),
      );
      const isWhole = new Set(rows.map((row) => row["id"])).isSupersetOf(
        new Set(old.keys()),
      );
      return { table, isNew, isWhole };
    });
    const [lost] = out.filter(({ isWhole }) => !isWhole);
    if (lost !== undefined)
      return yield* problem(`version 2 deleted rows of ${lost.table}`);
    return {
      tables: after.tables,
      rows: Object.fromEntries(out.map(({ table, isNew }) => [table, isNew])),
    };
  });

const record = (paths: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const [one = "", two = ""] = paths.slice(-2);
    const home = yield* Effect.acquireRelease(
      Effect.sync(() => fs.mkdtempSync(path.join(tmpdir(), "past-record-"))),
      (folder) =>
        Effect.sync(() => {
          fs.rmSync(folder, { recursive: true, force: true });
        }),
    );
    const web = path.join(home, "web");
    const file = path.join(home, ".local/share/opencode/opencode.db");
    const during = <A>(
      program: string,
      isFirst: boolean,
      body: (
        running: App,
      ) => Effect.Effect<A, RecordError, HttpClient.HttpClient>,
    ) =>
      Effect.scoped(
        Effect.flatMap(
          app(program, home, isFirst, {
            config: {
              // Newer versions only do this when someone asks for it.
              compaction: { prune: true },
              command: {
                check: {
                  template: "Check $ARGUMENTS",
                  agent: "general",
                  subtask: true,
                },
              },
            },
          }),
          body,
        ),
      );
    const files = yield* elsewhere(one, path.join(home, "far"));
    yield* Console.error("wrote sessions elsewhere");
    const titles = new Map<string, string>();
    for (const program of paths.slice(0, -2)) {
      const { stdout } = Bun.spawnSync([program, "--version"]);
      const number = stdout.toString().trim();
      yield* Effect.scoped(
        Effect.flatMap(app(program, home, true), ({ call }) =>
          Effect.andThen(
            adapter(path.join(home, ".cache/opencode")),
            early(call, web, number, titles),
          ),
        ),
      );
      yield* Console.error(`${number} wrote its sessions`);
    }
    yield* during(one, true, ({ call }) =>
      Effect.gen(function* () {
        const it = first(call, web);
        for (const [title, id] of titles)
          yield* call("PATCH", `/session/${id}`, { title });
        const years = titles.get(YEARS);
        if (years !== undefined) yield* it.done(years, "omicron in version 1");
        yield* commands(it);
        yield* Console.error("commands");
        yield* cleared(it);
        yield* Console.error("cleared");
        yield* talk(it);
        yield* Console.error("talk");
        yield* once(one, home, "import", files.early);
      }),
    );
    yield* during(one, true, ({ call }) =>
      Effect.gen(function* () {
        yield* open(first(call, web), "at the end", "echo mu-end; sleep 60");
        // This is how it ends when someone closes it.
        yield* call("POST", "/global/dispose");
        yield* Effect.sleep("2 seconds");
      }),
    );
    yield* during(one, true, ({ call, kill }) =>
      Effect.andThen(
        open(first(call, web), "when killed", "echo mu-cut; sleep 60"),
        kill,
      ),
    );
    yield* Console.error("ended and killed");
    const all = yield* during(one, true, ({ call }) =>
      Effect.gen(function* () {
        const it = first(call, web);
        const id = yield* it.made("Command meanwhile");
        turns.push(bash("echo mu-on; sleep 25; echo mu-done"), "It is done");
        yield* it.say(id, "Start it");
        yield* it.runs(id);
        const before = yield* rowsIn(file);
        const after = yield* during(two, false, (second) =>
          Effect.gen(function* () {
            yield* until(isTaken(file));
            yield* Console.error("taken over");
            yield* Effect.sleep("20 seconds");
            yield* it.quiet(id);
            const ids = new Map(
              before.rows["session"]?.map((row) => [
                String(row["title"]),
                String(row["id"]),
              ]),
            );
            yield* later(second.call, web, ids);
            for (const one of files.late)
              yield* once(paths.at(-2) ?? "", home, "import", one);
            return yield* rowsIn(file);
          }),
        );
        return { before, after: yield* changed(before, after) };
      }),
    );
    yield* Console.log(
      (yield* written(all, home))
        // Long runs of one letter, as «x*48000».
        .replaceAll(
          /([a-z])\1{99,}/g,
          (run, letter: string) => `«${letter}*${String(run.length)}»`,
        ),
    );
  });

if (import.meta.main)
  await Effect.gen(function* () {
    const paths = yield* Effect.try({
      try: () => process.argv.slice(2),
      catch: problem,
    });
    if (paths.length < 2)
      return yield* problem(
        "usage: bun scripts/record-takeover.ts OLDER… VERSION-1 VERSION-2",
      );
    return yield* record(paths);
  }).pipe(
    Effect.scoped,
    Effect.provide(FetchHttpClient.layer),
    Effect.runPromise,
  );
