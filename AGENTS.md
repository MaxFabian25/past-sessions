# past-sessions

`past` searches the logs of Claude Code and Codex. The [README](README.md) is its specification. It is written in Blood, which is younger than any model's training data, so read `bun run blood guide` before you change a `.blood` file. Before you write TypeScript, read `node_modules/effect/AGENTS.md`.

Verify changes with `bun run verify`. The first run downloads the pinned compiler and Zig, about 180 MB, into `~/.cache/blood-toolchain`. Linux needs a C compiler such as `gcc` for its system libraries, and `xz`. A Mac needs Xcode or its command line tools.

**Only made-up data goes into this repository.** Real logs hold secrets. `tests/real-logs.ts` and `scripts/measure.ts` read the logs of your computer and print counts and times, never content.

## Files

| File                                  | What it does                                                                |
| ------------------------------------- | --------------------------------------------------------------------------- |
| `src/main.blood`                      | The command line, the exit status and the notes on standard error           |
| `src/logs.blood`                      | Finds the logs, and what a session is called                                |
| `src/reader.blood`                    | Gives a log in pieces of whole lines, in a fixed amount of memory           |
| `src/scan.blood`, `src/seek.blood`    | Search all logs at once. Only lines that can match are read as JSON         |
| `src/claude.blood`, `src/codex.blood` | Turn a line into messages, commands, and files                               |
| `src/query.blood`                     | Decides whether one of those is a match                                     |
| `src/print.blood`, `src/show.blood`   | The output                                                                  |
| `tests/oracle.ts`                     | A second, simple reader. Its answers have to be the same as the program's   |
| `scripts/mistakes.ts`                 | Plants mistakes in copies of the source and names those that the tests miss |

A change in what counts as a match goes into the README, the program and `tests/oracle.ts`. Write the last one from the README and not from the Blood code, because a copied mistake would go unnoticed.

A new record type of either app goes into the list `SILENT` when it holds nothing new, or gets a case of its own. Until then, `past` names the line that has it.

## What the compiler doesn't tell you

These were found with Blood 0.0.19 and 0.0.20. Check them again when you update the version and the checksums in `scripts/blood.ts`.

- **It accepts some unsafe programs.** Test long, empty, and malformed input wherever the program reads a log.
- **It can give a wrong answer without a word.** In `f(p, g(mut p))`, `f` can receive `p` after `g` changed it. Copy `p` before the call.
- **`check` can pass where `build` refuses.** Build before you call a change done.
- **Integer overflow and an index out of range end the program,** in release builds too. Check a bound before the sum.
- **A normal build runs only on new systems.** It needs AVX2 and glibc 2.36 or later. `scripts/build.ts` builds for every x86-64 processor and glibc 2.17.
- **Two builds at once need separate stores,** and the bytes repeat only from an empty one. `scripts/build.ts` uses a new store each time.
- **`--asan` and `--tsan` need Clang's runtime libraries,** which Zig lacks. `BLOOD_CC` can name a Clang that has them.
