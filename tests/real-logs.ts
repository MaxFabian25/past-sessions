/**
 * Compares the program with the simple reader on the logs of a real home folder, and prints counts, never content:
 * `bun tests/real-logs.ts [HOME] [MINUTES]`. Logs that changed in the last ten minutes, or in as many as you say, are
 * left out, so that both read the same. Databases are always there, and are read as they were at one moment.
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
function settled(home: string, to: string, minutes: number) {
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
  for (const root of [
    ".claude/projects",
    ".codex/sessions",
    ".codex/archived_sessions",
  ]) {
    const folder = path.join(home, root);
    if (!fs.existsSync(folder)) continue;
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
  if (fs.existsSync(path.join(home, OPENCODE)))
    for (const name of fs.readdirSync(path.join(home, OPENCODE)))
      if (/^opencode(-.*)?\.db$/.test(name)) copy(path.join(OPENCODE, name));
  for (const folder of antigravityFolders(home)) {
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

const program = Effect.gen(function* () {
  const [from = homedir(), minutes = "10"] = process.argv.slice(2);
  const home = fs.mkdtempSync(path.join(tmpdir(), "past-real-"));
  yield* Effect.gen(function* () {
    const logs = settled(from, home, Number(minutes));
    const bytes = logs.reduce((sum, { size }) => sum + size, 0);
    yield* Console.log(
      `${String(logs.length)} logs, ${(bytes / 1e6).toFixed(0)} MB`,
    );
    const wanted = QUESTIONS.map(() => new Array<string>());
    readEach(home, (session) => {
      for (const [i, q] of QUESTIONS.entries())
        for (const found of answer([session], q)) wanted[i]?.push(keyOf(found));
    });
    let different = 0;
    for (const [i, q] of QUESTIONS.entries()) {
      const want = wanted[i] ?? [];
      const words = typedOf(q);
      const said =
        /^(\d+) match/.exec(
          run(home, words).stdout.split("\n").at(-2) ?? "",
        )?.[1] ?? "0";
      const same = Number(said) === want.length;
      // The program prints at most 1,000 matches, so each of those has to be among the ones that the reader found.
      const all = new Map<string, number>();
      for (const key of want) all.set(key, (all.get(key) ?? 0) + 1);
      let strange = 0;
      const keys = keysOf(run(home, argumentsOf(q)).stdout);
      for (const key of keys) {
        const left = all.get(key) ?? 0;
        if (left === 0) strange += 1;
        else all.set(key, left - 1);
      }
      if (!same || strange > 0 || keys.length !== Math.min(1000, want.length))
        different += 1;
      yield* Console.log(
        `${words.join(" ")}: program ${said}, reader ${String(want.length)}, unlike ${String(strange)} of ${String(keys.length)}`,
      );
    }
    yield* Console.log(
      different === 0
        ? "No difference."
        : `${String(different)} questions differ.`,
    );
    const changed = logs.filter(isOther).length;
    if (changed > 0)
      yield* Console.log(
        `${String(changed)} logs changed or went away meanwhile, which can be the reason. Run it again.`,
      );
    if (different > 0) process.exitCode = 1;
  }).pipe(
    Effect.ensuring(
      Effect.sync(() => {
        fs.rmSync(home, { recursive: true, force: true });
      }),
    ),
  );
});

await Effect.runPromise(program);
