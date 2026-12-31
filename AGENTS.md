# past-sessions

`past` searches the logs of Claude Code, Codex, Antigravity, and OpenCode, and the threads of T3 Code. The [README](README.md) is its specification. It is written in Blood, which is younger than any model's training data, so read `bun run blood guide` before you change a `.blood` file. Before you write TypeScript, read `node_modules/effect/AGENTS.md`.

Verify changes with `bun run verify`. The first run downloads the pinned compiler and Zig, about 190 MB, into `~/.cache/blood-toolchain`. Linux needs a C compiler such as `gcc` for its system libraries, and `xz`. A Mac needs Xcode or its command line tools.

**Only made-up data goes into this repository.** Real logs hold secrets. `tests/real-logs.ts`, `tests/real-threads.ts`, `tests/real-speakers.ts`, and `scripts/measure.ts` read the logs of your computer and print counts and times, never content. T3 Code's database also has sign-ins in it: read only the tables that [docs/t3-code-logs.md](docs/t3-code-logs.md) names.

## Files

| File                                                           | What it does                                                                                               |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `src/main.blood`                                               | The command line, the exit status and the notes on standard error                                          |
| `src/logs.blood`                                               | Finds the logs, and what a session is called                                                               |
| `src/reader.blood`                                             | Gives a log in pieces of whole lines, in a fixed amount of memory                                          |
| `src/scan.blood`, `src/seek.blood`                             | Search all logs at once. Only lines that can match are read as JSON                                        |
| `src/claude.blood`, `src/codex.blood`, `src/antigravity.blood` | Turn a line into messages, commands, and files. `src/record.blood` picks the one for the app               |
| `src/opencode.blood`                                           | The same for a message of OpenCode                                                                         |
| `src/sqlite.blood`                                             | Reads a SQLite database that an app writes to, without a lock and without changing it                      |
| `src/database.blood`                                           | Takes OpenCode's sessions, and the folders of Antigravity's, out of their databases                        |
| `src/copies.blood`                                             | Finds what is there twice because Claude Code or T3 Code went on with a copy of a session                  |
| `src/threads.blood`, `src/t3.blood`                            | Take the threads of T3 Code out of its database, and turn their entries into messages, commands, and files |
| `src/patch.blood`                                              | Reads the files in a patch, for older logs of Codex and for files that OpenCode renamed                    |
| `src/text.blood`                                               | Finds and folds text, and makes it safe to print and to paste                                              |
| `src/query.blood`                                              | Decides whether one of those is a match                                                                    |
| `src/print.blood`, `src/show.blood`                            | The output                                                                                                 |
| `src/out.blood`                                                | Writes it, and the notes, and gives the exit status when that fails                                        |
| `tests/oracle.ts`                                              | A second, simple reader. Its answers have to be the same as the program's                                  |
| `scripts/mistakes.ts`                                          | Plants mistakes in copies of the source and names those that the tests miss                                |
| `scripts/caps.ts`                                              | Checks that every package names what it may use                                                            |
| `scripts/record-opencode.ts`                                   | Lets OpenCode itself write `tests/opencode-rows.json`, with a stand-in for the model                       |
| `scripts/record-takeover.ts`                                   | Does that for each state in which its version 2 can take a session over from version 1                     |
| `scripts/record-threads.ts`                                    | Notes in `tests/t3-forms.json` which forms of the made-up threads the real database of T3 Code has, too    |
| `tests/real-threads.ts`                                        | Compares the program with the second reader on the real database of T3 Code                                |
| `tests/real-speakers.ts`                                       | Asks that database who wrote each message that the program takes for one of the person                     |

A change in what counts as a match goes into the README, the program and `tests/oracle.ts`. Write the last one from the README and not from the Blood code, because a copied mistake would go unnoticed.

**Put fields together with `Seam.add` only.** A search looks for the words in the raw line before it reads the line, and there the fields are apart. `Needle.new` leaves out what a seam can have made, so a text that was put together in another way would be shown and never found.

A new record type of an app goes into the list `SILENT` when it holds nothing new, or gets a case of its own. The parts of records have lists too: `BLOCKS` in `src/claude.blood`, `EVENTS`, `ITEMS` and `RESPONSES` in `src/codex.blood`, and `PARTS` in `src/opencode.blood`. Until then, `past` names the line that has it.

When Codex's logs get a new form, add the version that wrote it to `VERSIONS` in `tests/made-up-logs.ts` and a row to [docs/codex-logs.md](docs/codex-logs.md). [docs/antigravity-logs.md](docs/antigravity-logs.md) has the forms of Antigravity's, and [docs/opencode-logs.md](docs/opencode-logs.md) those of OpenCode's. [docs/t3-code-logs.md](docs/t3-code-logs.md) has those of T3 Code's threads. Record OpenCode's rows again with `bun scripts/record-opencode.ts` before you change the made-up ones, and look at real threads with `bun scripts/record-threads.ts`, because a form that both the program and its tests guess wrongly goes unnoticed.

**Read a database through `past.sqlite.ask` only.** It checks that the answer comes from one state of the database, as [docs/sqlite.md](docs/sqlite.md) says. What you give it can run more than once, so it has to start from nothing each time.

The version is in `package.blood` and in `src/main.blood`. After a release it goes up at once and ends with `-dev`, so that nobody takes a program that was built from `main` for the released one.

## What the compiler doesn't tell you

Small programs showed the wrong answer and the two ends of a program again with Blood 0.0.26 on a Mac, and the missing runtime libraries with 0.0.25. The other notes were last checked with 0.0.22. Check them all again when you update the version and the checksums in `scripts/blood.ts`.

- **It accepts some unsafe programs.** Test long, empty, and malformed input wherever the program reads a log.
- **It can give a wrong answer without a word.** In `f(p, g(mut p))`, `f` can receive `p` after `g` changed it. Copy `p` with `.clone()` before the call.
- **`check` can pass where `build` refuses.** Build before you call a change done.
- **Integer overflow and an index out of range end the program,** in release builds too. Check a bound before the sum.
- **A normal build runs only on new systems.** It needs AVX2 and glibc 2.36 or later. `scripts/build.ts` builds for every x86-64 processor and glibc 2.17.
- **Two builds at once need separate stores,** and only an empty one is sure to repeat the bytes. `scripts/build.ts` uses a new store each time.
- **`--asan`, `--tsan`, and `--ubsan` need Clang's runtime libraries,** which Zig lacks. `BLOOD_CC` can name a Clang that has them, when you call the compiler in `~/.cache/blood-toolchain` directly: `bun run blood` sets its own.

## Goal

[GOALS.md](GOALS.md) has the aim of this project. Where you have the command `agent ops goals`, read what it prints before you choose between two ways or propose new work.
