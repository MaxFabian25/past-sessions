# The forms of Codex's logs

Codex has changed how it writes its logs many times. `past` reads those of version 0.62 (November 2025) and later. The forms below were read from Codex's [public source](https://github.com/openai/codex), not from old logs, because none of the logs that `past` was tried on is older than 0.167.

The source was read at 24 tags from `rust-v0.62.0` to `rust-v0.158.0`: 0.62, 0.75, 0.85, 0.98, 0.104, 0.110, 0.116, 0.122, 0.128, 0.130, 0.134 to 0.138, 0.142, 0.144, 0.146, 0.150, and 0.154 to 0.158. A range in the table names the first and the last of these tags that have the form. The rules for which events a log keeps, in `rollout/src/policy.rs`, were read for all 154 releases from 0.62 to 0.180.

| What                              | Versions       | Form in the log                                                                                                                                                                   |
| --------------------------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Messages                          | 0.62 to 0.157  | The events `user_message` and `agent_message`                                                                                                                                     |
|                                   | since 0.158    | Items: the event `item_completed` with a `UserMessage` or an `AgentMessage`. The first line has `"history_mode":"paginated"`                                                      |
| Commands                          | 0.62 to 0.157  | `function_call` with the name `shell`, `shell_command`, `exec_command`, or `container.exec`, and `function_call_output`                                                           |
|                                   | 0.62 to 0.130  | Also `local_shell_call`                                                                                                                                                           |
|                                   | 0.116 to 0.157 | Also inside a script: `custom_tool_call` with the name `exec`. The newer models use nothing else since 0.144                                                                      |
|                                   | since 0.158    | The item `CommandExecution`                                                                                                                                                       |
| How a command ended               | 0.62 to 0.130  | `{"output":"…","metadata":{"exit_code":0}}`                                                                                                                                       |
|                                   | 0.62 to 0.157  | `Exit code: 0`, or `Process exited with code 0`, above a line with `Output:`                                                                                                      |
|                                   | since 0.158    | `exit_code` and `status` in the item                                                                                                                                              |
| A command that was refused        | 0.62 to 0.157  | The reason in place of an end, such as `exec command rejected by user` or `… rejected: blocked by policy`. `exec_command` puts it into `CreateProcess { message: "Rejected(…)" }` |
|                                   | since 0.158    | The status `declined` in the item, and the exit status -1                                                                                                                         |
| Commands that a person ran by `!` | 0.62 to 0.157  | A message to the model that starts with `<user_shell_command>`                                                                                                                    |
|                                   | since 0.158    | The item `CommandExecution`                                                                                                                                                       |
| Changed files                     | 0.62 to 0.128  | Only the patch: `custom_tool_call` or `function_call` with the name `apply_patch`. Its paths start at the `cwd` of `turn_context`                                                 |
|                                   | 0.130 to 0.157 | Also the event `patch_apply_end`, with whole paths. `past` counts the two once                                                                                                    |
|                                   | since 0.158    | The item `FileChange`                                                                                                                                                             |
| Pictures the agent looked at      | 0.62 to 0.157  | `function_call` with the name `view_image`. Its output is the text `attached local image path` until 0.104, and then the picture                                                  |
|                                   | since 0.158    | The item `ImageView`, with the path as a URL                                                                                                                                      |
| The session of a subagent         | 0.98 to 0.136  | `source.subagent.thread_spawn.parent_thread_id` in the first line                                                                                                                 |
|                                   | since 0.137    | Also `parent_thread_id` there                                                                                                                                                     |

[tests/made-up-logs.ts](../tests/made-up-logs.ts) writes a log in the form of 0.62, 0.98, 0.110, 0.128, 0.130, 0.137, 0.144, and 0.180. Together they have every row of the table, apart from `container.exec`, which a test in [src/entries_tests.blood](../src/entries_tests.blood) covers. `bun run test` reads the same story from each of the eight in "the forms that Codex's logs had, by the version that wrote them", and compares the program with the second reader on random logs of all eight.

## What an older log can't tell

- **Scripts, until 0.157.** A log has the script and not the commands that it ran. `past ran` shows the whole script, and `ended` when the log doesn't say how its commands went.
- **Patches inside a script, from 0.116 to 0.128.** `past touched` doesn't find these files, because the log has no event for them. From 0.130 on, the event `patch_apply_end` names them.
- **Copies in subagents and continued sessions, until 0.157.** Their logs can start with the lines of the session before, and nothing marks where those end. `past` finds such a line in both logs.
- **The text of a review, in 0.62.** It stands in the event that ends the review, and `past said` doesn't look there. From 0.75 on, Codex writes it as a message too.
- **Patches through a shell command.** `past touched` shows the file as `in a command`.
