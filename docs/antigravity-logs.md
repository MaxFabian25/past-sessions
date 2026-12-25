# The forms of Antigravity's logs

`past` reads these logs from version 0.2.0 on. Antigravity has no public source, and nothing describes them. The forms below were read from 3,215 real sessions on three computers, by counting the names of fields, their types, and the app's own words. The oldest of these sessions is from November 2026. What an older version wrote wasn't tried.

## Where they are

| Session of                                             | Folder                                                         |
| ------------------------------------------------------ | -------------------------------------------------------------- |
| The app                                                | `~/.gemini/antigravity`                                        |
| Its command line version, `agy`                        | `~/.gemini/antigravity-cli`                                    |
| [T3 Code](https://github.com/pingdotgg/t3code) with it | `~/.t3/userdata/providers/antigravity/ACCOUNT/antigravity-acp` |

T3 Code starts Antigravity with `GEMINI_HOME` set to a folder of its own for each account. `past` reads every folder whose name starts with `antigravity` in all of these places.

| File, below that folder                                 | What `past` takes from it                      |
| ------------------------------------------------------- | ---------------------------------------------- |
| `brain/ID/.system_generated/logs/transcript_full.jsonl` | Everything that was said, ran, or changed      |
| `annotations/ID.pbtxt`                                  | The title, as `title:"…"`                      |
| `brain/ID/.system_generated/subagents/CHILD.json`       | That session `ID` started the subagent `CHILD` |
| `conversation_summaries.db`                             | The folder of each session                     |

That last file is a SQLite database, and [sqlite.md](sqlite.md) says how `past` reads it. Its table `conversation_summaries` has the folder in `workspace_uris`, as a list such as `["file:///home/ada/payments-api"]`. All but one of the 3,217 sessions on three computers were in it, and each of those had one folder. `--project` leaves out a session whose folder isn't known.

These are left out:

- **`transcript.jsonl`** has the same lines as `transcript_full.jsonl`, with long values cut and the arguments of tools as text.
- **`steps/N/output.txt`** and **`tasks/task-N.log`** hold the whole of a long output, which the log shortens in the middle.
- **`conversations/ID.db`** is a database for each session. It has the same steps as the log, in a binary form that nothing describes, and the same folder as `conversation_summaries.db`.

## Records

Each line is a step with a number, `step_index`, and a time in whole seconds, `created_at`.

| `type`             | What it holds                                                                                           | What `past` makes of it                     |
| ------------------ | ------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| `USER_INPUT`       | What the person typed, between `<USER_REQUEST>` and `</USER_REQUEST>`. The time and settings come below | A message of yours                          |
| `PLANNER_RESPONSE` | The agent's text in `content`, and the tools that it called in `tool_calls`. `thinking` is left out     | A message of the agent, commands, and files |
| `GENERIC`          | The result of one tool                                                                                  | How the command ended, or your answers      |
| `SYSTEM_MESSAGE`   | A message that the app passes on: from a command in the background, another agent, a timer, or the app  | See below                                   |
| `CHECKPOINT`       | A summary of what came before                                                                           | Nothing                                     |
| `ERROR_MESSAGE`    | An error of the app or its model                                                                        | Nothing                                     |

T3 Code puts its own instructions for the agent into the person's first message, and the person's text between `<user_request>` tags below them. `past` leaves the instructions out.

**A result has no ID of the call.** The result of the first tool in a message has the number after that message, the result of the second the next number, and so on. On one computer, 185,215 results show in their text which tool they come from, and 325 of them didn't fit the tool that this leads to. 317 of these belong to `schedule`, which runs another tool later, and the calls of the other 8 aren't in the log.

- **A number can come again.** Then a result belongs to the last call that had the number before it. An earlier call whose result hadn't come yet has no end. That happened to 3 calls on the three computers.
- **A first result can be only a state.** When its `status` is `RUNNING` or `WAITING` and its text doesn't say that the tool runs in the background, the result is in a later line with the same number. When none comes, the command is shown as `no end`.

**A message of the app** starts its text with `[Message] timestamp=… sender=… priority=… content=`. `past` reads two kinds:

- In a subagent's log, those whose sender is the session that started it hold the task, and what that session sent later. They are shown as `lead agent`.
- One whose sender is `ID/task-7` tells about a command that was left running, as the next section says.

**Agents write to each other with the tool `send_message`.** That is how a subagent reports what it found. `past` finds such a message in the log of the agent that sent it. The one that receives it has a copy in a `SYSTEM_MESSAGE`, which is left out, so a report is found once, in the subagent's log. Only what an agent sends to a subagent of its own is found in both logs: as `agent` in its own, and as `lead agent` in the subagent's.

- **`past` shows a message that couldn't be sent like the others,** because the agent said it all the same. The log has the error in the result of `send_message`.
- **When a subagent's log is gone, its report isn't found,** although the other agent still has the copy. None of the 177 subagents on the three computers had lost its log.

## Tools

| Tool           | Argument                         | What `past` makes of it                                                                                 |
| -------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `run_command`  | `CommandLine`                    | A command                                                                                               |
| `read_file`    | `Path`                           | A file that was read                                                                                    |
| `edit_file`    | `Path`                           | A file that was changed                                                                                 |
| `write_file`   | `Path`, `Append`                 | A file that was created, or changed when `Append` is `true`. The app says the same when it replaced one |
| `ask_question` | `questions[]` with their options | A message of the agent, and your answers from lines such as `A1: Small`                                 |
| `send_message` | `Message`, `Recipient`           | A message of the agent                                                                                  |

The paths are always whole ones. Other tools are left out, and `past` doesn't name them.

## How a command ended

| `status` of the result | Text                                                    | Shown as                               |
| ---------------------- | ------------------------------------------------------- | -------------------------------------- |
| `DONE`                 | `Command exited with code N.` and the output            | `ok` or `exit N`                       |
| `RUNNING`              | `Tool is running as a background task with task id: …`  | The end from a later message, as below |
| `ERROR`                | The field `error` says that a hook or a rule refused it | `refused`                              |
| `ERROR`                | Another error                                           | `failed`                               |
| `INVALID`              | The call itself was wrong                               | `refused`                              |
| `CANCELED`             | `Step was canceled`                                     | `ended`                                |

Lines with the time that a step began and ended come before the text, once or twice. When the output is long, a note about that stands there too. Newer versions also have the field `exit_code`.

**A command that takes longer than the agent wants to wait goes on in the background.** That is about one command in seven. When it ends, the app writes a message with `Task id "ID/task-7" finished with result:`, the exit status, and the output, or with `was canceled with result:`. `past` shows that end beside the command. Of 13,020 such commands, 12,585 had one, mostly a few lines later. The others are shown as `background`.
