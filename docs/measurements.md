# Measurements

Every number here comes from a run between 23 and 26 December 2026. The program changed on 24 December, after a review, and the answers, damaged logs, and times were then measured again. Two more reviews led to small changes on the same day, and [the two sections about them](#after-the-second-review) say what was run again for them. Antigravity came after that, then OpenCode, and then T3 Code. They have sections of their own: [with Antigravity](#with-antigravity), measured on 24 and 25 December, and [with OpenCode](#with-opencode) and [with T3 Code](#with-t3-code), both measured on 25 December. The logs are those of one person who uses these apps for daily work, on three computers. Only counts, times, and sizes were printed.

## Right answers

`tests/oracle.ts` is a second reader of the same logs. It was written from the README and from Codex's public source, reads whole files, parses every line, and has no shortcuts. Both got the same questions.

| Logs                                                                          | Questions | Matches | Differences |
| ----------------------------------------------------------------------------- | --------- | ------- | ----------- |
| Made-up logs with random content, 41 sets                                     | 7,291     | 69,818  | 0           |
| Real logs on a Mac: 2,031 logs, 9,815 MB, from both apps                      | 13        | 482,920 | 0           |
| Real logs on a laptop with Linux: 1,152 logs, 2,425 MB, from both apps        | 13        | 109,038 | 0           |
| Real logs on a PC with Linux in WSL: 248 logs, 1,312 MB, all from Claude Code | 13        | 48,954  | 0           |
| Phrases cut from the messages, commands, outputs, and paths in the Mac's logs | 40        | 658,220 | 0           |
| The same for the laptop's logs                                                | 78        | 100,495 | 0           |
| The same for the PC's logs                                                    | 88        | 71,361  | 0           |

For the real logs, the number of matches was compared, and the newest 1,000 of each question one by one. Logs that had changed in the last ten minutes were left out, or a copy was read.

About a third of the questions on random logs are phrases cut from what the second reader found, so that they cross line breaks and the places where the program joins two fields. The first version of the program had no such questions. A review then found that it missed phrases across two fields, such as the two words of `/review pool`.

The random logs hold lines that were cut off, unknown records, eight versions of Codex's format, packed logs, subagents, sessions that were continued as new ones, letters outside ASCII, and terminal codes. `bun run test` compares eight sets each time. `bun tests/real-logs.ts` does the same with the logs of your computer and prints counts only.

## The forms of Codex's logs

The real logs are newer than most of the forms that `past` reads. All 1,563 Codex logs on the Mac and the laptop have the newest form, with `"history_mode":"paginated"`:

| Version of Codex | Logs on the Mac | Logs on the laptop |
| ---------------- | --------------- | ------------------ |
| 0.167 to 0.176   | 0               | 97                 |
| 0.177            | 136             | 34                 |
| 0.178            | 19              | 26                 |
| 0.179            | 315             | 29                 |
| 0.180            | 797             | 110                |

The older forms, from 0.62 on, were read only from made-up logs. [codex-logs.md](codex-logs.md) lists them, and says which release of Codex's source each was taken from.

## Damaged logs

- **Random damage:** the program ran 3,575 times on logs with flipped, missing, repeated, and added bytes. It always ended by itself, with one of its three exit statuses.
- **Memory errors:** a build with Clang's AddressSanitizer found none in 2,310 more runs. This matters because Blood's compiler accepts some programs that read or write memory they shouldn't.
- **Races between threads:** a build with ThreadSanitizer found none in 376 runs. That was on 23 December, and the way the threads share their work hasn't changed since.

## Planted mistakes

`scripts/mistakes.ts` puts one mistake at a time into a copy of the source, such as `<` for `<=` or `||` for `&&`, and runs all tests on the copy. 228 mistakes at random places were tried on 23 December, in four sets with the seeds 1 to 4. On 24 December, 160 more went into the lines that had changed since, with the seeds 11 and 12.

| Result                  | 228, first run | 228, with the tests added since | 160, first run | 160, with the tests added since |
| ----------------------- | -------------- | ------------------------------- | -------------- | ------------------------------- |
| Refused by the compiler | 45             | 47                              | 28             | 28                              |
| Noticed by a test       | 136            | 158                             | 116            | 122                             |
| Not noticed             | 47             | 23                              | 16             | 10                              |

The first runs say more about places that nobody has tried, because the later tests were written with their results at hand. The first four sets shifted a little when the source changed.

Those that got past were read one by one. Of the 23, 18 change no answer, only the way to it. The other 5 are small: a line break in the name of a folder would split a note (3), a space would be lost after a stray escape character (1), and a command of exactly 8,000 bytes would be marked as cut (1). Of the 10, 8 change no answer, 1 was in a line that is gone, and 1 would let 65 commands of a log wait for their end at a time in place of 64.

This work also found a fault in the program. A Codex record of an unknown type was skipped without a note when it had no `payload`. It is now named like the others.

## Times

`bun scripts/measure.ts 15 deploy` ran the six commands in turn, 15 times, on the PC. It has 22 threads and 1,820 MB of logs. Other work kept it busy, with a load of 55 at the start and 64 at the end, so the times vary.

| Command                     | Median | Shortest to longest | Memory |
| --------------------------- | ------ | ------------------- | ------ |
| `past said deploy`          | 0.59 s | 0.31 s to 1.00 s    | 20 MB  |
| `past ran deploy`           | 0.49 s | 0.26 s to 1.14 s    | 20 MB  |
| `past ran --output deploy`  | 1.60 s | 1.24 s to 2.98 s    | 20 MB  |
| `past touched package.json` | 0.54 s | 0.23 s to 1.24 s    | 19 MB  |
| `rg -c -z -uu -F deploy`    | 0.31 s | 0.19 s to 0.67 s    | 41 MB  |
| `rg -c -z -uu -F -i deploy` | 0.44 s | 0.25 s to 0.81 s    | 41 MB  |

`rg` counts lines here, and `past` also reads the matching lines as JSON and finds out how the commands ended. `--output` takes longer because the text can be in any result, so many more lines have to be read.

A phrase takes longer than a word, because its words can stand in two fields of a line. The program looks for them one by one, and reads each line that has them all. `past said "connection pool"` took 0.62 s of processor time on 1,312 MB, and `past said "the user"`, whose words are in most lines, took 2.70 s. The version of 23 December, which missed some phrases, took 0.33 s and 1.31 s. The time on the clock is much shorter, because eight threads share the work.

On the Mac, an M3 Pro with 11 cores, three rounds of `past said`, `past ran`, and `past touched` took 3.3 s to 5.5 s for 9.4 GB. Its load was 19 to 23. On the laptop, which has a processor from 2015 with 4 threads, `past said deploy` took 2.9 s for 2.3 GB. These were timed on 23 December. The version of 24 December takes about a tenth more processor time for one word.

## Other tools on the same logs

The same word on the PC's Claude Code logs, each tool in a sandbox without network. The other tools count matches in different ways, so only the times can be compared.

| Tool                  | First search          | Later searches | What it wrote |
| --------------------- | --------------------- | -------------- | ------------- |
| `past` 0.1.0          | 0.4 s to 1.0 s        | 0.3 s          | nothing       |
| search-sessions 0.3.1 | 1.4 s                 | 1.7 s          | nothing       |
| cass 0.12.0           | 202 s for its index   | 3.1 s          | 1,127 MB      |
| claude-history 0.1.83 | 17.6 s with its cache | 6.6 s          | 229 MB        |

Later searches are the median of seven. The PC was busy with other work, with a load of 36 to 64 on 22 threads. cass and claude-history also search in a screen of their own, which stays open and wasn't timed. Both can search by meaning, which `past` can't.

## Memory

`past` held 18 MB to 34 MB on the real logs of the two Linux computers, and 39 MB to 51 MB on the Mac with 9.4 GB. Its memory grows with the longest lines and not with the size of the logs. Each of the 8 workers holds one line at a time, and a line of more than 16 MiB is skipped. In the worst case that was tried, twelve logs with lines of 15 MB that all matched, it held 405 MB. The longest line in the real logs had 4.8 MB.

## After the second review

The changes were small: the command that opens a session, logs that Codex packs during a search, a note about a damaged first line, and commands that a rule or a hook refused in older Codex logs. These checks were repeated with the changed program, on the PC:

| Check                                                       | Size            | Result                                                                             |
| ----------------------------------------------------------- | --------------- | ---------------------------------------------------------------------------------- |
| Random logs against the second reader, 32 new sets          | 3,652 questions | no difference                                                                      |
| Real logs against the second reader, 309 logs with 1,452 MB | 13 questions    | no difference                                                                      |
| Damaged logs                                                | 2,390 runs      | each ended with one of the three exit statuses                                     |
| Damaged logs with AddressSanitizer                          | 660 runs        | no memory error                                                                    |
| Searches while 840 logs were being packed                   | 588 searches    | no match lost                                                                      |
| Planted mistakes, at all 26 places in the changed lines     | 26 mistakes     | 19 noticed, 3 refused by the compiler, 4 missed; with two tests added, none missed |

The version before lost a match in 23 of 503 searches while logs were being packed. Times and the check for races between threads weren't repeated.

## After the third review

These changes were smaller still: large folders are listed twice, a first line that lost its start gets a note, and three more refusals in older Codex logs are recognised. This was run again on the PC and the laptop:

| Check                                                         | Size            | Result                                             |
| ------------------------------------------------------------- | --------------- | -------------------------------------------------- |
| Random logs against the second reader, 16 new sets            | 2,510 questions | no difference                                      |
| Searches while the 3,000 logs of one folder were being packed | 117 searches    | no match lost                                      |
| A first line with its end or its start cut off, or joined     | 678 places      | a note for each                                    |
| Four questions on 965 real sessions, before and after         | 4 questions     | the same counts, and no note                       |
| Planted mistakes in the changed lines                         | 13 mistakes     | 11 noticed, 2 refused by the compiler, none missed |

The version before lost matches in 12 of 128 searches while the large folder was being packed.

## With Antigravity

Measured on 24 and 25 December 2026, with the program that becomes version 0.2.0. The second reader got a part for Antigravity's logs, written from [antigravity-logs.md](antigravity-logs.md). A review then found faults, and everything but the table of times was measured again after they were mended.

| Logs                                                          | Of Antigravity | Questions | Matches | Differences |
| ------------------------------------------------------------- | -------------- | --------- | ------- | ----------- |
| Made-up logs with random content, 236 sets with 2,732 logs    | 593            | 46,090    | 411,529 | 0           |
| Real logs on the PC, Antigravity's: 2,037 logs, 1,419 MB      | 2,037          | 13        | 216,303 | 0           |
| Real logs on the PC, Claude Code's: 475 logs, 3,235 MB        | 0              | 13        | 133,417 | 0           |
| Real logs on the Mac, all three apps: 2,497 logs, 9,471 MB    | up to 426      | 13        | 531,784 | 0           |
| Real logs on the laptop, all three apps: 1,951 logs, 2,409 MB | up to 752      | 13        | 131,625 | 0           |

On the Mac and the laptop, logs that had changed in the last 12 hours were left out. Before that, one run on each of them differed, by up to 5 and 466 matches, and 3 and 13 logs had changed or gone away while it ran. A script that only counts words found the same number of Antigravity's commands on the PC as `past` did, 73,826.

The comparison only finds what the two readers do differently. Both left out what agents write to each other, because the description of the logs did, and the review noticed that. The random logs found two more faults: a message about command 1 of another session ended command 1 of this one, and a search didn't see that a later message had taken the number of a command.

| Check                              | Size                                | Result                                          |
| ---------------------------------- | ----------------------------------- | ----------------------------------------------- |
| Damaged logs                       | 8,195 runs                          | each ended with one of the three exit statuses  |
| Damaged logs with AddressSanitizer | 2,420 runs                          | no memory error                                 |
| Planted mistakes                   | all 205 places in the changed lines | 151 noticed, 39 refused by the compiler, 15 not |

Those 15 were read one by one. Eight change only how much of a log is read, six change nothing, and one matters only for a session whose ID has an underscore, which none of Antigravity's and Claude Code's on the PC has.

**Times:** on the PC, `bun scripts/measure.ts 9 deploy` searched 5,269 MB. Its load was 92 on 22 threads, more than in the table above, so the times say little about an idle computer. This was before the review.

| Command                     | Median | Shortest to longest | Memory |
| --------------------------- | ------ | ------------------- | ------ |
| `past said deploy`          | 1.74 s | 0.84 s to 6.80 s    | 31 MB  |
| `past ran deploy`           | 1.32 s | 0.68 s to 4.18 s    | 28 MB  |
| `past ran --output deploy`  | 4.93 s | 2.66 s to 9.58 s    | 28 MB  |
| `past touched package.json` | 1.91 s | 0.80 s to 4.12 s    | 27 MB  |
| `rg -c -z -uu -F deploy`    | 0.94 s | 0.58 s to 11.74 s   | 46 MB  |
| `rg -c -z -uu -F -i deploy` | 1.07 s | 0.60 s to 12.15 s   | 43 MB  |

On the Mac, `past said`, `past ran`, and `past touched` took 3.6 s to 4.4 s and 44 MB to 62 MB before the review, and 3.6 s to 4.8 s and 53 MB to 56 MB after it. On the PC's Claude Code logs alone, they took, before the review, as much processor time as version 0.1.0, 2.5 s to 2.9 s, and found the same number of matches. The check for races between threads wasn't repeated.

## With OpenCode

Measured on 25 December 2026, with the program that becomes version 0.2.0. The second reader got a part for OpenCode's sessions, written from [opencode-logs.md](opencode-logs.md), and one for the folders of Antigravity's. It copies the database and opens the copy with the SQLite library of Bun, so the two readers share no code for databases either.

| Logs                                                                                       | Questions | Matches   | Differences |
| ------------------------------------------------------------------------------------------ | --------- | --------- | ----------- |
| Made-up logs and databases with random content, 2,400 sets with 4,494 sessions of OpenCode | 518,615   | 5,674,457 | 0           |
| Real database of OpenCode on the PC: 121 sessions, 199 MB                                  | 14        | 8,127     | 0           |
| Real database of OpenCode on the laptop: 15 sessions, 38 MB                                | 14        | 82        | 0           |
| Real logs on the PC, Antigravity's: 2,051 logs, 1,430 MB                                   | 14        | 240,855   | 0           |
| Real logs on the PC, Claude Code's: 483 logs, 3,335 MB                                     | 14        | 158,401   | 0           |
| Real logs on the Mac, all four apps: 2,513 logs, 9,503 MB                                  | 14        | 607,425   | 0           |
| Real logs on the laptop, all four apps: 1,979 logs, 2,480 MB                               | 14        | 144,317   | 0           |

The last four rows are older than the first three. Two reviews then found mistakes in how OpenCode's sessions are read, and their repair changed little for the other apps: the limit on how much of a database is read, one more look at the salts of its log, and spaces in the patches of Codex. Half of the questions were asked again on the laptop's 297 logs of Codex, with 35,577 matches and no difference.

**What the comparison can't find** is a mistake that both readers share, because the made-up databases were first written from a reading of OpenCode's source. That happened: both readers, and the made-up databases, had the old name of a renamed file where OpenCode doesn't write it. So `scripts/record-opencode.ts` now lets OpenCode 1.19.6 and 2.6.7 write a database themselves, and `tests/recorded.test.ts` says by hand what has to be found there. It also compares the form of every made-up row with the recorded ones, and names those that no recording has. This found one more mistake of the same kind: what a program of the agent did to a file is noted for the whole program, and not at the call.

A second review found two more, in what version 2 makes of a session when it takes it over from version 1. So `scripts/record-takeover.ts` lets five releases of version 1 write a session for each state that one can be in, and 2.6.7 take them over. `tests/takeover.test.ts` says by hand what each session has, and checks it before and after. This found that version 2 skips all messages from before the middle of November 2025, which nobody had noticed. The long comparison above then found a state in which the two readers differed: someone deletes such a session in version 2, where it looks empty.

**While another program writes:** `tests/writer.ts` added and deleted pairs of messages, moved the log into the database, and packed the database again, while two or three programs at a time searched it. An answer with half a pair, or with an older state than the answer before, counts as wrong.

| Journal of the database          | Time      | Answers | Wrong | Notes that it kept changing |
| -------------------------------- | --------- | ------- | ----- | --------------------------- |
| Log (`wal`), as the apps have it | 8 minutes | 167,193 | 0     | 0                           |
| No log (`delete`)                | 8 minutes | 107,599 | 0     | 23                          |
| Log, without the check           | 2 minutes | 59,036  | 680   | 0                           |
| No log, without the check        | 2 minutes | 99,149  | 29    | 0                           |

For the last two, the look at the state after reading was taken out of the program. Without a log, the database changes in place, so `past` more often finds no quiet moment and says so.

| Check                                   | Size                                               | Result                                           |
| --------------------------------------- | -------------------------------------------------- | ------------------------------------------------ |
| Damaged databases                       | 59,574 runs                                        | each ended with one of the three exit statuses   |
| Damaged logs                            | 36,542 runs                                        | the same                                         |
| Damaged databases with AddressSanitizer | 42,258 runs                                        | no memory error                                  |
| Damaged logs with AddressSanitizer      | 19,371 runs                                        | no memory error                                  |
| Planted mistakes, before the review     | all 654 places in the changed lines                | 470 noticed, 129 refused by the compiler, 55 not |
| Planted mistakes, in the repair         | all 170 places in the changed lines, and 26 chosen | 151 noticed, 28 refused by the compiler, 17 not  |
| Planted mistakes, in the second repair  | all 96 places in the changed lines, and 27 chosen  | 77 noticed, 17 refused by the compiler, 2 not    |

All of the 74 that weren't noticed were read one by one. They take another way to the same answer, move a limit by one byte or one millisecond, or matter only for a database that is damaged or has a form that neither app writes. The exceptions are small: two matter only when the computer can't say whether a file is there, and one only when two messages of version 1 have the same time and their session changes while it is read.

**Times and memory:** on a runner of GitHub with 4 threads of an Intel Xeon 6975P-C and nothing else to do, with made-up databases of three sizes. Each number is the median of nine runs.

| Command                    | 8 MB | 144 MB | 1,565 MB |
| -------------------------- | ---- | ------ | -------- |
| `past said deploy`         | 6 ms | 27 ms  | 265 ms   |
| `past ran deploy`          | 6 ms | 28 ms  | 268 ms   |
| `past ran --output needle` | 9 ms | 84 ms  | 862 ms   |
| `past sessions`            | 3 ms | 3 ms   | 15 ms    |
| The most memory of any     | 7 MB | 8 MB   | 9 MB     |

**A database that version 2 took over** has each message twice. With 700 sessions of version 1 in 910 MB, `past said deploy` took 275 ms before the takeover and 376 ms after it, when the same database had 1,817 MB. `past ran --output needle` took 725 ms and 824 ms. The most memory was 8 MB. The second repair didn't change the times in the table above by more than 4 %, on two computers side by side. The last one made a search of the database with 1,817 MB slower: 324 ms in place of 271 ms, side by side on another runner. It changed nothing in how a database without the tables of version 1 is read.

On the PC's real logs, `past` held at most 30 MB for OpenCode's database, 48 MB for Antigravity's logs, and 49 MB for Claude Code's. Its times there aren't given, because other work kept the PC too busy for them to say anything. The check for races between threads wasn't repeated.

## With T3 Code

Measured on 25 December 2026, with the program that becomes version 0.2.0. The second reader got a part for T3 Code's threads, written from [t3-code-logs.md](t3-code-logs.md). It opens the database with the SQLite library of Bun, for reading only. It makes no copy, because the largest one has 30 GB. So the real threads were compared where they are: `tests/real-threads.ts` leaves out threads that changed in the last ten minutes, and asks again when two answers differ.

| Logs                                                                         | Questions | Matches   | Differences |
| ---------------------------------------------------------------------------- | --------- | --------- | ----------- |
| Made-up logs and databases with random content, 5,455 sets, all five apps    | 1,180,179 | 9,659,966 | 0           |
| Real database on the laptop, as if no log were there: 2,688 threads          | 864       | 51,751    | 0           |
| Real database on the laptop, beside its logs: 1,079 threads that no log has  | 144       | 32,971    | 0           |
| Real database on the PC, beside its logs: 2 of 8,728 threads that no log has | 10        | 63        | 0           |
| Real logs of the four apps on the laptop, 2,873 MB                           | 56        | 160,087   | 0           |
| Real database of OpenCode on the PC                                          | 14        | 8,040     | 0           |

The program prints the newest 1,000 matches of a question at most, and only those were compared one by one. In the third row, 27 of them came from the database. The other 32,944 came from logs, and each named the right thread. For the older ones, their number was compared. The logs of the four apps were read again because messages of Claude Code count in another way since this version. On the PC, other work kept the computer too busy for more than two threads. The program from before the review below was compared there with 69 threads, 20 questions, and 3,000 matches, and there was no difference either. On the Mac there was no memory left for it.

**The program from before this version** and the new one also got eleven questions about the PC's real logs, 5.5 GB without T3 Code's database. They were asked about eleven parts of the logs, one after the other, and the newest 1,000 matches in each part were compared one by one. For the seven questions about commands and files, both programs have the same 36,727 matches. For the four about messages, the old program has 14,646, and the new one 12,073. What differs has five causes:

| What differs                                                   | Matches |
| -------------------------------------------------------------- | ------- |
| Gone: messages that T3 Code writes itself                      | 3,550   |
| Gone: the words stand only in what T3 Code put above your text | 236     |
| Shown as those of the lead agent, and no longer as yours       | 2,046   |
| Yours as before, without the line that T3 Code put above       | 42      |
| New: what Claude Code says before it uses a tool               | 1,213   |

**What the comparison can't find** is a mistake that both readers share. So the made-up threads were compared with real ones: `scripts/record-threads.ts` looked at 126,832 rows on the PC and the laptop, and noted which of the made-up forms they have. Only the names and types of the fields were kept. A test names the made-up forms that no real row has. That and T3 Code's source showed three mistakes: a file that OpenCode created or deleted was shown as changed, a search for a command read each long row twice, and the tests expected the word “refused” from apps that never write it.

**A review then found four more that the comparison hadn't shown,** with cases made by hand:

- Messages that T3 Code took over from elsewhere were missing, or there twice.
- A message of which Codex's log has only a pointer was missing.
- The history that an app gets when it goes on with a thread of another one counted as yours.
- `past show` gave your words to an agent when an agent had started the thread.

Both readers now have these rules from T3 Code's source. Each rule has a case whose answer was written by hand, and the random logs have such messages, too. The numbers of this section are from after that, except for the first two rows of planted mistakes and for the times. Those were measured again and hadn't got longer.

**While another program writes:** `tests/writer.ts` added and deleted pairs of messages in one thread, gave the rows of a long thread other places, moved the log into the database, and packed the database again. An answer with half a pair, or with an entry of the long thread missing or there twice, counts as wrong.

| Database of T3 Code           | Time      | Answers | Wrong  |
| ----------------------------- | --------- | ------- | ------ |
| On Linux, three programs read | 4 minutes | 22,024  | 0      |
| On a Mac, two programs read   | 4 minutes | 7,552   | 0      |
| On Linux, without the check   | 2 minutes | 29,919  | 17,563 |

| Check                                                   | Size                                               | Result                                           |
| ------------------------------------------------------- | -------------------------------------------------- | ------------------------------------------------ |
| Damaged databases of T3 Code                            | 57,258 runs                                        | each ended with one of the three exit statuses   |
| Damaged databases of OpenCode                           | 57,198 runs                                        | the same                                         |
| Damaged logs                                            | 30,613 runs                                        | the same                                         |
| Damaged databases of T3 Code, with AddressSanitizer     | 21,168 runs                                        | no memory error                                  |
| Damaged databases of OpenCode, with AddressSanitizer    | 51,882 runs                                        | no memory error                                  |
| Damaged logs, with AddressSanitizer                     | 18,326 runs                                        | no memory error                                  |
| Planted mistakes                                        | all 636 places in the changed lines                | 432 noticed, 99 refused by the compiler, 105 not |
| Planted mistakes, in the last repair of OpenCode's part | all 32 places in the changed lines                 | 17 noticed, 6 refused by the compiler, 9 not     |
| Planted mistakes, after the review of T3 Code's part    | all 192 places in the changed lines, and 32 chosen | 178 noticed, 25 refused by the compiler, 21 not  |

All of the 135 that weren't noticed were read one by one. Tests that were added since notice 20 of them. The others take another way to the same answer, move a limit by one byte or one millisecond, change only how much is read ahead or read twice, or matter only for a damaged database.

**Damage that no note names:** 16,687 times, some bytes of a made-up database were changed at random, and `past` and SQLite were asked for the same 70 messages. In 77 of them (0.5 %), `past` found fewer than SQLite and gave no note, or SQLite gave an error and `past` didn't. Before the review, that was so in 97 of 5,628 (1.7 %). What is left is almost always a change inside an index: [sqlite.md](sqlite.md#what-it-cant-read) says why nothing shows them.

**Times:** on a runner of GitHub with 4 threads and nothing else to do, with hardly any logs and a made-up database that has a quarter of the PC's threads and entries, 3,096 MB. Each number is the median of several runs. "First" means that nothing of the database was in memory yet, and it depends on the disk: the runners differed by as much as the table says.

| Command                   | Without T3 Code | With it | With it, first |
| ------------------------- | --------------- | ------- | -------------- |
| `past said deploy`        | 8 ms            | 105 ms  | 0.4 s to 1.6 s |
| `past ran deploy`         | 8 ms            | 223 ms  | 4.8 s to 7.3 s |
| `past ran --output zebra` | 8 ms            | 274 ms  | not measured   |
| `past touched a.ts`       | 8 ms            | 333 ms  | 6.3 s to 7.7 s |
| `past sessions`           | 4 ms            | 32 ms   | 0.1 s          |

The most memory of any was 64 MB.

On the laptop, with 4 threads of a processor from 2015, 2.9 GB of logs and a database of 3.3 GB, `past said deploy` took 3.6 s to 4.3 s without T3 Code and 4.0 s to 4.9 s with it, `past ran deploy` 4.9 s and 6.1 s, and `past touched package.json` 3.8 s and 4.9 s.

On the PC, which has four times as much in its database as the runner, and which runs 8 workers in place of 4, the table suggests about 0.2 s more for `said`, 0.5 s for `ran`, and 0.7 s for `touched`, as long as the pages are in memory. The aim is that no search there takes more than half a second longer: `said` meets it, `ran` just meets it, and `touched` misses it. The first search after a start misses it with all three. That couldn't be measured, because the load was above 100 all day. With such a load and little free memory, one search for messages took more than 30 s with T3 Code's database, and 9 s without it.

### After the second review

**A review found notes from T3 Code that counted as yours,** such as `Update on pull request #7 (…), which T3 Code is watching for you:`. Neither reader knew them, so comparing the two couldn't show it. Since then, [t3-code-messages.md](t3-code-messages.md) lists every message that T3 Code's source has, and `tests/real-speakers.ts` asks T3 Code's database who wrote each message that `past` gives to you. This is its result for the PC's real logs on 26 December 2026: 478 sessions, of which 385 ran in T3 Code. Both programs were asked within twenty minutes.

| What `past` said                                    | Before the review | Now   |
| --------------------------------------------------- | ----------------- | ----- |
| Messages that count as yours                        | 3,316             | 1,216 |
| Of these, written by T3 Code                        | 1,182             | 0     |
| Of these, a `/compact` that T3 Code sent            | 818               | 0     |
| Of these, written by another agent                  | 57                | 0     |
| Your messages in the database that the answer lacks | 4 of 193          | 0     |

Now 776 of the 1,216 are yours in the database, too, 131 are yours in the thread that a session was copied from, and 309 are your answers to an agent's questions.

**The check also found a mistake that the review hadn't:** when one app can't go on with a run and T3 Code starts another one for the rest, `past` took all of the run as there when one of the two had a log. So the part of the other one was missing. That is so in 4 of the PC's 34,115 runs. Now each part counts for itself.

| Check since that review                      | Size                                        | Result                         |
| -------------------------------------------- | ------------------------------------------- | ------------------------------ |
| Both readers, random logs and databases      | 446 sets, 96,498 questions, 753,878 matches | no difference                  |
| Beside a program that writes, both databases | 12,647 answers                              | none wrong                     |
| Damaged databases of both                    | 618 runs                                    | each ended with an exit status |
| Damaged databases of T3 Code, beside SQLite  | 296 databases, 888 questions                | nothing missing without a note |
| Planted mistakes, chosen for the new rules   | 51                                          | 50 noticed                     |

The one that wasn't noticed matters only when a run was in several sessions, and an entry of it names one in which the app never started. On the PC, 542 entries name such a session, all in runs of one session, where the rule makes no difference. The 4 runs in several sessions had the app started in each. The real threads in the table at the top and the times weren't measured again.

### After the third review

**Two of T3 Code's messages still counted as yours,** and `tests/real-speakers.ts` had missed one of them: the `/compact` that T3 Code sends to a copy of a long session. The script left out the sessions that no thread has, and let one entry of the database explain any number of lines. Now it reads those sessions, too, and an entry explains one line. This is its result for the PC's real logs, later on the same day. The program before was asked first and the new one right after it. Meanwhile the apps went on, and Claude Code deleted old logs, so the numbers differ from those above.

| What `past` said                                    | Before the third review | Now        |
| --------------------------------------------------- | ----------------------- | ---------- |
| Sessions in T3 Code's threads, and in none          | 462 and 33              | 465 and 33 |
| Messages that count as yours                        | 1,203                   | 1,174      |
| Of these, a `/compact` that T3 Code sent to a copy  | 31                      | 0          |
| Of these, anything else by T3 Code or another agent | 0                       | 0          |
| Your messages in the database that the answer lacks | 0 of 203                | 0 of 204   |

**It found one more of this kind:** a copy of such a copy has the old `/compact` without the title that tells whose it is. Now `past` asks the thread that the line was copied from.

**Of the 1,174, four have nothing that tells who wrote them.** They are the first messages of four sessions that no thread has. An agent in T3 Code started each of these with a command such as `claude -p`, and wrote the message. Claude Code took the name of the program from the agent's shell, so the log says `t3-code`, and nothing says that an agent wrote it. They count as yours, which is wrong, and [the README](../README.md#limits) names it as a limit. A fifth was in a session that had just started, and had its entry a few minutes later.

| Check since that review                    | Size                                        | Result                                                      |
| ------------------------------------------ | ------------------------------------------- | ----------------------------------------------------------- |
| Both readers, random logs and databases    | 336 sets, 72,715 questions, 590,975 matches | no difference                                               |
| Beside a program that writes               | 2,763 answers from T3 Code's database       | none wrong                                                  |
| Damaged databases of T3 Code               | 714 runs                                    | each ended with an exit status                              |
| The same, beside SQLite                    | 359 databases, 1,077 questions              | nothing missing without a note                              |
| Planted mistakes, chosen for the new rules | 18                                          | 18 noticed, two of them after a test was added or corrected |

### After the fourth review

**A message was found twice when its first log was gone and a copy of the session was there.** T3 Code goes on in a copy of a long session, Claude Code deletes the old log, and then the old messages were found in the copy and once more in T3 Code's database. Now [one rule](t3-code-logs.md#copies-of-a-session) says for each message, command and file where it comes from.

This is what the program before and the new one found on 27 December 2026 in the real logs of Claude Code on the PC, and in the 15 threads of T3 Code that share something with a copy. Both were asked at the same time, and for everything.

| What                            | Before the fourth review | Now     |
| ------------------------------- | ------------------------ | ------- |
| Messages                        | 47,369                   | 35,957  |
| Of these, twice                 | 11,260                   | 1       |
| Commands                        | 123,244                  | 97,663  |
| Of these, twice                 | 25,387                   | 0       |
| Files that were changed or read | 162,049                  | 134,952 |
| Of these, twice                 | 26,902                   | 0       |

"Twice" is an entry of the database with the same words as a line of a log, at most a minute apart. The one pair left in messages is from two unrelated subagent threads in different projects whose agents wrote the same 117-character text 0.02 seconds apart, so no real duplicate remains.

None of the 11,412 database messages, 25,581 commands, or 27,097 files left out by the new program is lost. Every command and every file is still there once. Of the 11,412 messages, 11,312 have the same words in the new output, 21 are split across two messages, 62 stand inside a longer message in a log, 15 are T3 Code's duplicate `async-answer:` rows whose underlying answers are all still there, and 2 are multi-select answers to questions whose individual options are all still there (joined with a line break in the database and with a comma in the log).

`tests/real-speakers.ts` ran on the PC's real logs for both programs on 27 December 2026. Before the fourth review, in 791 sessions with a log (745 in T3 Code), 227 of your copied messages whose first log was gone were found twice, 72 once, and 10 never. With the new program, in 848 sessions with a log (798 in T3 Code), 0 of 274 were found twice, 266 once, and 8 never because their 1-to-5-character phrases hit the 1,000-result cap of `past said`; an uncapped search confirmed all 8 once each in their copy log. One scheduled prompt appeared less often in the answer than in the database in both runs, because its failed run never wrote the prompt to the log.

**The new rule makes `past` read more.** Of the 45 copies there, 10 come from a session whose log is gone, and `past` reads these 926 MB before each search. It also opens 3,809 entries of the database to compare them. The first try opened 23,129, because it also looked at what other apps wrote. No times are given, because the PC was too busy for them.

| Check since that review                 | Size                                           | Result                                                              |
| --------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------- |
| Every combination of logs and copies    | 165 tests                                      | all pass; 75 of the first 136 failed with a rule for whole sessions |
| Both readers, random logs and databases | 606 sets, 131,088 questions, 1,103,789 matches | no difference                                                       |
| Planted mistakes in the rule            | 36 chosen                                      | 36 noticed, several after a test was added or tightened             |

### After the fifth review

**Three faults in the copy rule showed up on review.** `belong` picked the latest database entry after a copy's time instead of the earliest, `past show` with a thread ID opened one copy as if it were complete, and `--app t3` suppressed a thread's database entries in favour of a copy without a T3 Code thread (such as a leftover background-compaction copy or a terminal fork). The previous 606 random sets missed them because made-up database rows always matched the log's timestamp, the random loop never called `past show`, and `tests/oracle.ts` suppressed database entries without checking `--app` or `--project`.

Before changing `past show`, a read-only count over the 10 lost-source copies on the PC (covering 10 T3 Code threads) checked what T3 Code's database lacked: 7 of the 10 copies held messages absent from or differently formatted in the database (30 agent messages, 52 user messages of which 6 were absent and 46 differed in form, and 1 prompt, plus 93 commands and 855 file changes). `past show` with a thread ID now always reads T3 Code's database whole and names any copies outside the thread on one line, without claiming any is complete.

Skipping direct and descendant child copies in `Found.pair` reduced bytes read on the PC's Claude Code logs for `past said the --limit 1` from 5,622,539,724 bytes (5,362 MiB) to 4,159,487,214 bytes (3,967 MiB), saving 1,463,052,510 bytes (26.0%) with the same 26,359 matches across 448 of 452 sessions.

On the PC's live logs, `tests/real-speakers.ts` found 304 copied-from-lost user messages once, 0 twice, and 7 past the 1,000-result cap (across 722 sessions with a log, 680 in T3 Code). Eight counts-only summary searches (`said`, `ran`, `touched`, and `sessions`, with and without `--app t3`) exited 0 with 0 notes on both `ed325b8` and the repaired build.

| Check since that review                 | Size                                                                               | Result                                                                                                          |
| --------------------------------------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Extended random copies (`randomCopies`) | 420 sets (seeds 1–120, 1001–1150, 2001–2150), 1,050 `show` threads, 59,011 matches | no difference on the repaired build; `ed325b8` failed all three faults in seeds 1–93 (3, 90, and 74 mismatches) |
| Full test suite                         | 125 Blood unit tests, 590 TypeScript tests (185 in `copies.test.ts`)               | all pass; all 15 new regression tests fail on `ed325b8`                                                         |
| Planted mistakes in the copy rule       | 48 chosen (35 updated, 13 new covering all 3 faults, `--project`, and 6 advice)    | 48 noticed, the 48th after adding a tool/answer-only multi-copy test                                            |
