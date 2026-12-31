/**
 * Asks T3 Code's database who wrote each message that the program gives to the person, and prints counts and kinds, never
 * content: `bun tests/real-speakers.ts [HOME]`. An app has every message to the agent in its log as one of the person, so
 * there the program goes by the words that T3 Code puts around them. These words change with T3 Code, and this script finds
 * a new kind. Run it after an update of T3 Code, and before a release.
 *
 * It takes the sessions that ran in T3 Code and have a log, at most the newest 1,000 of each app. Some of them have no
 * thread: T3 Code makes copies of a long session, and doesn't go on in each. The logs of Claude Code and Codex say that T3
 * Code ran them, and those of the other two apps don't, so their sessions without a thread are only counted.
 *
 * The program reads each log without T3 Code's database first, because that takes a tenth of the time. When something is
 * wrong then, or only the log has a message, or the app is Codex, whose log can point to the database, it reads the log once
 * more with the database, one at a time. For each message of the person in `past show`, the script looks for the same message
 * in the thread. One entry there explains one line, in whichever session of the thread that is, and the nearest in time goes
 * first. A line that a session has from the one it was copied from can have the same entry once more. The script also looks
 * for the other mistake: a message that the database has from the person, in a run whose session has the log, and that the
 * program doesn't give to the person.
 *
 * The database is read where it is, by the IDs of the threads. Beside the tables that the program reads, it takes
 * `messages`, because only that one has what T3 Code wrote itself. What it sends to a copy to shorten it is in no table, so
 * there the title of the copy counts. With one of the person that only the log has, the script prints which program wrote
 * the line, and whether the thread has the same words for another line.
 *
 * Last, it searches for each message of the person in a copy of a session whose own log is gone. T3 Code's database and other
 * copies can have the same one, and `past said` has to find it exactly once.
 *
 * The exit status is 1 when a message of someone else counts as one of the person, or one of the person as nobody's, when a
 * search finds a message twice or not at all, or when a question got no answer.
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

/** What the program prints with `--json`, line by line, or nothing when it takes longer than five minutes. */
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
        timeout: 300_000,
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
  /** The same in both tables. */
  readonly id: string;
  readonly at: number;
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
    id: item.get("messageId").text || item.get("id").text,
    at: Date.parse(item.get("startedAt").text || item.get("createdAt").text),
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
  /** The entries that explain one of its lines. */
  readonly used: Array<string>;
  /** Its messages of the person that were copied from a session without a log. */
  readonly last: Array<Copied>;
}
/** A message in a copy, and when T3 Code's database has it. */
interface Copied {
  readonly text: string;
  readonly at: number;
  readonly noted: number | undefined;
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
          `SELECT thread_id, json_extract(payload_json, ?) session FROM ${TABLE}${table} WHERE session IS NOT NULL`,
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
  const entries = once(() =>
    all(
      `SELECT run_id, provider_thread_id, payload_json FROM ${TABLE}turn_items WHERE thread_id = ? AND type = 'user_message' ORDER BY ordinal`,
    ).map(heldOf),
  );
  return {
    entries,
    /** Each message once, by its words. */
    byWords: once(() => {
      // Only this table has what T3 Code wrote itself. The index keeps it from going through the agent's messages.
      const sent = all(
        `SELECT run_id, payload_json FROM ${TABLE}messages INDEXED BY ${TABLE}messages_latest_user_idx WHERE thread_id = ? AND role = 'user'`,
      ).map(heldOf);
      const byId = new Map(
        [...sent, ...entries()].map((held) => [held.id, held]),
      );
      return Map.groupBy(byId.values(), ({ text }) => wordsOf(text));
    }),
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

/** The lines of a log that is text. */
function linesOf(log: string): ReadonlyArray<string> {
  try {
    return log.endsWith(".jsonl")
      ? fs.readFileSync(log, "utf8").split("\n")
      : [];
  } catch {
    return [];
  }
}

/** Whether the log of a session without a thread says that T3 Code ran it. Antigravity and OpenCode don't note that. */
const ranInT3 = (lines: ReadonlyArray<string>): boolean =>
  parsed(lines[0] ?? "")
    .get("payload")
    .get("originator").text === "T3 Code" ||
  lines.some((line) => line.includes('"entrypoint":"t3-code"'));

/** The title that a session of Claude Code has at a line, which is the last one above that. */
const titleAt = (lines: ReadonlyArray<string>, line: number): string =>
  lines
    .slice(0, line)
    .filter((one) => one.includes('"custom-title"'))
    .map(parsed)
    .findLast((one) => one.get("type").text === "custom-title")
    ?.get("customTitle").text ?? "";

/** The title that T3 Code gives a copy of a long session, to shorten it. */
const COPY = "T3 Code (background compaction)";

/** A message that the program gives to the person. */
interface Yours {
  readonly text: string;
  readonly words: string;
  readonly at: number;
  readonly line: number;
  /** The session that the line was copied from. */
  readonly origin: string;
  readonly json: Any;
}

/** The entry for each message: one entry for one line, and the nearest in time first. */
function pair(
  all: ReadonlyArray<Yours>,
  entriesFor: (one: Yours) => ReadonlyArray<Held>,
  isHere: (held: Held) => boolean,
): ReadonlyMap<Yours, Held> {
  const near = all
    .flatMap((one) =>
      entriesFor(one).map((held) => ({
        one,
        held,
        isAway: isHere(held) ? 0 : 1,
        far: Math.abs(held.at - one.at) || 0,
      })),
    )
    .toSorted((a, b) => a.isAway - b.isAway || a.far - b.far);
  const out = new Map<Yours, Held>();
  const taken = new Set<string>();
  for (const { one, held } of near)
    if (!out.has(one) && !taken.has(held.id)) {
      out.set(one, held);
      taken.add(held.id);
    }
  return out;
}

/** Compares what the program says about one session with its thread. `used` has the entries that explain lines elsewhere. */
function compare(
  answer: ReadonlyArray<Any>,
  session: string,
  thread: Thread | undefined,
  threadOf: (session: string) => Thread | undefined,
  logOf: (session: string) => string,
  used: ReadonlySet<string>,
): Result {
  const result: Result = { counts: new Map(), mistakes: 0, used: [], last: [] };
  const count = (kind: string) => {
    add(result, kind);
  };
  const first = answer[0];
  const lines = linesOf(first?.get("log").text ?? "");
  if (first !== undefined) count(`app: ${first.get("app").text}`);
  // Another app can go on with a run, and then the entry says which of the two sessions it is from.
  const isHere = ({ run, part }: Held) => {
    const all = (thread?.runs() ?? []).filter((one) => one.run === run);
    const some = all.filter((one) => one.part === part);
    return (some.length === 0 ? all : some).some(
      (one) => one.session === session,
    );
  };
  const yours = answer
    .filter((one) => one.get("role").text === "you")
    .map((one): Yours => {
      const line = one.get("line").number ?? 0;
      const json = parsed(lines[line - 1] ?? "");
      return {
        text: one.get("text").text,
        words: wordsOf(one.get("text").text),
        at: Date.parse(one.get("time").text),
        line,
        origin: json.get("forkedFrom").get("sessionId").text,
        json,
      };
    });
  const originals = new Map<string, ReadonlyArray<string>>();
  // A copy of such a copy has the line without the title, which only the log has that it comes from.
  const isForCopy = (one: Yours) => {
    if (
      one.words !== "/compact" ||
      one.json.get("entrypoint").text !== "t3-code"
    )
      return false;
    if (one.origin === "") return titleAt(lines, one.line) === COPY;
    const above = originals.get(one.origin) ?? linesOf(logOf(one.origin));
    originals.set(one.origin, above);
    const uuid = one.json.get("forkedFrom").get("messageUuid").text;
    const at = above.findIndex((line) => line.includes(`"uuid":"${uuid}"`));
    return at >= 0 && titleAt(above, at) === COPY;
  };
  const isAnswerIn = (one: Yours, there: Thread | undefined) =>
    there?.answers().some((a) => a !== "" && one.words.endsWith(a)) === true;
  const known = (there: Thread | undefined, { words }: Yours) =>
    there?.byWords().get(words) ?? [];
  const own = pair(
    yours.filter((one) => one.origin === "" && !isForCopy(one)),
    (one) => known(thread, one).filter(({ id }) => !used.has(id)),
    isHere,
  );
  const copied = pair(
    yours.filter((one) => one.origin !== ""),
    (one) => {
      const other = threadOf(one.origin);
      return [
        ...known(thread, one),
        ...(other === thread ? [] : known(other, one)),
      ];
    },
    isHere,
  );
  result.used.push(...[...own.values()].map(({ id }) => id));
  for (const one of yours) {
    count("in all");
    if (isForCopy(one)) {
      count("from T3 Code: /compact, for a copy");
      result.mistakes += 1;
      continue;
    }
    const held = own.get(one) ?? copied.get(one);
    if (one.origin !== "" && logOf(one.origin) === "")
      result.last.push({ text: one.text, at: one.at, noted: held?.at });
    if (held !== undefined) {
      const where = one.origin === "" ? "" : ", copied";
      count(
        held.by === "you"
          ? `from you in the database, too${where}`
          : `from ${held.by}${where}: ${held.kind}`,
      );
      if (held.by !== "you") result.mistakes += 1;
      continue;
    }
    // One line can have the answers to several questions.
    if (
      isAnswerIn(one, thread) ||
      one.json.get("toolUseResult").get("questions").list.length > 0 ||
      isAnswerIn(one, threadOf(one.origin))
    ) {
      count("your answer to a question");
      continue;
    }
    const about = [
      one.origin === "" ? "" : "a copy",
      one.json.get("entrypoint").text || (first?.get("app").text ?? ""),
      thread === undefined ? "without a thread" : "",
      known(thread, one).length > 0 ? "more often than in the thread" : "",
      one.words.startsWith("/")
        ? /^\/[a-z-]+$/.test(one.words)
          ? one.words
          : "a command with words"
        : "a text",
    ];
    count(`${ONLY}${about.filter((word) => word !== "").join(", ")}`);
  }
  // One line is one message here, too.
  const left = new Map<string, number>();
  for (const { words } of yours) left.set(words, (left.get(words) ?? 0) + 1);
  for (const held of thread?.entries() ?? []) {
    if (held.by !== "you" || !isHere(held)) continue;
    const words = wordsOf(held.text);
    if (words === "") continue;
    count("yours in the database, in all");
    const some = left.get(words);
    if (some !== undefined && some > 0) {
      left.set(words, some - 1);
      continue;
    }
    result.mistakes += 1;
    const isElsewhere = answer.some(
      (one) =>
        one.get("role").text !== "you" &&
        wordsOf(one.get("text").text) === words,
    );
    count(
      `yours in the database, and ${isElsewhere ? "someone else's" : some === undefined ? "missing" : "less often"} in the answer${words.startsWith("/") ? ", a command" : ""}`,
    );
  }
  return result;
}

/** What to search for to find a message: its longest line, up to 100 characters. */
const phraseOf = ({ text }: Copied): string => {
  const best = text
    .trim()
    .split("\n")
    .reduce(
      (longest, line) =>
        line.trim().length > longest.length ? line.trim() : longest,
      "",
    );
  return Array.from(best).slice(0, 100).join("");
};

/** The most results that a search prints. */
const LIMIT = 1000;

/**
 * How many results of a search are each of these messages, which have the same phrase: a line of any log at that time, and
 * its entry in the database. When there are more results than a search prints, it searches for each message alone; if a single
 * short phrase still hits the limit and misses the message, it returns `"capped"` instead of `0`.
 */
const timesFound = (
  home: string,
  phrase: string,
  all: ReadonlyArray<Copied>,
): Effect.Effect<ReadonlyArray<number | "capped" | undefined>> => {
  const start = Math.min(
    ...all.map(({ at, noted }) => Math.min(at, noted ?? at)),
  );
  const since = new Date(start - 86_400_000).toISOString().slice(0, 10);
  const limit = String(LIMIT);
  const args = ["said", "--since", since, "--limit", limit, "--", phrase];
  return ask(home, args).pipe(
    Effect.flatMap((found) => {
      if (found !== undefined && found.length >= LIMIT && all.length > 1)
        return Effect.forEach(
          all,
          (one) =>
            timesFound(home, phrase, [one]).pipe(
              Effect.map(([times]) => times),
            ),
          { concurrency: 1 },
        );
      return Effect.succeed(
        all.map(({ text, at, noted }) => {
          if (found === undefined) return undefined;
          const hits = found.filter((one) => {
            const time = Date.parse(one.get("time").text);
            const isEntry = one.get("log").text.endsWith(DATABASE);
            return (
              time === (isEntry ? noted : at) &&
              wordsOf(one.get("text").text) === wordsOf(text)
            );
          }).length;
          return hits === 0 && found.length >= LIMIT ? "capped" : hits;
        }),
      );
    }),
  );
};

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
  const logs = listed.flatMap((rows) => rows ?? []);
  const places = new Map(
    logs.map((row) => [row.get("session").text, row.get("log").text]),
  );
  const sessions: Array<string> = [];
  const lonely: Array<string> = [];
  for (const row of logs) {
    const session = row.get("session").text;
    if (threads.has(session)) sessions.push(session);
    else if (ranInT3(linesOf(row.get("log").text))) lonely.push(session);
  }
  const unsure = logs.filter(
    (row) =>
      !threads.has(row.get("session").text) &&
      /^(antigravity|opencode)$/.test(row.get("app").text),
  ).length;
  const read = new Map<string, Thread>();
  const threadOf = (session: string) => {
    const id = threads.get(session);
    if (id === undefined) return undefined;
    const kept = read.get(id) ?? threadIn(db, id);
    read.set(id, kept);
    return kept;
  };
  const all: Result = { counts: new Map(), mistakes: 0, used: [], last: [] };
  const used = new Set<string>();
  const keep = (result: Result) => {
    for (const [kind, n] of result.counts) add(all, kind, n);
    all.mistakes += result.mistakes;
    all.last.push(...result.last);
    for (const id of result.used) used.add(id);
  };
  const look = (
    session: string,
    env: Readonly<Record<string, string>>,
  ): Effect.Effect<Result | undefined> =>
    ask(home, ["show", session], env).pipe(
      Effect.map((answer) =>
        answer === undefined
          ? undefined
          : compare(
              answer.filter(isSaid),
              session,
              threadOf(session),
              threadOf,
              (one) => places.get(one) ?? "",
              used,
            ),
      ),
    );
  const again: Array<string> = [];
  yield* Effect.forEach(
    [...sessions, ...lonely],
    (session) =>
      look(session, nothing).pipe(
        Effect.map((quick) => {
          if (quick !== undefined && isSettled(quick)) keep(quick);
          else again.push(session);
        }),
      ),
    { concurrency: AT_ONCE },
  );
  // A list that didn't come leaves out all sessions of an app.
  let slow = listed.filter((rows) => rows === undefined).length;
  for (const session of again) {
    // The first answer brings the pages into memory, so a second one can be quicker.
    const result = (yield* look(session, {})) ?? (yield* look(session, {}));
    if (result === undefined) slow += 1;
    else keep(result);
  }
  db.close();
  // Several copies can have the same message.
  const asked = new Map(
    all.last.map((one) => [`${String(one.at)} ${one.text}`, one]),
  );
  yield* Effect.forEach(
    Map.groupBy(asked.values(), phraseOf),
    ([phrase, some]) =>
      timesFound(home, phrase, some).pipe(
        Effect.map((found) => {
          for (const times of found) {
            if (times === undefined) {
              slow += 1;
              continue;
            }
            if (times === "capped") {
              add(
                all,
                "yours in a copy whose source is gone, past the 1,000-result limit",
              );
              continue;
            }
            const many = ["never", "once"][times] ?? "twice";
            add(all, `yours in a copy whose source is gone, found ${many}`);
            if (times !== 1) all.mistakes += 1;
          }
        }),
      ),
    { concurrency: AT_ONCE },
  );
  yield* Console.log(
    `${String(logs.length)} sessions with a log; ${String(sessions.length)} of them ran in T3 Code, in ${String(new Set(sessions.map((s) => threads.get(s))).size)} threads, and ${String(lonely.length)} without a thread; ${String(unsure)} of Antigravity and OpenCode have no thread, and don't say what ran them; ${String(again.length)} were read with T3 Code's database, too; ${String(slow)} gave no answer`,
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
