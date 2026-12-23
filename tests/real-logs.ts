/**
 * Compares the program with the simple reader on the logs of a real home folder, and prints counts, never content:
 * `bun tests/real-logs.ts [HOME]`. Logs that changed in the last ten minutes are left out, so that both read the same.
 */
import * as fs from "node:fs";
import { homedir, tmpdir } from "node:os";
import * as path from "node:path";
import { Console, Effect } from "effect";
import { argumentsOf, keysOf, run } from "./compare.ts";
import { answer, keyOf, readEach } from "./oracle.ts";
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
];

/** The same logs under another home folder, as links, without those that are still being written. */
function settled(home: string, to: string) {
  const before = Date.now() - 600_000;
  let bytes = 0;
  let count = 0;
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
      if (!/\.jsonl(\.zst)?$/.test(name)) continue;
      const about = fs.statSync(path.join(folder, name));
      if (about.mtimeMs > before) continue;
      const link = path.join(to, root, name);
      fs.mkdirSync(path.dirname(link), { recursive: true });
      fs.symlinkSync(path.join(folder, name), link);
      bytes += about.size;
      count += 1;
    }
  }
  return { bytes, count };
}

const program = Effect.gen(function* () {
  const home = fs.mkdtempSync(path.join(tmpdir(), "past-real-"));
  yield* Effect.gen(function* () {
    const { bytes, count } = settled(process.argv[2] ?? homedir(), home);
    yield* Console.log(`${String(count)} logs, ${(bytes / 1e6).toFixed(0)} MB`);
    const wanted = QUESTIONS.map(() => new Array<string>());
    readEach(home, (session) => {
      for (const [i, q] of QUESTIONS.entries())
        for (const found of answer([session], q)) wanted[i]?.push(keyOf(found));
    });
    let different = 0;
    for (const [i, q] of QUESTIONS.entries()) {
      const want = wanted[i] ?? [];
      const words = argumentsOf(q).slice(0, -3);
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
