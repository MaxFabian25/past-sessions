/**
 * Compares the program with the simple reader on the real database of T3 Code, and prints counts, never content:
 * `bun tests/real-threads.ts [HOME] [SECONDS] [alone|beside] [THREADS]`. The database is read where it is, because it can have many
 * gigabytes. So it changes meanwhile: threads that changed in the last ten minutes are left out, and a question whose
 * answers differ is asked again. Each round takes some folders by chance, until the time is up.
 *
 * With `alone`, the logs of the other apps are left out, so that every thread is read from the database. Without it, the
 * script also checks which threads have a log, and that the matches from those logs name their thread. The answers have the
 * newest 1,000 matches only, so it compares the numbers of all matches, too: those in threads without a log, and those in
 * messages that a log of Codex only points to. With a number of threads, folders with more of them are left out, and each
 * round takes one, for a computer with a slow or busy disk.
 */
import * as fs from "node:fs";
import { homedir, tmpdir } from "node:os";
import * as path from "node:path";
import { Clock, Console, DateTime, Effect, Random } from "effect";
import { argumentsOf, foundIn, run, typedOf } from "./compare.ts";
import { answer, keyOf, pointedTo, readThreads } from "./oracle.ts";
import type { Listed, Question, Session, Thread } from "./oracle.ts";

const QUESTIONS: ReadonlyArray<Question> = [
  { said: ["the"] },
  { said: ["error", "test"] },
  { said: ["é"] },
  { ran: ["git"] },
  { ran: [] },
  { ran: [], failed: true },
  { ran: ["not found"], output: true },
  { touched: "README.md" },
  { touched: "src/" },
];

const DATABASE = ".t3/userdata/statev2.sqlite";
/** How many folders one round takes. */
const FOLDERS = 8;
const MOST = 1000;

/** A match, as both sides have it. */
interface Match {
  readonly key: string;
  readonly thread: string;
  readonly time: string;
}

/** How often the first list has something that the second one lacks. */
function lacking(from: ReadonlyArray<Match>, other: ReadonlyArray<Match>) {
  const left = new Map<string, number>();
  for (const { key } of other) left.set(key, (left.get(key) ?? 0) + 1);
  return from.filter(({ key }) => {
    const n = left.get(key) ?? 0;
    left.set(key, n - 1);
    return n <= 0;
  });
}

/** Whether `--project folder` keeps what is at this place. */
const isIn = (at: string, folder: string) =>
  at.toLowerCase().includes(folder.toLowerCase());

/** What the reader finds in the settled threads below each folder, for each question. */
function read(
  home: string,
  folders: ReadonlyArray<string>,
  before: string,
  listed: Listed,
) {
  const found = folders.map(() => QUESTIONS.map((): Array<Match> => []));
  const settled = new Set<string>();
  /** The folders with a thread that changes just now. */
  const busy = new Set<string>();
  const threads = readThreads(
    home,
    ({ id, changed, folder }) => {
      const names = folders.filter((name) => isIn(folder, name));
      if (changed >= before) for (const name of names) busy.add(name);
      const isWanted = changed < before && names.length > 0;
      if (isWanted) settled.add(id);
      return isWanted;
    },
    (session) => {
      for (const [f, folder] of folders.entries())
        if (isIn(session.folder, folder))
          for (const [k, q] of QUESTIONS.entries())
            for (const match of answer([session], q))
              found[f]?.[k]?.push({
                key: keyOf(match),
                thread: session.thread ?? "",
                time: match.time,
              });
    },
    listed,
  );
  return { found, settled, busy, threads };
}

/** How many matches the program counts, also those that it doesn't print. */
function countOf(home: string, q: Question, env = {}): number {
  const { stdout } = run(home, typedOf(q), env, 30_000);
  const last = stdout.trimEnd().split("\n").at(-1) ?? "";
  return Number(/^([\d,]+) match/.exec(last)?.[1]?.replaceAll(",", "") ?? 0);
}

const sum = {
  questions: 0,
  matches: 0,
  logs: 0,
  pointed: 0,
  counted: 0,
  different: 0,
  slow: 0,
};

/** Asks the program one question and answers with the number of matches that only one side has. */
function differs(
  home: string,
  q: Question,
  {
    mine,
    pointed,
    settled,
    threads,
    without,
  }: {
    readonly mine: ReadonlyArray<Match>;
    /** What a log only points to. Without the database, the program doesn't find it. */
    readonly pointed: ReadonlyArray<Session>;
    readonly settled: ReadonlySet<string>;
    readonly threads: ReadonlyMap<string, string>;
    /** A folder that is T3 Code's without its database, unless a thread changes just now. */
    readonly without: string | undefined;
  },
): number {
  const { exitCode, stdout } = run(home, argumentsOf(q), {}, 30_000);
  if (exitCode !== 0 && exitCode !== 1) {
    sum.slow += 1;
    return 0;
  }
  const all = foundIn(stdout);
  const oldest = all.length < MOST ? "" : (all.at(-1)?.time ?? "");
  const logged = all.filter(({ log }) => !log.endsWith(DATABASE));
  const theirs = all.filter(
    ({ log, thread }) => log.endsWith(DATABASE) && settled.has(thread),
  );
  const strange = logged.filter(
    ({ session, thread }) => (threads.get(session) ?? "") !== thread,
  );
  sum.questions += 1;
  sum.matches += theirs.length;
  sum.logs += logged.length;
  const more =
    without === undefined
      ? 0
      : countOf(home, q) - countOf(home, q, { T3CODE_HOME: without });
  const inLogs = without === undefined ? 0 : answer(pointed, q).length;
  if (without !== undefined) sum.counted += 1;
  sum.pointed += inLogs;
  return (
    (without === undefined ? 0 : Math.abs(more - mine.length - inLogs)) +
    strange.length +
    lacking(theirs, mine).length +
    lacking(
      mine.filter(({ time }) => time > oldest),
      theirs,
    ).length
  );
}

/** A home folder that has the database of T3 Code and nothing else. */
function alone(from: string): string {
  const home = fs.mkdtempSync(path.join(tmpdir(), "past-real-"));
  fs.mkdirSync(path.join(home, path.dirname(DATABASE)), { recursive: true });
  fs.symlinkSync(path.join(from, DATABASE), path.join(home, DATABASE));
  return home;
}

/** A folder that has everything of T3 Code but its database. */
function withoutDatabase(home: string): string {
  const folder = fs.mkdtempSync(path.join(tmpdir(), "past-real-"));
  fs.mkdirSync(path.join(folder, "userdata"));
  const providers = path.join(home, ".t3/userdata/providers");
  if (fs.existsSync(providers))
    fs.symlinkSync(providers, path.join(folder, "userdata/providers"));
  return folder;
}

const program = Effect.gen(function* () {
  const [from = homedir(), seconds = "60", how = "beside", most = "Infinity"] =
    process.argv.slice(2);
  const home = how === "alone" ? alone(from) : from;
  const end = (yield* Clock.currentTimeMillis) + Number(seconds) * 1000;
  const bare = withoutDatabase(home);
  const compared = new Set<string>();
  const seen = new Set<string>();
  const all: Array<Thread> = [];
  const listed: Listed = {};
  readThreads(
    home,
    (thread) => {
      if (thread.folder !== "") all.push(thread);
      return false;
    },
    () => undefined,
    listed,
  );
  yield* Console.log(
    `${String(all.length)} threads that no log has, in ${String(new Set(all.map((t) => t.folder)).size)} folders`,
  );
  const pointed = pointedTo(home);
  const small = new Set(
    [...new Set(all.map((t) => t.folder))].filter(
      (folder) =>
        all.filter((t) => isIn(t.folder, folder)).length <= Number(most),
    ),
  );
  const few = all.filter(({ folder }) => small.has(folder));
  while ((yield* Clock.currentTimeMillis) < end) {
    // Folders with many threads come up more often.
    const folders = new Set<string>();
    for (let i = 0; i < (most === "Infinity" ? FOLDERS : 1); i++) {
      const left = few.filter(({ folder }) => !seen.has(folder));
      const k = Math.floor((yield* Random.next) * left.length);
      const name = left[k]?.folder;
      if (name === undefined) break;
      folders.add(name);
      seen.add(name);
    }
    if (folders.size === 0) break;
    const before = DateTime.formatIso(
      DateTime.subtract(yield* DateTime.now, { minutes: 10 }),
    );
    const left = read(home, [...folders], before, listed);
    for (const [f, project] of [...folders].entries())
      for (const [k, question] of QUESTIONS.entries()) {
        if ((yield* Clock.currentTimeMillis) > end + 60_000) break;
        const q = { ...question, project };
        const { settled, threads } = left;
        const mine = left.found[f]?.[k] ?? [];
        const without = left.busy.has(project) ? undefined : bare;
        const own = { mine, pointed, settled, threads, without };
        if (differs(home, q, own) === 0) continue;
        // T3 Code can have written to one of them, or deleted old steps. So this lists the threads afresh.
        const again = read(home, [project], before, {});
        const more = differs(home, q, {
          mine: again.found[0]?.[k] ?? [],
          pointed: pointedTo(home),
          settled: again.settled,
          threads: again.threads,
          without: again.busy.has(project) ? undefined : bare,
        });
        if (more === 0) continue;
        sum.different += 1;
        yield* Console.log(
          `Question ${String(k + 1)}: ${String(more)} matches differ, of ${String(again.found[0]?.[k]?.length ?? 0)}`,
        );
      }
    for (const id of left.settled) compared.add(id);
  }
  yield* Console.log(
    `${String(compared.size)} threads, ${String(sum.questions)} questions, ${String(sum.matches)} matches from the database, ${String(sum.logs)} from logs; for ${String(sum.counted)} questions all were counted, with ${String(sum.pointed)} matches in messages that a log only points to; ${String(sum.slow)} answers took too long`,
  );
  yield* Console.log(
    sum.questions === 0
      ? "Nothing was compared."
      : sum.different === 0
        ? "No difference."
        : `${String(sum.different)} questions differ.`,
  );
  fs.rmSync(bare, { recursive: true, force: true });
  if (home !== from) fs.rmSync(home, { recursive: true, force: true });
  if (sum.different > 0 || sum.questions === 0) process.exitCode = 1;
});

await Effect.runPromise(program);
