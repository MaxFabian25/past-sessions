# Measurements

Every number here comes from a run on 23 December 2026. The logs are those of one person who uses both apps for daily work, on three computers. Only counts, times, and sizes were printed.

## Right answers

`tests/oracle.ts` is a second reader of the same logs. It was written from the README, reads whole files, parses every line, and has no shortcuts. Both got the same questions.

| Logs                                                                          | Questions | Matches | Differences |
| ----------------------------------------------------------------------------- | --------- | ------- | ----------- |
| Made-up logs with random content, 41 sets                                     | 4,510     | 35,136  | 0           |
| Real logs on a Mac: 1,978 logs, 9,387 MB, from both apps                      | 13        | 475,931 | 0           |
| Real logs on a laptop with Linux: 1,134 logs, 2,316 MB, from both apps        | 13        | 104,193 | 0           |
| Real logs on a PC with Linux in WSL: 217 logs, 1,304 MB, all from Claude Code | 13        | 46,188  | 0           |

For the real logs, the number of matches was compared, and the newest 1,000 of each question one by one. Logs that had changed in the last ten minutes were left out.

An earlier version differed in 3 of 550 questions on random logs. It took a relative path such as `../srv/pool.ts` for the whole path `/srv/pool.ts`. That was corrected before these runs.

The random logs hold lines that were cut off, unknown records, old and new formats of Codex, packed logs, subagents, sessions that were continued as new ones, letters outside ASCII, and terminal codes. `bun run test` compares eight sets each time. `bun tests/real-logs.ts` does the same with the logs of your computer and prints counts only.

## Damaged logs

- **Random damage:** in 6,392 runs on logs with flipped, missing, repeated, and added bytes, the program always ended by itself, with one of its three exit statuses.
- **Memory errors:** a build with Clang's AddressSanitizer found none in 2,872 more runs. This matters because Blood's compiler accepts some programs that read or write memory they shouldn't.
- **Races between threads:** a build with ThreadSanitizer found none in 264 runs.

## Planted mistakes

MISTAKES

## Times

TIMES

## Other tools on the same logs

The same word on the PC's Claude Code logs, each tool in a sandbox without network. The other tools count matches in different ways, so only the times can be compared.

| Tool                  | First search          | Later searches | What it wrote |
| --------------------- | --------------------- | -------------- | ------------- |
| `past` 0.1.0          | 0.4 s                 | 0.3 s          | nothing       |
| search-sessions 0.3.1 | 1.4 s                 | 1.7 s          | nothing       |
| cass 0.12.0           | 202 s for its index   | 3.1 s          | 1,127 MB      |
| claude-history 0.1.83 | 17.6 s with its cache | 6.6 s          | 229 MB        |

Later searches are the median of seven. The PC was busy with other work, with a load of 36 to 64 on 22 threads. cass and claude-history also search in a screen of their own, which stays open and wasn't timed. Both can search by meaning, which `past` can't.

## Memory

`past` held 18 to 34 MB on the real logs of the two Linux computers, and 39 to 51 MB on the Mac with 9.4 GB. Its memory grows with the longest lines and not with the size of the logs. Each of the 8 workers holds one line at a time, and a line of more than 16 MiB is skipped. In the worst case that was tried, twelve logs with lines of 15 MB that all matched, it held 405 MB. The longest line in the real logs had 4.8 MB.
