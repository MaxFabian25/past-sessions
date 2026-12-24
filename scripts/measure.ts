/**
 * Times the program beside ripgrep on the logs of this computer: `bun scripts/measure.ts [ROUNDS] [WORD]`. It prints
 * times, counts and memory, and never what the logs say.
 */
import * as fs from "node:fs";
import { cpus, homedir, loadavg } from "node:os";
import * as path from "node:path";
import { Console, Effect, Schedule } from "effect";
import { antigravityFolders } from "../tests/oracle.ts";

const [rounds = "9", word = "deploy"] = process.argv.slice(2);
const PROGRAM =
  process.env["PAST"] ?? path.resolve(import.meta.dirname, "../dist/past");
const roots = [
  ".claude/projects",
  ".codex/sessions",
  ".codex/archived_sessions",
]
  .map((folder) => path.join(homedir(), folder))
  .filter((folder) => fs.existsSync(folder));
/** Antigravity keeps many other files beside its logs. */
const transcripts = antigravityFolders(homedir())
  .map((folder) => path.join(folder, "brain"))
  .filter((folder) => fs.existsSync(folder))
  .flatMap((folder) =>
    fs
      .readdirSync(folder)
      .map((id) =>
        path.join(folder, id, ".system_generated/logs/transcript_full.jsonl"),
      ),
  )
  .filter((file) => fs.existsSync(file));

const SIDES: Readonly<Record<string, ReadonlyArray<string>>> = {
  "past said": [PROGRAM, "said", word],
  "past ran": [PROGRAM, "ran", word],
  "past ran --output": [PROGRAM, "ran", "--output", word],
  "past touched": [PROGRAM, "touched", "package.json"],
  "rg -c": ["rg", "-c", "-z", "-uu", "-F", word, ...roots, ...transcripts],
  "rg -c -i": [
    "rg",
    "-c",
    "-z",
    "-uu",
    "-F",
    "-i",
    word,
    ...roots,
    ...transcripts,
  ],
};

/** The time and, on Linux, the most memory that the process held. */
const once = (command: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const start = Bun.nanoseconds();
    const child = Bun.spawn([...command], {
      stdout: "ignore",
      stderr: "ignore",
    });
    let kilobytes = 0;
    const look = Effect.sync(() => {
      try {
        const file = `/proc/${String(child.pid)}/status`;
        const peak = /VmHWM:\s+(\d+)/.exec(fs.readFileSync(file, "utf8"));
        kilobytes = Number(peak?.[1] ?? kilobytes);
      } catch {
        // It has ended, or this isn't Linux.
      }
    });
    yield* Effect.race(
      Effect.promise(() => child.exited),
      Effect.repeat(look, Schedule.spaced("2 millis")),
    );
    return { ms: (Bun.nanoseconds() - start) / 1e6, mb: kilobytes / 1000 };
  });

function bytesIn(folder: string): number {
  return fs
    .readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((name) => /\.jsonl(\.zst)?$/.test(name))
    .reduce((sum, name) => sum + fs.statSync(path.join(folder, name)).size, 0);
}

const middle = (numbers: ReadonlyArray<number>) =>
  numbers.toSorted((a, b) => a - b)[numbers.length >> 1] ?? 0;
const load = () => (loadavg()[0] ?? 0).toFixed(1);

await Effect.runPromise(
  Effect.gen(function* () {
    const size =
      roots.reduce((sum, folder) => sum + bytesIn(folder), 0) +
      transcripts.reduce((sum, file) => sum + fs.statSync(file).size, 0);
    yield* Console.log(
      `${(size / 1e6).toFixed(0)} MB of logs, ${String(cpus().length)} threads, load ${load()} at the start`,
    );
    const got = new Map<string, Array<{ ms: number; mb: number }>>();
    // One after the other in each round, so that a busy moment meets all of them. The first round fills the cache.
    for (let round = 0; round <= Number(rounds); round++)
      for (const [name, command] of Object.entries(SIDES)) {
        const result = yield* once(command);
        if (round > 0) got.set(name, [...(got.get(name) ?? []), result]);
      }
    for (const [name, results] of got) {
      const times = results.map((r) => r.ms);
      yield* Console.log(
        `${name}: ${middle(times).toFixed(0)} ms (${Math.min(...times).toFixed(0)} to ${Math.max(...times).toFixed(0)}), ${Math.max(...results.map((r) => r.mb)).toFixed(0)} MB`,
      );
    }
    yield* Console.log(`load ${load()} at the end`);
  }),
);
