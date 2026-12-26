# The forms of T3 Code's threads

`past` reads these from version 0.2.0 on. [T3 Code](https://github.com/pingdotgg/t3code) runs other apps, such as Claude Code and Codex, and most of them write their usual logs. It also keeps what happened in its own SQLite database. [sqlite.md](sqlite.md) says how `past` reads that one.

So the same message can be in two places, and `past` finds it once:

- **When the app has a log of it,** the match comes from the log. It also has the title of the thread, and the address that opens the thread in T3 Code.
- **When no log has it,** it comes from T3 Code's database. That is so when a log was deleted or never written, and for apps whose logs `past` doesn't know, such as Cursor.

The forms below come from T3 Code's public source, read at `v0.1.18-nightly.20261225.6787`, and from the databases of two computers. `scripts/record-threads.ts` looks at real rows and notes in `tests/t3-forms.json` which names of fields the made-up rows of the tests share with them. The tests name every form that no real row had.

## How much only T3 Code has

Counted on 25 December 2026, on the computers of one person who works with T3 Code every day:

| Computer | Threads | No log has them | A log has a part | Logs have all of it |
| -------- | ------- | --------------- | ---------------- | ------------------- |
| PC       | 10,959  | 8,327 (76 %)    | 253 (2 %)        | 2,379 (22 %)        |
| Laptop   | 2,849   | 1,064 (37 %)    | 34 (1 %)         | 1,751 (62 %)        |

Of the 8,327 on the PC, 3,331 ran in Claude Code and 2,829 in Codex. Another 2,120 are subagents that an app started itself. The logs of these threads are gone. On the PC, a program of that person moves each log away after a day without use, and 1,052 of the laptop's 1,064 are threads of Codex. On a computer that keeps its logs, the share is smaller.

## Where it is

The database is `~/.t3/userdata/statev2.sqlite`, or in the folder that `T3CODE_HOME` names. The file `environment-id` beside it has the name of the computer that T3 Code uses in addresses. A database `state.sqlite` is from T3 Code's first version. `past` doesn't read it.

T3 Code can give each account of an app a home folder of its own. `past` finds those of Antigravity, because they are below `~/.t3`. When you set another folder for Claude Code or Codex in T3 Code's settings, `past` doesn't look for logs there, and these threads come from the database.

The names of these tables start with `orchestration_v2_projection_`, apart from the last one:

| Table                 | What `past` takes from it                                                                                                               |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `threads`             | The ID, title, folder, time of the last change, whether it was deleted, and the thread whose agent started it (`lineage`)               |
| `provider_threads`    | The sessions of a thread: the app in `driver`, and the ID that the app gave the session in `nativeThreadRef.nativeId`                   |
| `run_attempts`        | Each start of an app for a message: the session that it ran in, `nativeThreadId`, and `startedAt`, which is empty when it never started |
| `turn_items`          | One row for each message, command, and other step, with its `type`, its place in the thread (`ordinal`), and all of it as JSON          |
| `subagents`           | The thread that T3 Code made for a subagent, and the ID of that subagent in the app                                                     |
| `projection_projects` | The folder of a project. A thread without a worktree of its own runs there                                                              |

T3 Code also keeps settings, sign-ins, and scheduled tasks in this database. `past` reads no other tables than these six. `tests/real-speakers.ts` also reads `messages`, the table that says which messages T3 Code wrote itself.

## What counts once

**A run belongs to a session.** A run is all that an app does for one message. `past` takes the session from `nativeThreadId`. Older versions of T3 Code didn't write that. Then it is the session that the thread has now, or none when the app never started. So when an app went on under a new ID since such a run, and the log of the old ID is gone while the new one has a log, `past` misses the messages of that run without a note.

- **When a session of a run has a log,** no entry of that run counts from the database.
- **Otherwise all of them count,** also when other runs of the same thread have a log.
- **An entry without a run** goes by the session that it names itself. Those that name none were written elsewhere, and the next paragraph is about them.

On the laptop, this was compared with the logs themselves. Every message of a run whose session had a log was in that log, or the log has a pointer to it, as below. That holds only since `past` counts what Claude tells you before it uses a tool. Newer models write it as a second block of thinking, and T3 Code shows it as a message.

**T3 Code takes messages over that were written elsewhere.** They name no run and no session, and the start of the entry's ID says which of three importers wrote them:

| Start of `turn_item_id`    | Where the messages come from                | Do they count from the database?                                                                               |
| -------------------------- | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `migration:v1:`            | The first version of T3 Code                | Yes, also when an app that has a log went on with the thread                                                   |
| `thread-import:v1:`        | A thread that you moved here from elsewhere | Yes, in the same way                                                                                           |
| `agent-session-import:v2:` | A session of an app on this computer        | Only when the log of that session is gone. The thread's ID ends with the session's, as in `import:APP:SESSION` |

When an app goes on with such a thread, it gets the old messages as history, and `past` doesn't count that (see [below](#who-wrote-a-message)). Two things can't be told from the database:

- **Which old logs belong to a thread of the first version.** An old table has at most the last session, and `past` doesn't read it, because it doesn't say which messages were in that session. So when such a log is still there, each of its messages is found twice.
- **Who sent a message in a moved thread.** One from another agent counts as yours there.

**A long message from the agent of another thread** isn't in Codex's log. Since 18 December 2026, T3 Code writes only a pointer there: `Read the message with t3_thread_read {"threadId":…,"itemId":…}`. `past` takes the text from the entry with that ID and shows it at the pointer's line in the log. When T3 Code doesn't have the entry any more, a note names that line.

**A run can be in two sessions.** When one app can't go on, T3 Code starts another one for the rest of the same run, and `run_attempts` has a row for each. The entries say in `provider_thread_id` which of the two they are from. So `past` takes the part whose log is there from the log, and the other one from the database.

**An app can go on under a new ID,** for example when it shortens a long session. T3 Code then has the new ID in `provider_threads`, and the older ones only in `run_attempts`. The logs of both belong to the thread.

**A log of a subagent** belongs to the thread that T3 Code made for it. For Claude Code, the IDs in `subagents` say which one. For the others, `past` takes such a thread as one that has a log when the thread above it has one.

## What the results show

- **`app`** is the app that ran, such as `claude` or `cursor`, wherever the match comes from. When several ran in a thread, it is the last one of those without a log. So `--app claude` leaves out what Claude Code said in a thread where Cursor ran after it, when neither has a log.
- **`thread`** is T3 Code's ID of the thread, and **`link`** is the address `https://app.t3.codes/threads/COMPUTER/THREAD`. It opens in the app and in the browser.
- **`session`** is the ID of the session when there is a log, and otherwise that of the thread. `past show` takes both.
- **`line`** is T3 Code's own number for the entry in its thread. T3 Code deletes old entries, and the numbers of the others stay.
- **`parent`** is the thread whose agent started this one. All threads that it started count as one session with it, as the subagents of an app do.
- **`--app t3`** keeps all sessions that ran in T3 Code, and `--app codex` those of Codex, inside and outside T3 Code.

A deleted thread is left out, and the log of its app is still found. Archived threads are searched like others. After someone took a message back in T3 Code, it still counts, as in the logs of the apps.

## Entries

| `type`               | What it holds                                                                                                             | What `past` makes of it                                                                                                     |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `user_message`       | A message to the agent, with who wrote it in `createdBy`                                                                  | See the next section                                                                                                        |
| `assistant_message`  | What the agent said                                                                                                       | A message of the agent                                                                                                      |
| `proposed_plan`      | A plan of the agent                                                                                                       | A message of the agent                                                                                                      |
| `user_input_request` | Questions of the agent, and the answers                                                                                   | A message of the agent, and one of yours, or of the `lead agent` that answered for you                                      |
| `command_execution`  | A command, how it ended, and what it printed                                                                              | A command                                                                                                                   |
| `file_change`        | A file that the agent changed, or several in `changes`                                                                    | Files                                                                                                                       |
| `dynamic_tool`       | Another tool. Those that read a file are called `read`, `read_file`, `view`, or `view_image`, in capital or small letters | A file that was read, and otherwise nothing                                                                                 |
| `subagent`           | A task for another agent, and its result                                                                                  | Nothing, because that agent has a thread of its own. Both count as messages of the agent when it worked on another computer |

`reasoning`, `checkpoint`, `notification`, and the others are left out, and so are types that come later: `past` doesn't name them.

**How a command ended:**

| `status`                   | What else                | Shown as           |
| -------------------------- | ------------------------ | ------------------ |
| `completed`                | `exitCode`, or nothing   | `ok` or `exit N`   |
| `completed`                | `outputIndicatesFailure` | `failed`           |
| `failed`                   | `exitCode`, or nothing   | `exit N`, `failed` |
| `failed`                   | `toolNonExecutionKind`   | `refused`          |
| `cancelled`, `interrupted` |                          | `ended`            |
| `running`                  |                          | `no end`           |

T3 Code writes `toolNonExecutionKind` for Claude Code and Codex only. A command that you refused in another app is shown as `failed`. For Claude Code, the exit status is mostly missing.

**What happened to a file** has the word of the app. `create`, `add`, and `added` are a new file, `delete` and `deleted` one that is gone, and every other word is a change. With an `oldPath`, the file has a new name: that is a change of the old one and a new file. Most rows of Claude Code and Antigravity have no word at all, so a file that they created is shown as changed.

**T3 Code deletes what it doesn't need any more:**

- **Commands, changed files, and other tools** of a thread that nobody used for 30 days, and those of a thread that an agent started after 2 days. Messages and failed commands stay.
- **Outputs of more than 4 KB** from before the app shortened its session, 2 days after that. The command stays.
- **The middle of every text of more than 128 KB** in a command or another tool.

## Who wrote a message

T3 Code sends messages to the agent too, for example when a task that the agent gave another one has ended. Nobody said these, so they are left out.

| In the database                                                | Shown as     |
| -------------------------------------------------------------- | ------------ |
| `createdBy` is `user`, or the message has a `scheduledTaskId`  | `you`        |
| `createdBy` is `agent`, and `creationSource` is `server`       | nothing      |
| `idleCompaction` is there: T3 Code shortens a waiting session  | nothing      |
| `text` is `Continue where you left off.`, which a button sends | nothing      |
| Any other                                                      | `lead agent` |

What you quoted from the agent is in `text` as a link, and `past` shows the words in its place. Your comments on a change or on a page are in `context`, and stand below the message.

**The log of an app has all of these as messages of the person,** so there `past` goes by the words that T3 Code puts around them or writes itself. [t3-code-messages.md](t3-code-messages.md) lists all of them. These are the most frequent:

- **`[T3 Code: … sent this message, not the user.]`** on the first line: another agent wrote it. It is shown as `lead agent`, without that line.
- **`[T3 Code: … sent this prompt, not the user typing in this chat.]`:** you had T3 Code send it at a time that you set. It is shown as yours.
- **Notes about what T3 Code did or saw,** such as `Delegated task finished.`, `Update on pull request #7 (…), which T3 Code is watching for you:`, or `Note: the T3 server restarted, and …`: left out, and your own text below such a note stays.
- **`Continue where you left off.`:** T3 Code sends this when a usage limit ends, and when you press the button to go on. It is left out, also when you typed exactly that.
- **No mark at all:** `past` asks T3 Code's database who wrote the message, and shows it as `lead agent` when an agent did. T3 Code's own `/compact`, which it sends to a session that waits, is left out that way, and yours isn't. When the database can't answer, a note says that `past` can't tell who wrote some messages in this log, and these count as yours.
- **The history of the thread,** from `Context handoff (` on, when another app goes on with it: left out, because each of these messages counts where it was said. The same goes for what happened beside a side chat, and for the answer of a scheduled run.
- **Its instructions for the agent,** between `<t3_code_instructions>` tags or in a last paragraph that starts with `<runtime_info>`: left out.

**Your own text starts below the line `User message:`** when T3 Code wrote anything above it. An old message in the history can have such a line too, and so can yours. T3 Code says how many old messages there are, so `past` skips that many and takes the first such line after them. Nothing of yours is lost that way. Too much counts as yours in two rare cases:

- **The last old message has the line itself.** Then the rest of that message counts as yours.
- **An old message quotes a history,** with a paragraph that starts with `[Historical `. Then `past` stops too early, and what follows the next such line counts as yours.

**One message in the log can hold several,** for example one from an agent and then yours below `User message:`. Each counts with who wrote it, apart from two rare forms:

- **An agent's message below yours counts as yours,** with its line `[T3 Code: …]`. You can write any line yourself, so nothing tells where your words end. Codex can get such a message after a restart.
- **An agent's message that has the line `User message:` itself ends there.** The rest of it counts as yours.

These words can change with every version of T3 Code. A message with new ones is shown as yours, and `bun tests/real-speakers.ts` finds it.

## What is left out

- **Threads of the first version of T3 Code** whose messages it didn't take over.
- **Pictures and files** that you sent with a message.
- **Old messages of a deleted thread** that are left only in the history which another app got.
- **What an agent on another computer did.** Its thread is in the database there.
