# past-sessions

`past` finds what Claude Code, Codex, Antigravity, or OpenCode said, ran, and changed in your past sessions, and every app that you run in [T3 Code](https://github.com/pingdotgg/t3code). It reads what these apps already keep on your computer. It is one program of about 2 MB. There is no index to build and nothing else to install.

```console
$ past ran deploy staging
payments-api · Codex · Release version 2.4 to staging.
  01a19c3e-77aa:14  2026-12-02 15:42  ok      bun run deploy --to staging
  01a19c3e-77aa:8   2026-12-02 15:40  exit 1  bun run deploy --to staging
  open again: cd /home/ada/payments-api && codex resume 01a19c3e-77aa-7d10-8f52-6b1d0c9e4f20

2 matches in 1 of 4 sessions.
```

> [!WARNING]
>
> - **Logs can hold secrets.** When an agent once printed a password, it is in the log, and `past` shows it when it matches. Look at the output before you paste it anywhere.
> - **`past` is written in [Blood](https://github.com/anomalyco/blood), which is pre-alpha.** It only reads your logs. It writes no file and uses no network.

## Four questions

**What did we decide about this?** `said` searches your messages and the agent's.

```console
$ past said "connection pool" queue
payments-api · Claude Code · Keep the connection pool small
  7c1e52d0:20  2026-11-18 10:05  agent  …query never gave its client back. We keep the connection pool at 20 and let requests wait in a queue, because the database allows 100 connections and five…
  open again: cd /home/ada/payments-api && claude --resume 7c1e52d0-4b0e-4c55-9d0a-2f6f3d1f8a11

1 match in 1 of 4 sessions.
```

**When did I run this, and did it fail?** `ran` searches the agent's commands, and those that you ran with `!`. `--failed` keeps the ones that failed, and `--output` also searches what the commands printed.

```console
$ past ran --failed --output "timed out"
payments-api · Claude Code · Keep the connection pool small
  7c1e52d0:9  2026-11-18 10:03  exit 1  bun test pool
      2 pass 1 fail timed out waiting for a client
  open again: cd /home/ada/payments-api && claude --resume 7c1e52d0-4b0e-4c55-9d0a-2f6f3d1f8a11

1 match in 1 of 4 sessions.
```

**Which session touched this file?** `touched` lists the sessions that read, changed, created, or deleted it, or named it in a command.

```console
$ past touched src/pool.ts
payments-api · Codex · The connection pool warning is back. Look at src/pool.ts.
  01a1b8f0-2c4d:11  2026-12-14 17:06  in a command  2×  rg -n 'max:' src/pool.ts
  open again: cd /home/ada/payments-api && codex resume 01a1b8f0-2c4d-7e31-9a77-5e6f7a8b9c10

payments-api · Claude Code · Keep the connection pool small
  7c1e52d0:13  2026-11-18 10:03  changed  src/pool.ts
  7c1e52d0:5   2026-11-18 10:02  read     src/pool.ts
  open again: cd /home/ada/payments-api && claude --resume 7c1e52d0-4b0e-4c55-9d0a-2f6f3d1f8a11

3 matches in 2 of 4 sessions.
```

**What was I working on?** `sessions` lists your sessions, newest first. The command after `open again:` continues one. For a session that ran in T3 Code, there is also the address that opens it there. No command opens a session of Antigravity's own app, so it says where to look instead.

`past show 7c1e52d0` prints a whole session, and `past show 7c1e52d0:20` prints the ten entries around line 20 of its log. OpenCode has no log with lines, so there the number is the message's place in the session.

**What about T3 Code?** It runs the other apps, and it keeps what happened in a database of its own. `past` finds a message once, wherever it is: in the log of the app, or in T3 Code's database when that log is gone or the app is one that `past` doesn't know, such as Cursor. When you went on with a session as a copy, or forked a thread, the old messages are in several logs, and `past` still finds each once: see [which one it takes](docs/t3-code-logs.md#copies-of-a-session). The results have the thread's title and the address that opens it.

## Install

Download the program for your computer from the [latest release](https://github.com/MaxFabian25/past-sessions/releases/latest).

| Computer               | File                      |
| ---------------------- | ------------------------- |
| Linux on Intel or AMD  | `past-linux-x64.tar.gz`   |
| Linux on ARM           | `past-linux-arm64.tar.gz` |
| Mac with Apple silicon | `past-macos-arm64.tar.gz` |

On Linux, for example:

```bash
curl -fLO https://github.com/MaxFabian25/past-sessions/releases/latest/download/past-linux-x64.tar.gz
curl -fLO https://github.com/MaxFabian25/past-sessions/releases/latest/download/SHA256SUMS
sha256sum --check --ignore-missing SHA256SUMS
tar -xzf past-linux-x64.tar.gz past
install -D past ~/.local/bin/past
```

On a Mac:

```bash
curl -fLO https://github.com/MaxFabian25/past-sessions/releases/latest/download/past-macos-arm64.tar.gz
curl -fLO https://github.com/MaxFabian25/past-sessions/releases/latest/download/SHA256SUMS
shasum -a 256 --check --ignore-missing SHA256SUMS
tar -xzf past-macos-arm64.tar.gz past
mkdir -p ~/.local/bin && mv past ~/.local/bin/
```

`~/.local/bin` has to be on your `PATH`. Use `curl` on a Mac and not a browser, because macOS blocks a program from a browser when no registered developer has signed it.

The Linux programs run on every x86-64 or ARM64 processor, with glibc 2.17 or later. Alpine Linux has another C library, so they don't run there. The Mac program needs macOS 15 or later. There is none for Windows or for Intel Macs. On Windows, `past` runs inside WSL and finds the logs that are kept there.

## Commands

| Command                    | What it finds                                                          |
| -------------------------- | ---------------------------------------------------------------------- |
| `past said TEXT...`        | Messages, yours and the agent's                                        |
| `past ran TEXT...`         | Shell commands, with how each one ended                                |
| `past touched FILE`        | Files that were read, changed, created, deleted, or named in a command |
| `past sessions`            | Sessions, newest first                                                 |
| `past show SESSION[:LINE]` | One session, or the ten entries around a line                          |

Upper and lower case count as the same. Every `TEXT` has to occur in the same message or command. Put quotes around words that belong together, such as `"connection pool"`.

`FILE` can be a name (`pool.ts`), the end of a path (`src/pool.ts`) or a whole path. With a slash at the end, as in `src/payments/`, it stands for everything in that folder. `./`, `..`, and a path that starts with `../` count from the folder that you are in.

`SESSION` is the start of a session's ID, as the results show it, or of its thread's ID in T3 Code, or the path of its log.

| Option           | What it does                                                                                                                                                   |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--app NAME`     | Only sessions of one app: `claude`, `codex`, `antigravity`, `opencode`, or another one that T3 Code ran, such as `cursor`. `t3` is for all that ran in T3 Code |
| `--project TEXT` | Only sessions whose folder has this text in its path                                                                                                           |
| `--since WHEN`   | Only what happened since a date (`2026-12-01`) or in the last days or hours (`7d`, `12h`)                                                                      |
| `--limit N`      | Show the newest N matches, up to 1,000. The default is 20                                                                                                      |
| `--json`         | One JSON object per line, for scripts and agents                                                                                                               |
| `--failed`       | With `ran`: only commands that failed, and not those that were refused                                                                                         |
| `--output`       | With `ran`: also search what the commands printed. With `show`: print it                                                                                       |

`past` ends with 0 when it found something and with 1 when it found nothing. It ends with 2 when the call was wrong, when it could not write the results, or when it found nothing and could not read all of the logs.

### For agents

Tell your agent about it in `CLAUDE.md` or `AGENTS.md`:

```markdown
To find what was said, run, or changed in an earlier session, use `past said TEXT --json`,
`past ran TEXT --json` or `past touched FILE --json`. `past --help` lists the options.
```

Each line of `--json` has the fields below. Those that don't apply are left out.

| Field                       | Meaning                                                                                                                                                                                    |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `app`                       | `claude`, `codex`, `antigravity`, `opencode`, or the name that T3 Code has for another app                                                                                                 |
| `session`, `line`           | The ID of the session or subagent, and the line in its log. For OpenCode, the message's place in the session. For what only T3 Code has, the thread's ID and T3 Code's number of the entry |
| `parent`                    | For a subagent, the session or thread that started it                                                                                                                                      |
| `thread`                    | The ID of the thread in T3 Code, when the session ran there                                                                                                                                |
| `project`, `title`          | The folder that the session started in, and its title                                                                                                                                      |
| `time`                      | When it happened, in UTC                                                                                                                                                                   |
| `role`                      | `you`, `agent`, or `lead agent` for the task that an agent gave a subagent                                                                                                                 |
| `text`                      | The message                                                                                                                                                                                |
| `command`, `result`, `exit` | The command, how it ended, as in the next table, and its exit status if the log has it                                                                                                     |
| `output`                    | The part of the output that matched. With `show`, all of it                                                                                                                                |
| `file`, `how`, `times`      | The file, what happened to it, and how often in that session                                                                                                                               |
| `cut`                       | `true` when a text or a command is longer than 8,000 bytes. Then only the part around the match is there                                                                                   |
| `log`                       | The log file, or the database of OpenCode or T3 Code                                                                                                                                       |
| `open`                      | The command that continues the session. Antigravity has one only for sessions of its command line version, and T3 Code none for what only it has                                           |
| `link`                      | The address that opens the thread in T3 Code                                                                                                                                               |

| `result`     | How the command ended                                                                     |
| ------------ | ----------------------------------------------------------------------------------------- |
| `ok`         | It succeeded                                                                              |
| `failed`     | It failed                                                                                 |
| `refused`    | It never ran, because you, a rule, a hook, or the app refused it                          |
| `background` | It went on in the background, and the log doesn't say here how it ended                   |
| `ended`      | It ended, and the log doesn't say how, as with those that you ran with `!` in Claude Code |
| `unknown`    | The log has no end for it, for example because the app was stopped. Shown as `no end`     |

An older Codex log can also say `refused` about a command that had started, and was then stopped by the sandbox or refused the network: see [what an older log can't tell](docs/codex-logs.md#what-an-older-log-cant-tell).

## Limits

- **Deleted sessions are gone.** Claude Code deletes its logs after 30 days, unless you set [`cleanupPeriodDays`](https://docs.claude.com/en/docs/claude-code/settings) to more. T3 Code keeps the messages of its threads, and deletes most commands and changed files after 30 days without use, or after 2 days in a thread that an agent started.
- **Thinking is left out.** `past` skips Claude's, Antigravity's, and OpenCode's, and Codex encrypts its own. What newer models of Claude tell you before they use a tool is a second block of thinking in the same message. That counts as said, because the app shows it to you.
- **The middle of a long output can be missing.** Claude Code, Antigravity, and OpenCode shorten it in the log, and keep the whole of it in another file, which `past` doesn't search.
- **Some changed files are missing.** When a command changes a file without naming it, only the app can have noted that.
- **Codex's logs from before version 0.62 weren't tried.** That is November 2025. [docs/codex-logs.md](docs/codex-logs.md) lists the forms since then, and what the older ones can't tell. The oldest logs of Antigravity that were tried are from November 2026: see [docs/antigravity-logs.md](docs/antigravity-logs.md).
- **OpenCode's sessions from before version 1.2 are found only when a later version has taken them over.** That was February 2026. The forms of version 1 were tried only on sessions that five of its releases wrote for a test, and on made-up ones: see [docs/opencode-logs.md](docs/opencode-logs.md).
- **T3 Code's database says less than a log.** A refused command counts as failed there, unless Claude Code or Codex ran it, and a file that Claude Code or Antigravity created mostly counts as changed: see [docs/t3-code-logs.md](docs/t3-code-logs.md). The messages that T3 Code itself writes to an agent are left out. `past` knows them by [their words](docs/t3-code-messages.md), and a new version can have others.
- **What an agent asks another one in a command counts as yours.** When an agent runs `claude -p "…"`, the new session's first message looks as if you had typed it. The log doesn't say who ran the command, and T3 Code doesn't know the session.
- **Only these apps on this computer are searched.** For other agents that you don't run in T3 Code, look at the tools in the [comparison](docs/comparison.md).
- **A line or message of more than 16 MiB is skipped,** with a note.

`past` looks for the logs in `~/.claude`, `~/.codex`, and `~/.gemini`, or where `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, and `GEMINI_HOME` point. OpenCode's databases are in `~/.local/share/opencode`, or where `XDG_DATA_HOME` and `OPENCODE_DB` say. T3 Code's database, and the sessions of Antigravity that it ran, are in `~/.t3` or where `T3CODE_HOME` points.

## Reading the logs

`past` reads the logs afresh each time, on up to 8 processor cores, and holds a small part of them in memory. Searching 1.8 GB of logs for a word took about 0.6 seconds and 20 MB of memory on a busy computer. It picks out the lines that can match before it reads them as JSON, and it unpacks the logs that Codex has packed.

OpenCode and T3 Code keep their sessions in a database, and Antigravity their folders. `past` reads these while the app writes to them, without a lock and without changing a byte: [docs/sqlite.md](docs/sqlite.md) says how. T3 Code's can be large, and a search then takes 0.3 to 1.2 seconds longer: at most 0.3 with 3 GB of it on a computer with nothing else to do, and up to 1.2 on a busy laptop. The first search takes 1 to 8 seconds longer, because the database has to come from the disk. The aim is half a second at most, and `ran` and `touched` miss it with a large database: [docs/measurements.md](docs/measurements.md) has the times. `--since 30d` is quicker, because it leaves out the threads that haven't changed since.

The apps may change their formats. When a line that may have your text is a record of a type that `past` doesn't know, or has a part of such a type, `past` names that line instead of leaving it out silently. New tools of Claude Code, Antigravity, and OpenCode aren't named, and neither are new attachments of Claude Code or new types of entries in T3 Code, because there are many and they seldom hold a message, a shell command, or a file. If one of them does, `past` misses it without a note.

[docs/measurements.md](docs/measurements.md) has the times, the memory, and how the answers were checked. [docs/comparison.md](docs/comparison.md) compares `past` with eight other tools and with `rg`.

## Build it yourself

You need [Bun](https://bun.sh). It downloads the Blood compiler and [Zig](https://ziglang.org), which links the program, and checks both against pinned checksums.

```bash
git clone https://github.com/MaxFabian25/past-sessions
cd past-sessions
bun install
bun run build   # writes dist/past
bun run test
```

Linux also needs a C compiler such as `gcc` for the tests, and `xz`. A Mac needs Xcode's command line tools.

## Licence

[MIT](LICENSE). The program contains parts of Blood, whose licences are in [THIRD-PARTY-NOTICES](THIRD-PARTY-NOTICES).
