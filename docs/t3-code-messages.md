# What T3 Code itself writes to an agent

T3 Code sends an agent messages of its own, and puts words around yours. The log of the app has all of this as messages of the person. So `past` knows T3 Code's words, and this page lists them: every place in T3 Code's public source that sends a message or adds to one, read at `v0.1.18-nightly.20261225.6787` on 25 December 2026. [t3-code-logs.md](t3-code-logs.md) has the rest about T3 Code.

The column _Before_ says whom `past` showed until this list was made. Where the two columns differ, T3 Code's words counted as yours by mistake.

## Whole messages

`…` stands for a name, an ID, or a reason.

| When T3 Code sends it                                              | How it starts                                                                                         | Before       | Now          |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- | ------------ | ------------ |
| A task that the agent gave another one has ended                   | `Delegated task finished. Read the result with task_status …`                                         | nobody       | nobody       |
| Several of them have                                               | `Delegated tasks finished. Call task_status once per taskId in …`                                     | nobody       | nobody       |
| The same, until 18 December 2026                                   | `Delegated task … reached a terminal state`, `Delegated task "…" [completed]`                         | nobody       | nobody       |
| The agent of such a task has a question                            | `Delegated task … asked a question and is still working`, `Delegated task … is blocked on a question` | nobody       | nobody       |
| A usage limit has ended, or you pressed the button to go on        | `Continue where you left off.`                                                                        | nobody       | nobody       |
| T3 Code or the app started again in the middle of a turn           | `Continue where you left off. Your last turn was cut short, …`                                        | nobody       | nobody       |
| Claude Code goes on with a turn that was cut off                   | `Continue from where you left off.`                                                                   | you          | nobody       |
| A session waits, and gets shorter before it gets expensive         | `/compact`                                                                                            | you          | nobody       |
| You come back to such a session                                    | `/compact`                                                                                            | you          | nobody       |
| A copy of a long session gets shorter, while the session goes on   | `/compact`                                                                                            | you          | nobody       |
| Something happened in a pull request that the agent watches        | `Update on pull request #… (…), which T3 Code is watching for you:`                                   | you          | nobody       |
| That one was merged or closed                                      | `Pull request #… (…) …, so T3 Code stopped watching it.`                                              | you          | nobody       |
| T3 Code can't read it any more                                     | `T3 Code stopped watching pull request #… (…) because …`                                              | you          | nobody       |
| A thread that the agent started has ended                          | `The thread you launched, …, ended: …`                                                                | nobody       | nobody       |
| A message to another thread may be lost                            | `Your steer to thread … may not have been delivered: …`                                               | nobody       | nobody       |
| You let the thread move to another computer, and that failed       | `The user accepted moving this thread to …, but the move failed: …`                                   | nobody       | nobody       |
| The thread has moved to another worktree                           | `Handoff succeeded. You're in the new worktree. …`                                                    | nobody       | nobody       |
| You linked another computer because the agent asked                | `The user linked … with … access. Pass environmentId …`                                               | you          | nobody       |
| That failed                                                        | `Linking … failed: … Call t3_environment_link again if the user still wants it.`                      | you          | nobody       |
| You didn't want to                                                 | `The user declined to link ….`                                                                        | you          | nobody       |
| A command that Codex had in the background has ended               | `Background command completed: …`, `Background command completed (exit …): …`                         | you          | nobody       |
| So has a subagent of Codex, with its title or else all of its task | `Subagent completed: …`, `Subagent failed: …`, on one line or several                                 | you          | nobody       |
| Other work in the background has                                   | `Background task completed.`                                                                          | you          | nobody       |
| You sent files without a word                                      | `[User attached one or more files without additional text. …]`                                        | you          | nobody       |
| The agent of another thread writes                                 | `[T3 Code: the agent in T3 thread … sent this message, not the user.]`                                | `lead agent` | `lead agent` |
| Someone writes through T3 Code's tools                             | `[T3 Code: this message came through T3 Code's tools, not from the user typing in this chat.]`        | `lead agent` | `lead agent` |
| The agent of another thread writes a long message to one in Codex  | `Read the message with t3_thread_read …`                                                              | `lead agent` | `lead agent` |
| It writes one that starts with a slash or a word such as `$deploy` | Nothing                                                                                               | you          | `lead agent` |
| It wrote one until 19 November 2026                                | Nothing                                                                                               | you          | `lead agent` |
| A step of a workflow starts                                        | Nothing                                                                                               | you          | `lead agent` |
| The time that you set for a message has come                       | `[T3 Code: scheduled task … sent this prompt, not the user typing in this chat.]`                     | you          | you          |
| You send what a guest of the thread wrote                          | `Message from guest …, sent by the owner:`                                                            | you          | you          |
| You pressed the button below a plan, in an older version           | `PLEASE IMPLEMENT THIS PLAN:`                                                                         | you          | you          |
| You answer a question for which the agent didn't wait              | The question, and your answer below it                                                                | you          | you          |

**When the log doesn't say who wrote a message, `past` asks T3 Code's database.** It looks in the thread for an entry with the same text. When there are several, the last one before the time of the line counts, or else the first one after it, and yours when several have the same time. An entry has the writer in `createdBy`, so an agent's message is shown as `lead agent` also without a line above it. A message without such an entry stays yours, and so does each one when the thread or the database isn't there. The notes in this table have no entry of that type, so `past` needs their words. When you wrote the same words yourself, the thread has an entry for them, and they are yours. Only `Continue where you left off.` never is, because the button sends that in your name.

**When the database is there and can't answer,** `past` goes by the words alone, and a message of an agent can then count as yours. The note depends on what can't be read. When it is the thread, there is one for each log: `can't tell who wrote some messages in …`. When it is the whole file, so that `past` can't even list the threads, there is only the note `can't read …/statev2.sqlite: …`, and the logs have no threads in the results.

**Your answer to a question for which the agent didn't wait** is in the database twice, and [counts once](t3-code-logs.md#copies-of-a-session).

**A `/compact` that you typed is yours.** The log of Claude Code has the same line for it as for T3 Code's own. The last `/compact` in the thread before that line says who sent it, and without one it was T3 Code. When the thread or the database isn't there, nothing tells the two apart, and the line stays yours.

**T3 Code doesn't note the one that it sends to a copy.** It copies a long session, gives the copy the title `T3 Code (background compaction)`, and sends `/compact` once. Then the thread goes on in the copy, or the copy stays behind and no thread has its ID. So `past` goes by the title: when that is the last one above the line, the first `/compact` below it is T3 Code's. The thread gives the copy its own title before you can write in it.

**A copy has the messages of the first session, too,** and may be in another thread, or in none. Each copied line names the session just before the copy (`forkedFrom`). So `past` asks the thread of that session who wrote it, and the others that [can have it](t3-code-logs.md#copies-of-a-session), because a copy of a copy also has the messages of the sessions before that. The entry with the same words that is nearest before the line counts, in whichever of these threads it is.

**In a terminal, everything typed is yours.** Claude Code notes in each line which program ran it, and `past` looks for T3 Code's words only when it wasn't a terminal. For the other apps, `past` doesn't look for that, so one of these messages is left out there, too, when you typed it yourself and no thread has it. Codex does note it once at the start of its log (`originator` in `session_meta`, which is `T3 Code` for a session of T3 Code). Antigravity and OpenCode don't. All of the wording above has to be in its first line. When an agent has a subagent, the same words from it to the subagent are shown as `lead agent`.

## Around a message

A command can stand in the middle of a message, as in `Look at the lagoon, then $review the nests`. Claude Code starts one only at the start of a text, so T3 Code sends all of the message and then the command alone. The log has them the other way round: a line with the command, and then one that is marked as the app's (`isMeta`), with `commandTextBlocks`. Its field `own` says how many of the texts are the message. `past` shows the message as T3 Code sent it and leaves out the line above. Before, it showed only the command, and the words before it were missing.

| What it is                                                       | How it starts                                                                                                                                                                     | Before   | Now          |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ------------ |
| Above: the old messages, when another app goes on with a thread  | `Context handoff (…`                                                                                                                                                              | left out | left out     |
| Above: what happened beside a side chat                          | `You are in a side chat beside the main thread. …`                                                                                                                                | left out | left out     |
| Above: what a restart or a stop ended                            | `Note: the T3 server restarted, and …`, `Note: the agent runtime process exited, and …`, `Note: Stop on this thread also stopped …`, `Note: T3 Code stopped your previous turn …` | left out | left out     |
| Above: that the last answer is from a scheduled run              | `The preceding assistant response in this thread came from a separate scheduled run.`                                                                                             | left out | left out     |
| Above: words from the apps of an MCP server                      | `<external_mcp_app_…`                                                                                                                                                             | yours    | left out     |
| Above: the line for the deepest thinking of Claude               | `Ultrathink:`                                                                                                                                                                     | yours    | left out     |
| Above: that Codex has a goal, which is your text                 | `This thread's goal is already set. Do not call create_goal. Start working on it now:`                                                                                            | yours    | left out     |
| Around it: instructions, for apps without another place for them | `<t3_code_instructions>`, `<t3_code_orchestration_instructions>`, `<user_request>`                                                                                                | left out | left out     |
| Below: where the app runs                                        | `<runtime_info>In case you're asked: you are running in T3 Code …`                                                                                                                | left out | left out     |
| Below: how a program wants the answer                            | `A program reads the result of this turn, not a person.`                                                                                                                          | yours    | left out     |
| Below: where an attached file is                                 | `[Attached image "…" is saved at: …]`, `[Attached file "…" is unavailable: …]`                                                                                                    | yours    | left out     |
| Below: a sound among several files, for an app that hears it     | `[Audio from …]`, with the path of a `.wav` or `.m4a` file                                                                                                                        | yours    | left out     |
| Below: what stood in a window that you took a picture of         | `Untrusted captured-window data follows as JSON. …`, `[Optional captured-window context was truncated …`                                                                          | yours    | left out     |
| Inside: where Claude finds a skill that it can't start itself    | `[The user invoked this skill. Follow the instructions at: …]`                                                                                                                    | yours    | left out     |
| Below: what you quoted from the agent                            | `<assistant_citations>`                                                                                                                                                           | a list   | in its place |
| Below: things that you attached, such as lines of a change       | `<t3_context version="1">`                                                                                                                                                        | yours    | yours        |

**What stands below counts only at the end of a message.** So you can quote such a block and write below it. Before, everything from the first words of `<runtime_info>` on was gone then.

**What you quoted** is a part of your message: the words of the agent, with your comment on the next line. T3 Code's own database has them in the address of a link, where a search couldn't find them. Of 5,525 messages on one computer, 694 have a quote. Comments on a change and on a page are found there, too.

## How to check the list

T3 Code's words change with its versions, and a new kind counts as yours until it is in this list. `bun tests/real-speakers.ts` finds it: for each message that `past` gives to you, it asks T3 Code's database who wrote it. One entry there explains one line only, so a message that T3 Code sends once more, without noting it, shows up as well. A message that `past` finds twice, or not at all, counts as a mistake, too. The script also reads the sessions that T3 Code ran and that no thread has.
