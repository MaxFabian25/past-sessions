/**
 * Times the program beside ripgrep on the logs of this computer: `bun scripts/measure.ts [ROUNDS] [WORD]`. It prints
 * times, counts and memory, and never what the logs say.
 */
import * as fs from "node:fs";
import { cpus, homedir, loadavg } from "node:os";
import * as path from "node:path";
import { Console, Effect, Schedule, Schema } from "effect";
import { PROGRAM } from "../tests/compare.ts";
import { antigravityFolders, OPENCODE } from "../tests/oracle.ts";

const [rounds = "9", word = "deploy"] = process.argv.slice(2);

class NoLogs extends Schema.TaggedError<
  NoLogs,
  { readonly brand: unique symbol }
>()("NoLogs", {
  cause: Schema.Defect(),
}) {}

/** The places that `rg` searches, and how many bytes of logs they hold. */
const logs = Effect.try({
  try: () => {
    const roots = [
      ".claude/projects",
      ".codex/sessions",
      ".codex/archived_sessions",
    ]
      .map((folder) => path.join(homedir(), folder))
      .filter((folder) => fs.existsSync(folder));
    // Antigravity keeps many other files beside its logs, so these are named one by one.
    const transcripts = antigravityFolders(homedir())
      .map((folder) => path.join(folder, "brain"))
      .filter((folder) => fs.existsSync(folder))
      .flatMap((folder) =>
        fs
          .readdirSync(folder)
          .map((id) =>
            path.join(
              folder,
              id,
              ".system_generated/logs/transcript_full.jsonl",
            ),
          ),
      )
      .filter((file) => fs.existsSync(file));
    // Without a place, `rg` would search the working directory.
    if (roots.length + transcripts.length === 0)
      throw new Error(`There are no logs for \`rg\` in ${homedir()}`);
    const files = [
      ...roots.flatMap((folder) =>
        fs
          .readdirSync(folder, { recursive: true, encoding: "utf8" })
          .filter((name) => /\.jsonl(\.zst)?$/.test(name))
          .map((name) => path.join(folder, name)),
      ),
      ...transcripts,
    ];
    const databases = path.join(homedir(), OPENCODE);
    const sizeOf = (all: ReadonlyArray<string>) =>
      all.reduce((sum, file) => sum + fs.statSync(file).size, 0);
    return {
      places: [...roots, ...transcripts],
      size: sizeOf(files),
      // `rg` can't read the text in these.
      more: sizeOf(
        fs.existsSync(databases)
          ? fs
              .readdirSync(databases)
              .filter((name) => /^opencode(-.*)?\.db$/.test(name))
              .map((name) => path.join(databases, name))
          : [],
      ),
    };
  },
  catch: (cause) => new NoLogs({ cause }),
});

const RG = ["rg", "-c", "-z", "-uu", "-F"];
const sides = (
  places: ReadonlyArray<string>,
): Readonly<Record<string, ReadonlyArray<string>>> => ({
  "past said": [PROGRAM, "said", word],
  "past ran": [PROGRAM, "ran", word],
  "past ran --output": [PROGRAM, "ran", "--output", word],
  "past touched": [PROGRAM, "touched", "package.json"],
  "rg -c": [...RG, word, ...places],
  "rg -c -i": [...RG, "-i", word, ...places],
});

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
    return {
      ms: (Bun.nanoseconds() - start) / 1e6,
      mb: kilobytes / 1000,
      hasFailed: (child.exitCode ?? 2) > 1,
    };
  });

const middle = (numbers: ReadonlyArray<number>) =>
  numbers.toSorted((a, b) => a - b)[numbers.length >> 1] ?? 0;
const load = () => (loadavg()[0] ?? 0).toFixed(1);

await Effect.runPromise(
  Effect.gen(function* () {
    const { places, size, more } = yield* logs;
    yield* Console.log(
      `${(size / 1e6).toFixed(0)} MB of logs, ${(more / 1e6).toFixed(0)} MB of OpenCode's databases that only \`past\` reads, without T3 Code's, ${String(cpus().length)} threads, load ${load()} at the start`,
    );
    const got = new Map<
      string,
      Array<{ ms: number; mb: number; hasFailed: boolean }>
    >();
    // One after the other in each round, so that a busy moment meets all of them. The first round fills the cache.
    for (let round = 0; round <= Number(rounds); round++)
      for (const [name, command] of Object.entries(sides(places))) {
        const result = yield* once(command);
        if (round > 0) got.set(name, [...(got.get(name) ?? []), result]);
      }
    for (const [name, results] of got) {
      const times = results.map((r) => r.ms);
      const failed = results.filter((r) => r.hasFailed).length;
      yield* Console.log(
        `${name}: ${middle(times).toFixed(0)} ms (${Math.min(...times).toFixed(0)} to ${Math.max(...times).toFixed(0)}), ${Math.max(...results.map((r) => r.mb)).toFixed(0)} MB${failed === 0 ? "" : `, but ${String(failed)} of ${String(results.length)} runs failed`}`,
      );
    }
    yield* Console.log(`load ${load()} at the end`);
  }),
);
