# The forms of OpenCode's sessions

`past` reads these from version 0.2.0 on. OpenCode has no log files. It keeps its sessions in a SQLite database, and [sqlite.md](sqlite.md) says how `past` reads that. The forms below come from OpenCode's [public source](https://github.com/anomalyco/opencode), read at 0.6.10, 1.0.50, 1.0.150, 1.2.0, 1.19.6, 2.0.0, 2.2.7, 2.3.2, 2.5.1, 2.6.7, and at its newest state of 24 December 2026. They were then compared with the real databases of three computers, which hold 143 sessions of the versions 2.0.30 to 2.6.6, by counting the names of tables, fields, types, and tools.

Three files in `tests/` have rows that OpenCode itself wrote, in an empty home folder and with a stand-in for the model that calls each tool. The tests check what `past` finds in those rows, and that the made-up databases have the same forms.

| File                   | What wrote the rows                                                                                                                                            | Script                       |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| `opencode-rows.json`   | 1.19.6, then 2.6.7, which took the session over, and then 1.19.6 again                                                                                         | `scripts/record-opencode.ts` |
| `takeover-1.2.0.json`  | 0.6.10, 1.0.50, 1.0.150, and then 1.2.0, with a session for each state that one can be in. The same after 2.6.7 took them over and 1.2.0 imported two sessions | `scripts/record-takeover.ts` |
| `takeover-1.19.6.json` | The same from 1.19.6 and 2.6.7                                                                                                                                 | `scripts/record-takeover.ts` |

## Where they are

The databases are in `~/.local/share/opencode`, also on a Mac, or in the folder `opencode` below `XDG_DATA_HOME`. The usual one is `opencode.db`. Versions that people try before a release write their own, such as `opencode-pr-12.db` or `opencode-next.db`, and `past` reads those too. When `OPENCODE_DB` names a database, `past` reads that one only. T3 Code starts the OpenCode that is installed, so its sessions are in the same place.

Before version 1.2, of February 2026, OpenCode had a folder of small files, `storage`. Later versions take the sessions from there into the database. `past` doesn't read that folder.

## Tables

| Table                        | Rows on the PC | What `past` takes from it                                                                              |
| ---------------------------- | -------------- | ------------------------------------------------------------------------------------------------------ |
| `session_v2`                 | 121            | The ID, title, folder, time of the last change, the parent, and the session that this one goes on from |
| `session_message`            | 6,697          | One row for each message, in the order of `seq`, with its `type`, time, and `data` as JSON             |
| `session_part`               | 173            | The parts of a message of the agent, in the order of `ordinal`. Newer versions keep them here          |
| `session`, `message`, `part` | none           | The same from version 1, for people who haven't moved to version 2                                     |

**Version 2 takes the sessions of version 1 over** once: it writes them into its own tables in its own form, with the same IDs. It never changes or deletes a row of version 1, and version 1 still gets releases and uses the same database. So a session can be in both, and [the last section](#when-version-2-takes-a-session-over) says what `past` takes from where.

**The beta of version 2,** from May to August 2026, kept its messages in `session_message` beside the table `session` of version 1, and had no `session_v2`. `past` reads that form as well. Before June, that table had no `seq`, and the time of a message gives its place. A tool's `metadata` was called `structured` then, and what your own command printed was the text in `output` itself. This is read after the source of that time. There was no real database of the beta to compare it with.

**The same session in two databases** counts once. Version 2 takes the sessions of its beta over from `opencode-next.db` and leaves that database there. `past` reads the one that changed last. When the other one went on after that too, its matches are shown as well, and `past show` takes the newer one.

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

**A session can go on from another one** as a copy of its messages. A copy has the `seq` and the `time_created` of the message, and an ID that ends with `_` and that number. `past` leaves a copy out as long as the first session still has the message. When someone took it back there, the copy is all that is left, and is found. Two sessions that both go on from that one can each have such a copy then, and `past` shows both. Version 1 doesn't note which session a copy comes from. So what was said before the copy counts in both sessions there.

A message of version 1 has its `role` in the data, `user` or `assistant`, and everything else in the table `part`. `past` puts the texts of a message of yours together, and leaves out those that are marked `synthetic` or `ignored`, because the app wrote them. A command that you ran with `!` is a tool of the agent there. A message with `"summary": true` is the app's summary of what came before, and is left out as in version 2.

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

| Tool                                | Used on the three computers | Argument                         | What `past` makes of it                                                                                     |
| ----------------------------------- | --------------------------- | -------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `shell`, in version 1 also `bash`   | 4,261                       | `command`                        | A command                                                                                                   |
| `read`                              | 1,405                       | `path`                           | A file that was read                                                                                        |
| `edit`                              | 641                         | `path`                           | A file that was changed, or created when `metadata.files` says `added`                                      |
| `write`                             | 317                         | `path`                           | A file that was created, or changed as the next list says                                                   |
| `patch`, in version 1 `apply_patch` | 100                         | `patchText`                      | The files in `metadata.files` and the old names in the patch, or else all from there                        |
| `question`                          | 72                          | `questions[]` with their options | A message of the agent, and your answers from `metadata.answers`                                            |
| `execute`                           | 395                         | `code`                           | The commands and files of the tools that the program called, from `metadata.toolCalls` and `metadata.files` |

- **Files count when `status` is `completed`.** Version 1 calls the path `filePath`. A path can start at the session's folder.
- **`write` replaced a file that was there** when `metadata.files` says `modified`, when `metadata.exists` is `true`, as in version 1, or, without that field, when the first text in `state.content` starts with `Wrote`, as in version 2 up to 2.6.7. Version 1 always has that text, so its field comes first.
- **A renamed file** has `movePath` in version 1. In version 2, `metadata.files` has one entry for each part of the patch, in its order, and for a renamed file only the new name, as `modified`. The old name is in the patch itself, in the lines `*** Update File: OLD` and `*** Move to: NEW`. `past` shows the old file as changed and the new one as created, as for Codex.
- **`execute` runs a program that the agent wrote.** The program itself is left out. OpenCode notes each call in `metadata.toolCalls` with its name, input, and status, and shortens long inputs. A call doesn't say what it did to a file. Since version 2.5, `metadata.files` of the whole program says that for each change, in their order. So `past` takes the file from the call and what happened from the list, and what is in no call from the list alone. Without the list, a file that a program wrote counts as changed, because nothing says that it is new.
- **Bun's own functions in such a program** are noted as `write` for `Bun.write`, and as `read` for `Bun.file`, also when the program then deletes that file. The list has the deletion. People have to turn these functions on.
- **A program that goes on in the background** leaves only a `jobID` in its message, so `past` can't show what it ran or changed. People have to turn that on, too.

`subagent`, `skill`, `grep`, `glob`, `webfetch`, `websearch`, `cd`, `todowrite`, and the tools of plugins and MCP servers are left out, and `past` doesn't name them.

## How a command ended

| `status` of the tool   | What else is there                                            | Shown as                     |
| ---------------------- | ------------------------------------------------------------- | ---------------------------- |
| `completed`            | `metadata.exit`                                               | `ok` or `exit N`             |
| `completed`            | `metadata.signal`, `timeout`, or `killed`, and no `exit`      | `failed`                     |
| `completed`            | `metadata.status` is `running`                                | The end from a later message |
| `completed`            | None of these, as in some calls of `execute` and in version 1 | `ended`                      |
| `error`                | `metadata.interrupted`, or `error.type` is `aborted`          | `ended`                      |
| `error`                | `error.type` is `tool.interrupted`                            | `no end`                     |
| `error`                | `The user declined this tool call`                            | `refused`                    |
| `error`                | Any other error                                               | `refused`                    |
| `error`, in `execute`  | No reason is noted there                                      | `failed`                     |
| `running`, `streaming` |                                                               | `no end`                     |

Any other error means `refused`. A command that ran has its exit status, its signal, or the time limit that stopped it, or one of the three errors above it in the table. The errors that are left come from you, a rule, a hook, or the app, before the command started. `tool.interrupted` is what version 2 writes about a command of version 1 that had no end when it took the session over.

Version 1 has the error as a text. There, `Tool execution aborted` means that the command was stopped, or that the app ended while it was still waiting for your permission. One that ran too long has a note about that at the end of its output, and `past` takes that note away:

| Written by         | Note                                                                                                                                         |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 2025, up to 1.0.1x | `(Command timed out after 120000 ms)`, `(Command was aborted)`, or `(Output was truncated due to length limit)` as the last paragraphs       |
| Later ones         | `bash tool terminated command after exceeding timeout 120000 ms` or `User aborted the command` between `<bash_metadata>` and its closing tag |

Version 1.0.150 wrote `commmand` there. The tag was called `shell_metadata` and `metadata` at times, and the tool `shell`.

**A command that takes longer than its time limit goes on in the background,** and so does one that the agent started that way. When it ends, the app writes a `synthetic` message whose `metadata` has the same `shellID`, with the `exit`, `signal`, or `timeout`, and `state` as `completed`, `error`, or `cancelled`. `past` shows that end beside the command. The output stands in its text, between a first line with the command and a last line with a closing tag. When the command failed, the last paragraph of that is the app's. Newer versions say where the output ends: `metadata.outputLength` is its length in units of UTF-16. In older ones, up to 2.5.1, `past` knows the app's paragraph by its start: `Exit code: `, `Command timed out `, `Command exited with code `, `Command cancelled`, or `Command was killed`. It takes that away, as it does with `(no output)`. A command that printed such a paragraph itself loses it then.

**What you write when you refuse a call** is a message of yours, and also the output of the command. Version 2 has your words as the `message` of an error with the type `permission.rejected`, and version 1 after `The user rejected permission to use this specific tool call with the following feedback: `. Version 1.2.0 has `Error: ` before that. A rule has the same type in version 2. Its message starts with `Permission denied: `, unless whoever wrote the rule gave it a reason of its own. Such a reason can't be told apart from your words.

A command of yours has `status` as `exited`, `running`, `timeout`, or `killed`.

## When version 2 takes a session over

Version 2 goes through the sessions of version 1 when it starts, from the last ID down. In the table `kv`, the row `migration.v1-v2` has the time when it began, and in its `value` how far it has come. The code is in [`v1-migration.bun.ts`](https://github.com/anomalyco/opencode/blob/v2.6.7/packages/core/src/database/v1-migration.bun.ts), read at 2.6.7.

**What version 2 writes can't hold all that was there,** and the rows of version 1 are still beside it. So `past` reads a message from its old row, and the new row says that it is still there, and where. The answers are then the same before and after. `tests/takeover.test.ts` compares them for each recorded session.

| In version 1                                                                | What version 2 writes                                                                          | What `past` shows, before and after     |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | --------------------------------------- |
| A message without `agent`, as the next paragraph says                       | Nothing                                                                                        | The message                             |
| Several texts in one message of yours                                       | One text, with a blank line between them                                                       | The same text                           |
| A file that you sent                                                        | `files`, or the paragraph `[Attachment unavailable after migration: NAME (TYPE)]` in your text | Your text without that                  |
| A text of the app in your message                                           | A `synthetic` message                                                                          | Nothing                                 |
| A command or tool that worked, or that failed                               | The same                                                                                       | The same                                |
| A result that the app marked as cleared, `time.compacted`                   | `[Old tool result content cleared]` in its place                                               | The whole result                        |
| A call that you or a rule refused                                           | An error of the type `tool.execution` with the old text                                        | `refused`, and your words               |
| A command that you stopped, or that was running when the app ended as usual | An error of the type `tool.execution` with the old text                                        | `ended`, with what it had printed       |
| A command that was running when the app was killed                          | An error of the type `tool.interrupted`, with what the app had noted                           | `no end`, with what it had printed      |
| A question that nobody had answered                                         | An error of the type `tool.interrupted`                                                        | The question                            |
| A summary of what came before                                               | A `compaction`, or nothing when the summary had failed                                         | Nothing                                 |
| A `/command` that a subagent carries out                                    | Nothing                                                                                        | What was said in the subagent's session |
| A message that you took back, and that version 1 hadn't deleted yet         | The message                                                                                    | The message                             |
| A copy of a session, and the session of a subagent                          | The same                                                                                       | The same                                |
| A tool that has another name now                                            | A `system` message that tells the agent                                                        | Nothing                                 |

**Messages of 2025 have no `agent`,** and version 2 skips each message without one. It only says so in the file that it writes for its developers. Your own messages have the field since the middle of November 2025, and the agent's since the middle of December. So a session from before that looks empty in version 2, and one that went on later lacks its beginning.

**A message that only version 1 has** counts when one of these is true. Otherwise someone took it back in version 2, which always deletes one message and all that come after it.

- Version 1 wrote it after the takeover began. Then someone went on with version 1, or brought the session from another computer with `opencode import`. Such messages keep their old times, and `time_updated` has the time of the import. That alone isn't enough, because an answer that was still going on at the takeover has a new `time_updated`, too. So the first part of the message has to be new as well.
- Version 2 still has a message that comes after it.
- It has no `agent`, and neither has any other one between it and the last message that version 2 still has.

**A session that only version 1 has** counts when version 2 hasn't come to it yet, or when it is newer than the takeover. The others are ones that someone deleted in version 2, or that version 1 imported later. Of these, `past` shows the messages that version 1 wrote after the takeover began. When there are none, the session was deleted, and is left out.

**This isn't the same after the takeover:**

- A command that version 1 was still running then has its end afterwards, because version 1 writes that into its own row.
- What someone deletes or takes back in version 2 is gone, although the old rows still have it.
- What someone deletes or takes back in version 1 after the takeover is still found, because version 2 still has it.
- The last messages of a session are missing when they do have an `agent` and version 2 couldn't read them for another reason. The rows don't tell them from messages that someone took back. No version wrote such messages in the recordings.
- Sessions from before version 0.6 never came into a database, and version 1.2.0 took the later files of 2025 over, but 1.19.6 doesn't do that any more.

**Someone can make the database smaller by hand,** because it has everything twice after the takeover. When a message has no parts any more, or a tool in it that ended has neither an output nor anything in `metadata`, whether these are empty or missing, `past` reads version 2's row in place of the old one. [A public script](https://github.com/Dhurzo/Opencode-Database-Purge-Scripts) empties the results of tools in that way.

**When the old rows are gone,** `past` has only what version 2 wrote. The messages without `agent` are lost then. Of a cleared result, `metadata.output` still has up to 30,000 letters, the first ones from 1.2.0 and the last ones from 1.19.6. When that is missing too, `past` says how many commands OpenCode has cleared. Version 2.6.7 never deletes the old rows itself.
