/**
 * Compares the program with the simple reader on the logs of a real home folder, and prints counts, never content:
 * `bun tests/real-logs.ts [HOME] [MINUTES] [APP]`. Logs that changed in the last ten minutes, or in as many as you
 * say, are left out, so that both read the same. Databases are always there, and are read as they were at one moment.
 * With `claude`, `codex`, `antigravity` or `opencode` as the third word, only that app's logs are read.
 */
import * as fs from "node:fs";
import { homedir, tmpdir } from "node:os";
import * as path from "node:path";
import { Console, Effect } from "effect";
import { argumentsOf, keysOf, run, typedOf } from "./compare.ts";
import {
  answer,
  antigravityFolders,
  keyOf,
  OPENCODE,
  readEach,
} from "./oracle.ts";
import type { Question } from "./oracle.ts";

const QUESTIONS: ReadonlyArray<Question> = [
  { said: ["the"] },
  { said: ["error", "test"] },
  { said: ["/"] },
  { said: ["é"] },
  { ran: ["git"] },
  { ran: [] },
  { ran: [], failed: true },
  { ran: ["error"], output: true },
  { ran: ["not found"], output: true, failed: true },
  { ran: ["bun", "test"] },
  { touched: "README.md" },
  { touched: "src/" },
  { touched: "package.json" },
  { ran: ["git"], project: "t3" },
];

/** The same logs under another home folder, as links, without those that are still being written. */
function settled(home: string, to: string, minutes: number, app = "") {
  const has = (name: string) => app === "" || app === name;
  const before = Date.now() - minutes * 60_000;
  const logs: Array<{ readonly link: string; readonly size: number }> = [];
  const add = (name: string) => {
    const about = fs.statSync(path.join(home, name), { throwIfNoEntry: false });
    if (about === undefined || about.mtimeMs > before) return;
    const link = path.join(to, name);
    fs.mkdirSync(path.dirname(link), { recursive: true });
    fs.symlinkSync(path.join(home, name), link);
    logs.push({ link, size: about.size });
  };
  for (const [name, root] of [
    ["claude", ".claude/projects"],
    ["codex", ".codex/sessions"],
    ["codex", ".codex/archived_sessions"],
  ] as const) {
    const folder = path.join(home, root);
    if (!has(name) || !fs.existsSync(folder)) continue;
    for (const name of fs.readdirSync(folder, {
      recursive: true,
      encoding: "utf8",
    })) {
      if (/\.jsonl(\.zst)?$/.test(name)) add(path.join(root, name));
    }
  }
  /** A copy, because both have to read the same, and the app can write to the database at any time. */
  const copy = (name: string) => {
    const from = ["", "-wal"].map((end) => path.join(home, name + end));
    const times = () =>
      from
        .map((file) => fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs)
        .join(" ");
    const copies = from.map((file) => path.join(to, path.relative(home, file)));
    let before = "";
    // Only a copy that the app didn't write to meanwhile is whole.
    while (before !== times()) {
      before = times();
      for (const [i, file] of from.entries()) {
        const link = copies[i] ?? "";
        fs.mkdirSync(path.dirname(link), { recursive: true });
        fs.rmSync(link, { force: true });
        if (fs.existsSync(file)) fs.copyFileSync(file, link);
      }
    }
    for (const link of copies)
      if (fs.existsSync(link))
        logs.push({ link, size: fs.statSync(link).size });
  };
  if (has("opencode") && fs.existsSync(path.join(home, OPENCODE)))
    for (const name of fs.readdirSync(path.join(home, OPENCODE)))
      if (/^opencode(-.*)?\.db$/.test(name)) copy(path.join(OPENCODE, name));
  for (const folder of has("antigravity") ? antigravityFolders(home) : []) {
    copy(path.join(path.relative(home, folder), "conversation_summaries.db"));
    const brain = path.join(folder, "brain");
    if (!fs.existsSync(brain)) continue;
    for (const id of fs.readdirSync(brain)) {
      const inside = path.join(brain, id, ".system_generated");
      add(path.relative(home, path.join(inside, "logs/transcript_full.jsonl")));
      // These say which session started a subagent.
      const from = path.join(inside, "subagents");
      if (!fs.existsSync(from)) continue;
      const link = path.join(to, path.relative(home, from));
      fs.mkdirSync(path.dirname(link), { recursive: true });
      fs.symlinkSync(from, link);
    }
  }
  return logs;
}

/** Whether the app has added to the log since then, or deleted it. */
const isOther = ({
  link,
  size,
}: {
  readonly link: string;
  readonly size: number;
}) => fs.statSync(link, { throwIfNoEntry: false })?.size !== size;

/** A number for a match. A real home folder has more matches than fit in memory as text. */
const short = (key: string) => Number(BigInt.asUintN(53, Bun.hash.wyhash(key)));

const program = Effect.gen(function* () {
  const [from = homedir(), minutes = "10", app] = process.argv.slice(2);
  const home = fs.mkdtempSync(path.join(tmpdir(), "past-real-"));
  yield* Effect.gen(function* () {
    const logs = settled(from, home, Number(minutes), app);
    const bytes = logs.reduce((sum, { size }) => sum + size, 0);
    yield* Console.log(
      `${String(logs.length)} logs, ${(bytes / 1e6).toFixed(0)} MB`,
    );
    /** For each question, how often the reader found each match. */
    const wanted = QUESTIONS.map((q) => ({
      q,
      all: new Map<number, number>(),
      count: 0,
    }));
    readEach(home, (session) => {
      for (const want of wanted)
        for (const found of answer([session], want.q)) {
          const key = short(keyOf(found));
          want.all.set(key, (want.all.get(key) ?? 0) + 1);
          want.count += 1;
        }
      // Otherwise the parsed logs pile up to several times the size of the largest one.
      Bun.gc(true);
    });
    let different = 0;
    for (const { q, all, count } of wanted) {
      const words = typedOf(q);
      const said =
        /^(\d+) match/.exec(
          run(home, words).stdout.split("\n").at(-2) ?? "",
        )?.[1] ?? "0";
      const same = Number(said) === count;
      // The program prints at most 1,000 matches, so each of those has to be among the ones that the reader found.
      let strange = 0;
      const keys = keysOf(run(home, argumentsOf(q)).stdout).map(short);
      for (const key of keys) {
        const left = all.get(key) ?? 0;
        if (left === 0) strange += 1;
        else all.set(key, left - 1);
      }
      if (!same || strange > 0 || keys.length !== Math.min(1000, count))
        different += 1;
      yield* Console.log(
        `${words.join(" ")}: program ${said}, reader ${String(count)}, unlike ${String(strange)} of ${String(keys.length)}`,
      );
    }
    yield* Console.log(
      logs.length === 0
        ? "Nothing was compared."
        : different === 0
          ? "No difference."
          : `${String(different)} questions differ.`,
    );
    yield* Console.log(
      `The reader used at most ${(process.resourceUsage().maxRSS / 1024).toFixed(0)} MB.`,
    );
    const changed = logs.filter(isOther).length;
    if (changed > 0)
      yield* Console.log(
        `${String(changed)} logs changed or went away meanwhile, which can be the reason. Run it again.`,
      );
    if (different > 0 || logs.length === 0) process.exitCode = 1;
  }).pipe(
    Effect.ensuring(
      Effect.sync(() => {
        fs.rmSync(home, { recursive: true, force: true });
      }),
    ),
  );
});

await Effect.runPromise(program);
