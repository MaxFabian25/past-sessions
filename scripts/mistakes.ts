/**
 * Plants single mistakes in copies of the source and says which ones the tests don't notice:
 * `bun scripts/mistakes.ts COUNT [SEED] [WORKERS] [COMMIT]`. With a commit, only in lines that changed since then.
 */
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { Console, Effect, Schema } from "effect";
import { randomFrom } from "../tests/random-logs.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const SWAPS: ReadonlyArray<readonly [RegExp, string]> = [
  [/ < /g, " <= "],
  [/ <= /g, " < "],
  [/ > /g, " >= "],
  [/ >= /g, " > "],
  [/ == /g, " != "],
  [/ != /g, " == "],
  [/ && /g, " || "],
  [/ \|\| /g, " && "],
  [/ \+ 1\b/g, ""],
  [/ - 1\b/g, ""],
  [/ \+= /g, " -= "],
  [/\btrue\b/g, "false"],
  [/\bfalse\b/g, "true"],
  [/\{ return\b[^{}]*\}/g, "{ }"],
  [/\bif !/g, "if "],
  [/\bif (?=[a-z])/g, "if !"],
  [/\.Failed\b/g, ".Ok"],
  [/\.Changed\b/g, ".Read"],
  [/\.Agent\b/g, ".You"],
];

interface Mistake {
  readonly file: string;
  readonly line: number;
  /** The whole file without the mistake. */
  readonly text: string;
  readonly before: string;
  readonly after: string;
}

class NoChanges extends Schema.TaggedError<
  NoChanges,
  { readonly brand: unique symbol }
>()("NoChanges", {
  message: Schema.String,
}) {}

/** What `git` says about the changes in `src` since `commit`. */
const changesSince = (commit: string) =>
  Effect.try({
    try: () =>
      Bun.spawnSync(["git", "diff", "--unified=0", commit, "--", "src"], {
        cwd: ROOT,
      }),
    catch: (cause) => new NoChanges({ message: String(cause) }),
  }).pipe(
    Effect.flatMap(({ exitCode, stdout, stderr }) =>
      exitCode === 0
        ? Effect.succeed(stdout.toString())
        : Effect.fail(new NoChanges({ message: stderr.toString().trim() })),
    ),
  );

/** The lines of each file in `src` that are new in these changes, counted from 1. */
function newLines(changes: string): ReadonlyMap<string, ReadonlySet<number>> {
  const out = new Map<string, Set<number>>();
  let lines = new Set<number>();
  for (const row of changes.split("\n")) {
    const file = /^\+\+\+ b\/src\/(.*)$/.exec(row)?.[1];
    if (file !== undefined) {
      lines = new Set();
      out.set(file, lines);
    }
    const [, from, count = "1"] =
      /^@@ .* \+(\d+)(?:,(\d+))? @@/.exec(row) ?? [];
    for (let i = 0; from !== undefined && i < Number(count); i++)
      lines.add(Number(from) + i);
  }
  return out;
}

/** Where a mistake can go. With `changes`, only in their new lines. */
function places(changes: string | undefined): Array<Mistake> {
  const out: Array<Mistake> = [];
  const changed = changes === undefined ? undefined : newLines(changes);
  const files = fs
    .readdirSync(path.join(ROOT, "src"))
    .filter((f) => f.endsWith(".blood") && !f.endsWith("_tests.blood"))
    // The system gives them in any order, and a seed has to mean the same everywhere.
    .toSorted();
  for (const file of files) {
    const text = fs.readFileSync(path.join(ROOT, "src", file), "utf8");
    for (const [i, before] of text.split("\n").entries()) {
      if (/^\s*(\/\/|@)/.test(before)) continue;
      if (changed !== undefined && changed.get(file)?.has(i + 1) !== true)
        continue;
      const code = before.split(" // ")[0] ?? "";
      for (const [pattern, by] of SWAPS)
        for (const m of code.matchAll(pattern)) {
          const after =
            before.slice(0, m.index) + by + before.slice(m.index + m[0].length);
          out.push({ file, line: i, text, before, after });
        }
    }
  }
  return out;
}

type Outcome = "refused by the compiler" | "noticed" | "NOT NOTICED";

const seconds = (n: number) => AbortSignal.timeout(n * 1000);

/** Null when the command didn't end in time. */
const run = (cwd: string, command: ReadonlyArray<string>, limit: number) =>
  Effect.promise(async () => {
    const child = Bun.spawn(["timeout", "-k", "5", String(limit), ...command], {
      cwd,
      env: {
        ...process.env,
        PAST: path.join(cwd, "past"),
        // Tests that stop at the first failure leave their folders behind. These go with the copies.
        TMPDIR: path.dirname(cwd),
      },
      stdout: "pipe",
      stderr: "pipe",
      signal: seconds(limit + 20),
    });
    const [out, err] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    return { code: await child.exited, out: out + err };
  });

const blood = process.env["BLOOD"]?.split(" ") ?? ["bun", "scripts/blood.ts"];

const judge = Effect.fn("judge")(function* (folder: string) {
  fs.rmSync(path.join(folder, "past"), { force: true });
  const build = ["build", "past.main.main", "-o", "past"];
  const built = yield* run(folder, [...blood, ...build], 300);
  if (built.code !== 0) return "refused by the compiler" as const;
  const outside = ["bun", "test", "--bail"];
  if ((yield* run(folder, outside, 600)).code !== 0) return "noticed" as const;
  const inside = yield* run(folder, [...blood, "test"], 600);
  return inside.code === 0 ? "NOT NOTICED" : "noticed";
});

const attempt = Effect.fn("attempt")(function* (folder: string, m: Mistake) {
  const file = path.join(folder, "src", m.file);
  const lines = m.text.split("\n");
  lines[m.line] = m.after;
  fs.writeFileSync(file, lines.join("\n"));
  const outcome = yield* judge(folder);
  fs.writeFileSync(file, m.text);
  return outcome;
});

const program = Effect.gen(function* () {
  const [count = "40", seed = "1", workers = "4", commit] =
    process.argv.slice(2);
  const random = randomFrom(Number(seed));
  const all = places(
    commit === undefined ? undefined : yield* changesSince(commit),
  );
  const chosen = all
    .map((m) => [random(), m] as const)
    .toSorted(([a], [b]) => a - b)
    .slice(0, Number(count))
    .map(([, m]) => m);
  const planted = chosen.length;
  const work = fs.mkdtempSync(path.join(tmpdir(), "past-mistakes-"));
  // Blood refuses a link in its package. Bun also finds the modules one folder above.
  fs.symlinkSync(
    path.join(ROOT, "node_modules"),
    path.join(work, "node_modules"),
  );
  const tally = new Map<Outcome, number>();
  const one = Effect.fn("one")(function* (k: number) {
    const folder = path.join(work, String(k));
    fs.cpSync(ROOT, folder, {
      recursive: true,
      filter: (from) => !/\/(\.git|dist|node_modules)$/.test(from),
    });
    // Without this, a broken setup would look like tests that notice everything.
    const untouched = yield* judge(folder);
    if (untouched !== "NOT NOTICED")
      return yield* Effect.die(
        new Error(`The untouched copy was ${untouched}`),
      );
    for (let m = chosen.pop(); m !== undefined; m = chosen.pop()) {
      const outcome = yield* attempt(folder, m);
      tally.set(outcome, (tally.get(outcome) ?? 0) + 1);
      if (outcome === "NOT NOTICED")
        yield* Console.log(
          `src/${m.file}:${String(m.line + 1)}\n  - ${m.before.trim()}\n  + ${m.after.trim()}`,
        );
    }
  });
  yield* Effect.all(
    Array.from({ length: Number(workers) }, (_, k) => one(k)),
    { concurrency: "unbounded", discard: true },
  ).pipe(
    Effect.ensuring(
      Effect.sync(() => {
        fs.rmSync(work, { recursive: true, force: true });
      }),
    ),
  );
  yield* Console.log(
    `${String(all.length)} places, ${String(planted)} mistakes planted (seed ${seed}):`,
  );
  for (const [outcome, n] of tally)
    yield* Console.log(`  ${outcome}: ${String(n)}`);
});

await Effect.runPromise(program);
