# The forms of OpenCode's sessions

`past` reads these from version 0.2.0 on. OpenCode has no log files. It keeps its sessions in a SQLite database, and [sqlite.md](sqlite.md) says how `past` reads that. The forms below come from OpenCode's [public source](https://github.com/anomalyco/opencode), read at 1.2.0, 1.19.6, 2.0.0, 2.2.7, 2.3.2, 2.5.1, and at its newest state of 24 December 2026. They were then compared with the real databases of three computers, which hold 143 sessions of the versions 2.0.30 to 2.6.6, by counting the names of tables, fields, types, and tools.

## Where they are

The databases are in `~/.local/share/opencode`, also on a Mac, or in the folder `opencode` below `XDG_DATA_HOME`. The usual one is `opencode.db`. Versions that people try before a release write their own, such as `opencode-pr-12.db`, and `past` reads those too. When `OPENCODE_DB` names a database, `past` reads that one only. T3 Code starts the OpenCode that is installed, so its sessions are in the same place.

Before version 1.2, of February 2026, OpenCode had a folder of small files, `storage`. Later versions take the sessions from there into the database. `past` doesn't read that folder.

## Tables

| Table                        | Rows on the PC | What `past` takes from it                                                                              |
| ---------------------------- | -------------- | ------------------------------------------------------------------------------------------------------ |
| `session_v2`                 | 121            | The ID, title, folder, time of the last change, the parent, and the session that this one goes on from |
| `session_message`            | 6,697          | One row for each message, in the order of `seq`, with its `type`, time, and `data` as JSON             |
| `session_part`               | 173            | The parts of a message of the agent, in the order of `ordinal`. Newer versions keep them here          |
| `session`, `message`, `part` | none           | The same from version 1, for people who haven't moved to version 2                                     |

Version 2 copies the sessions of version 1 into its own tables and keeps the old ones. A session that is in both is read from the new ones.

**The number of a message is its place in the session,** and `past` shows it where a log has the number of a line. When someone takes messages back, the ones after them move up.

A session is as new as its last message. The app notes a time for the session, too, but in all but one of the 143 a last message is a little newer.

The other 31 tables are left out:

- **`session_inbox`** holds messages that wait until the agent is ready. They become rows of `session_message` then.
- **`event`** and **`event_sequence`** note changes for other computers, and **`job`** and **`automation`** what the app still has to do. What comes of that is a message.
- **`instruction_*`** hold what the app tells every agent, and **`blob*`** and **`session_asset`** pictures.
- **`credential`**, **`env_secret`**, **`account*`**, and **`control_account`** hold keys. `past` never looks at them.
- **`codemode_repl*`** keep what a program of `execute` had in memory, and **`artifact`** what agents published.
- The rest are settings, projects, and lists that the app makes from the tables above.

## Messages

| `type`                                                  | What it holds                                                                          | What `past` makes of it                                       |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `user`                                                  | What the person typed, in `text`                                                       | A message of yours, or of the lead agent as described below   |
| `assistant`                                             | The agent's text, thinking, and tools, in `content` or in `session_part`               | A message for each text, commands, and files                  |
| `shell`                                                 | A command that the person ran with `!`, with its `exit`, `status`, and `output.output` | A command                                                     |
| `synthetic`                                             | What the app tells the agent, such as how a command in the background ended            | The end of that command, and otherwise nothing                |
| `system`, `skill`                                       | Instructions for the agent                                                             | Nothing                                                       |
| `compaction`                                            | A summary of what came before                                                          | Nothing                                                       |
| `idle`                                                  | That the agent has stopped, and an error of the app or its model                       | Nothing                                                       |
| `agent-switched`, `model-switched`, `location-switched` | Another agent, model, or folder                                                        | Nothing. The session is found by the folder that it is in now |

**Another agent wrote it** when the message is in a session that has a parent, or when its `metadata` has a `sessionOrigin`. Then it is shown as `lead agent`. The first message of a subagent starts with the app's own line `You are a subagent spawned by another session.`, which `past` shows as it is.

**An agent's report to the agent that started it** is found once, in the subagent's session. The parent has a copy in a `synthetic` message, which is left out. The same is true for a message that an agent sends to another session. When someone has deleted the subagent's session, `past` doesn't find its report, although the copy is still there.

**A session can go on from another one** as a copy of its messages. The ID of a copy ends with `_` and the message's `seq`. `past` leaves the copies out as long as the first session is there, as it does for Claude Code.

A message of version 1 has its `role` in the data, `user` or `assistant`, and everything else in the table `part`. `past` puts the texts of a message of yours together, and leaves out those that are marked `synthetic` or `ignored`, because the app wrote them. A command that you ran with `!` is a tool of the agent there.

## Parts

| `type`                                                                                                         | What `past` makes of it                               |
| -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `text`                                                                                                         | A message of the agent                                |
| `tool`                                                                                                         | A command, files, or a question, as in the next table |
| `reasoning`                                                                                                    | Nothing. Thinking is left out                         |
| Version 1: `file`, `agent`, `subtask`, `retry`, `step-start`, `step-finish`, `snapshot`, `patch`, `compaction` | Nothing                                               |

`past` names a line that has a message or a part of another type.

## Tools

A tool and its result are in one place: `state.input`, `state.status`, and `state.metadata`. The name is in `name`, and in `tool` in version 1. Its time is when it ran, `time.ran`, or else `time.created`, and in version 1 `state.time.start`.

| Tool                                | Used on the three computers | Argument                         | What `past` makes of it                                                                |
| ----------------------------------- | --------------------------- | -------------------------------- | -------------------------------------------------------------------------------------- |
| `shell`, in version 1 also `bash`   | 4,261                       | `command`                        | A command                                                                              |
| `read`                              | 1,405                       | `path`                           | A file that was read                                                                   |
| `edit`                              | 641                         | `path`                           | A file that was changed, or created when `metadata.files` says `added`                 |
| `write`                             | 317                         | `path`                           | A file that was created, or changed as the next list says                              |
| `patch`, in version 1 `apply_patch` | 100                         | `patchText`                      | The files in `metadata.files`, or else those in the patch                              |
| `question`                          | 72                          | `questions[]` with their options | A message of the agent, and your answers from `metadata.answers`                       |
| `execute`                           | 395                         | `code`                           | The commands and files of the tools that the program called, from `metadata.toolCalls` |

- **Files count when `status` is `completed`.** Version 1 calls the path `filePath`. A path can start at the session's folder.
- **`write` replaced a file that was there** when `metadata.files` says `modified`, when `metadata.exists` is `true`, as in version 1, or when the first text in `state.content` starts with `Wrote`, as in version 2 up to 2.6.7.
- **A renamed file** has `movePath` in version 1, and is two files, one deleted and one added, in version 2.
- **`execute` runs a program that the agent wrote.** The program itself is left out. OpenCode notes each call with its name, input, and status, and shortens long inputs. A call that `Bun.file`, `Bun.write`, or a file's `unlink` made is noted as `read`, `write`, or `Bun` with `"method":"unlink"`, which is a deleted file.

`subagent`, `skill`, `grep`, `glob`, `webfetch`, `websearch`, `cd`, `todowrite`, and the tools of plugins and MCP servers are left out, and `past` doesn't name them.

## How a command ended

| `status` of the tool   | What else is there                                            | Shown as                     |
| ---------------------- | ------------------------------------------------------------- | ---------------------------- |
| `completed`            | `metadata.exit`                                               | `ok` or `exit N`             |
| `completed`            | `metadata.signal`, `timeout`, or `killed`, and no `exit`      | `failed`                     |
| `completed`            | `metadata.status` is `running`                                | The end from a later message |
| `completed`            | None of these, as in some calls of `execute` and in version 1 | `ended`                      |
| `error`                | `metadata.interrupted`, or `error.type` is `aborted`          | `ended`                      |
| `error`                | `The user declined this tool call`                            | `refused`                    |
| `error`                | Any other error                                               | `refused`                    |
| `error`, in `execute`  | No reason is noted there                                      | `failed`                     |
| `running`, `streaming` |                                                               | `no end`                     |

Any other error means `refused`, because a command that ran always has its exit status, its signal, or the time limit that stopped it. The errors that are left come from you, a rule, a hook, or the app, before the command started. Version 1 has the error as a text. There, `Tool execution aborted` means that the command was stopped, and one that ran too long has a note about that at the end of its output.

**A command that takes longer than its time limit goes on in the background,** and so does one that the agent started that way. When it ends, the app writes a `synthetic` message whose `metadata` has the same `shellID`, with the `exit`, `signal`, or `timeout`, and `state` as `completed`, `error`, or `cancelled`. `past` shows that end beside the command. The output stands in its text, between a first line with the command and a last line with a closing tag. When the command failed, the last paragraph of that is the app's: it starts with `Exit code: `, `Command timed out `, `Command exited with code `, `Command cancelled`, or `Command was killed`. `past` takes it away, as it does with `(no output)`.

A command of yours has `status` as `exited`, `running`, `timeout`, or `killed`.
