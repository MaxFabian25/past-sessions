/**
 * Asks T3 Code's database who wrote each message that the program gives to the person, and prints counts and kinds, never
 * content: `bun tests/real-speakers.ts [HOME]`. An app has every message to the agent in its log as one of the person, so
 * there the program goes by the words that T3 Code puts around them. These words change with T3 Code, and this script finds
 * a new kind. Run it after an update of T3 Code, and before a release.
 *
 * It takes the sessions that ran in T3 Code and have a log, at most the newest 1,000 of each app. The program reads each log
 * without T3 Code's database first, because that takes a tenth of the time. When something is wrong then, or only the log
 * has a message, or the app is Codex, whose log can point to the database, it reads the log once more with the database, one
 * at a time. For each message of the person in `past show`, the script looks for the same message in the thread. It also
 * looks for the other mistake: a message that the database has from the person, in a run whose session has the log, and that
 * the program doesn't give to the person.
 * The database is read where it is, by the IDs of the threads. Beside the tables that the program reads, it takes
 * `messages`, because only that one has what T3 Code wrote itself. With one of the person that only the log has, it
 * prints which program wrote the line.
 *
 * The exit status is 1 when a message of someone else counts as one of the person, or one of the person as nobody's.
 */
import { Database } from "bun:sqlite";
import * as fs from "node:fs";
import { homedir } from "node:os";
import * as path from "node:path";
import { Console, Effect } from "effect";
import { PROGRAM } from "./compare.ts";
import { Any, quotesInLog, quotesInThread } from "./oracle.ts";

const DATABASE = ".t3/userdata/statev2.sqlite";
const APPS = ["claude", "codex", "antigravity", "opencode"];
const TABLE = "orchestration_v2_projection_";
/** How many answers of the program are read at a time. */
const AT_ONCE = 3;

const parsed = (text: string): Any => {
  try {
    return new Any(JSON.parse(text));
  } catch {
    return new Any(undefined);
  }
};

/** What the program prints with `--json`, line by line, or nothing when it takes longer than 30 seconds. */
const ask = (
  home: string,
  args: ReadonlyArray<string>,
  env: Readonly<Record<string, string>> = {},
) =>
  Effect.promise(async () => {
    const child = Bun.spawn(
      [PROGRAM, args[0] ?? "", "--json", ...args.slice(1)],
      {
        env: { HOME: home, TZ: "UTC", PWD: "/", ...env },
        stderr: "ignore",
        timeout: 30_000,
      },
    );
    const text = await new Response(child.stdout).text();
    const code = await child.exited;
    return code > 1
      ? undefined
      : text
          .split("\n")
          .filter((line) => line !== "")
          .map(parsed);
  });

const isSaid = (one: Any) => /^(you|lead agent)$/.test(one.get("role").text);

/** A message to the agent, as T3 Code has it. */
interface Held {
  readonly text: string;
  readonly by: "you" | "another agent" | "T3 Code";
  /** Which of its own messages it is, in T3 Code's words. */
  readonly kind: string;
  readonly run: string;
  /** What the thread calls the session that it is from. */
  readonly part: string;
}

const heldOf = (row: Any): Held => {
  const item = parsed(row.get("payload_json").text);
  const by = item.get("createdBy").text;
  const source = item.get("creationSource").text;
  const idle = item.get("idleCompaction").text;
  const about = item.get("notification").get("source").get("kind").text;
  // The button to go on sends this in the person's name.
  const isButton =
    item.get("text").text.trim() === "Continue where you left off.";
  const isT3s = isButton || source === "server" || about !== "";
  const isYours = by === "user" || item.get("scheduledTaskId").text !== "";
  return {
    text: item.get("text").text,
    by:
      idle !== "" || isButton
        ? "T3 Code"
        : isYours
          ? "you"
          : isT3s
            ? "T3 Code"
            : "another agent",
    kind:
      idle === ""
        ? [by, source, about].filter((word) => word !== "").join(", ")
        : `/compact, ${idle}`,
    run: row.get("run_id").text,
    part: row.get("provider_thread_id").text,
  };
};

/**
 * What of a message is the same in the log and in the database. T3 Code writes attached things and the names of skills in
 * another way for the app, so only the words outside of them count. Quotes are put in their place in both.
 */
const wordsOf = (text: string): string =>
  quotesInThread(quotesInLog(text))
    .replace(/\n\n<t3_context[^>]*>\n[^]*?\n<\/t3_context>/g, " ")
    .replace(/!?\[[^[\]\n]*\]\(t3-context:[^)\s]*\)/g, " ")
    .replace(
      /\[assistant-quote-\d+\]|\[[A-Z][^[\]:;\n]*: [^[\];\n]*; ref=[^[\]\s]+\]/g,
      " ",
    )
    .replace(/(^|\s)[$/](?:[\w-]+:)?(?=[\w-])/g, "$1/")
    .replace(/[\s\u2060]+/g, " ")
    .trim();

/** How often each kind of message was there, and how many of them were wrong. */
interface Result {
  readonly counts: Map<string, number>;
  mistakes: number;
}
const add = ({ counts }: Result, kind: string, by = 1) => {
  counts.set(kind, (counts.get(kind) ?? 0) + by);
};

const ONLY = "only in the log: ";

/** Whether T3 Code's database can't change what the program says about a session. */
const isSettled = ({ counts, mistakes }: Result): boolean =>
  mistakes === 0 &&
  !counts.has("app: codex") &&
  ![...counts.keys()].some((kind) => kind.startsWith(ONLY));

/** The thread of each session. The runs also have the older sessions of a thread. */
const threadsIn = (db: Database): ReadonlyMap<string, string> =>
  new Map(
    [
      ["run_attempts", "$.nativeThreadId"],
      ["provider_threads", "$.nativeThreadRef.nativeId"],
    ].flatMap(([table = "", field = ""]) =>
      db
        .query(
          `SELECT thread_id, json_extract(payload_json, ?) session FROM ${TABLE}${table}`,
        )
        .all(field)
        .map((row) => new Any(row))
        .map((row) => [row.get("session").text, row.get("thread_id").text]),
    ),
  );

/** Everything about messages that the database has of one thread, each part read when it is asked for. */
function threadIn(db: Database, id: string) {
  const all = (sql: string): Array<Any> =>
    db
      .query(sql)
      .all(id)
      .map((row) => new Any(row));
  const once = <A>(read: () => A) => {
    let kept: { readonly value: A } | undefined;
    return () => (kept ??= { value: read() }).value;
  };
  return {
    entries: once(() =>
      all(
        `SELECT run_id, provider_thread_id, payload_json FROM ${TABLE}turn_items WHERE thread_id = ? AND type = 'user_message' ORDER BY ordinal`,
      ).map(heldOf),
    ),
    /** Only this table has what T3 Code wrote itself. The index keeps it from going through the agent's messages. */
    sent: once(() =>
      all(
        `SELECT run_id, payload_json FROM ${TABLE}messages INDEXED BY ${TABLE}messages_latest_user_idx WHERE thread_id = ? AND role = 'user'`,
      ).map(heldOf),
    ),
    answers: once(() =>
      all(
        `SELECT payload_json FROM ${TABLE}turn_items WHERE thread_id = ? AND type = 'user_input_request'`,
      ).flatMap((row) =>
        parsed(row.get("payload_json").text)
          .get("questionAnswer")
          .get("answers")
          .fields.map(([, answer]) =>
            wordsOf(
              answer.text || answer.list.map((one) => one.text).join(" "),
            ),
          ),
      ),
    ),
    /** Each session that a run was in. */
    runs: once(() =>
      all(
        `SELECT run_id, provider_thread_id, payload_json FROM ${TABLE}run_attempts WHERE thread_id = ?`,
      ).map((row) => ({
        run: row.get("run_id").text,
        part: row.get("provider_thread_id").text,
        session: parsed(row.get("payload_json").text).get("nativeThreadId")
          .text,
      })),
    ),
  };
}
type Thread = ReturnType<typeof threadIn>;

/** The lines of a log that is text, to say more about one that only the log has. */
function linesOf(log: string): ReadonlyArray<string> {
  try {
    return log.endsWith(".jsonl")
      ? fs.readFileSync(log, "utf8").split("\n")
      : [];
  } catch {
    return [];
  }
}

/** Compares what the program says about one session with the thread. */
function compare(
  answer: ReadonlyArray<Any>,
  session: string,
  thread: Thread,
  threadOf: (session: string) => Thread | undefined,
): Result {
  const result: Result = { counts: new Map(), mistakes: 0 };
  const count = (kind: string) => {
    add(result, kind);
  };
  const log = answer[0]?.get("log").text ?? "";
  let lines: ReadonlyArray<string> | undefined;
  const yours = answer.filter((one) => one.get("role").text === "you");
  if (answer[0] !== undefined) count(`app: ${answer[0].get("app").text}`);
  const found = new Set<string>();
  for (const one of yours) {
    count("in all");
    const words = wordsOf(one.get("text").text);
    found.add(words);
    const same = (all: ReadonlyArray<Held>) => {
      const some = all.filter((held) => wordsOf(held.text) === words);
      return some.find(({ by }) => by === "you") ?? some[0];
    };
    const held = same(thread.entries()) ?? same(thread.sent());
    if (held !== undefined) {
      count(
        held.by === "you"
          ? "from you in the database, too"
          : `from ${held.by}: ${held.kind}`,
      );
      if (held.by !== "you") result.mistakes += 1;
      continue;
    }
    const isAnswerIn = (one: Thread) =>
      one.answers().some((a) => a !== "" && words.endsWith(a));
    if (isAnswerIn(thread)) {
      count("your answer to a question");
      continue;
    }
    lines ??= linesOf(log);
    const line = parsed(lines[(one.get("line").number ?? 0) - 1] ?? "");
    // One line can have the answers to several questions.
    if (line.get("toolUseResult").get("questions").list.length > 0) {
      count("your answer to a question");
      continue;
    }
    const origin = line.get("forkedFrom").get("sessionId").text;
    const other = origin === "" ? undefined : threadOf(origin);
    if (other !== undefined && other !== thread) {
      if (isAnswerIn(other)) {
        count("your answer to a question, copied");
        continue;
      }
      const there = same(other.entries()) ?? same(other.sent());
      if (there !== undefined) {
        count(
          there.by === "you"
            ? "from you in the thread that this one was copied from"
            : `from ${there.by}, copied: ${there.kind}`,
        );
        if (there.by !== "you") result.mistakes += 1;
        continue;
      }
    }
    count(
      `${ONLY}${origin === "" ? "" : "a copy, "}${line.get("entrypoint").text || one.get("app").text}, ${words.startsWith("/") ? (/^\/[a-z-]+$/.test(words) ? words : "a command with words") : "a text"}`,
    );
  }
  // Another app can go on with a run, and then the entry says which of the two sessions it is from.
  const isHere = ({ run, part }: Held) => {
    const all = thread.runs().filter((one) => one.run === run);
    const some = all.filter((one) => one.part === part);
    return (some.length === 0 ? all : some).some(
      (one) => one.session === session,
    );
  };
  for (const held of thread.entries()) {
    if (held.by !== "you" || !isHere(held)) continue;
    const words = wordsOf(held.text);
    if (words === "") continue;
    count("yours in the database, in all");
    if (!found.has(words)) {
      result.mistakes += 1;
      const isElsewhere = answer.some(
        (one) => wordsOf(one.get("text").text) === words,
      );
      count(
        `yours in the database, and ${isElsewhere ? "someone else's" : "missing"} in the answer${words.startsWith("/") ? ", a command" : ""}`,
      );
    }
  }
  return result;
}

const program = Effect.gen(function* () {
  const [home = homedir()] = process.argv.slice(2);
  // Without its database, the program lists those that have a log.
  const nothing = { T3CODE_HOME: path.join(home, ".t3/no such folder") };
  const listed = yield* Effect.forEach(
    APPS,
    (app) => ask(home, ["sessions", "--limit", "1000", "--app", app], nothing),
    { concurrency: AT_ONCE },
  );
  const db = new Database(path.join(home, DATABASE), { readonly: true });
  db.run("PRAGMA query_only = 1");
  const threads = threadsIn(db);
  const logs = listed
    .flatMap((rows) => rows ?? [])
    .map((row) => row.get("session").text);
  const sessions = logs.filter((session) => threads.has(session));
  const read = new Map<string, Thread>();
  const threadOf = (session: string) => {
    const id = threads.get(session);
    if (id === undefined) return undefined;
    const kept = read.get(id) ?? threadIn(db, id);
    read.set(id, kept);
    return kept;
  };
  const all: Result = { counts: new Map(), mistakes: 0 };
  const keep = (result: Result) => {
    for (const [kind, n] of result.counts) add(all, kind, n);
    all.mistakes += result.mistakes;
  };
  const look = (
    session: string,
    env: Readonly<Record<string, string>>,
  ): Effect.Effect<Result | undefined> =>
    ask(home, ["show", session], env).pipe(
      Effect.map((answer) => {
        const thread = threadOf(session);
        return thread === undefined || answer === undefined
          ? undefined
          : compare(answer.filter(isSaid), session, thread, threadOf);
      }),
    );
  const again: Array<string> = [];
  yield* Effect.forEach(
    sessions,
    (session) =>
      look(session, nothing).pipe(
        Effect.map((quick) => {
          if (quick !== undefined && isSettled(quick)) keep(quick);
          else again.push(session);
        }),
      ),
    { concurrency: AT_ONCE },
  );
  let slow = 0;
  for (const session of again) {
    // The first answer brings the pages into memory, so a second one can be quicker.
    const result = (yield* look(session, {})) ?? (yield* look(session, {}));
    if (result === undefined) slow += 1;
    else keep(result);
  }
  db.close();
  yield* Console.log(
    `${String(logs.length)} sessions with a log; ${String(sessions.length)} of them ran in T3 Code, in ${String(new Set(sessions.map((s) => threads.get(s))).size)} threads; ${String(again.length)} were read with T3 Code's database, too; ${String(slow)} answers took too long`,
  );
  for (const [kind, n] of [...all.counts].toSorted((a, b) => b[1] - a[1]))
    yield* Console.log(`${String(n).padStart(7)}  ${kind}`);
  yield* Console.log(
    sessions.length === 0
      ? "Nothing was compared."
      : `${String(all.mistakes)} mistakes.`,
  );
  if (all.mistakes > 0 || slow > 0 || sessions.length === 0)
    process.exitCode = 1;
});

await Effect.runPromise(program);
