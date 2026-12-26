# How `past` reads SQLite databases

OpenCode and T3 Code keep their sessions in a SQLite database, and Antigravity the folder of each session. `past` reads all three with a reader of its own, `src/sqlite.blood`. This page says why, and why its answers can be trusted while the app writes to the same database.

## What has to hold

- **Not one byte changes,** also not in the files that SQLite puts beside a database.
- **The app never waits for `past`.** So `past` takes no lock.
- **Memory doesn't grow with the size of the database.** OpenCode's had 194 MB on one computer, and T3 Code's 30 GB.
- **What the app has just written is found.** It is in the log, `opencode.db-wal`, and not yet in the database itself.
- **An answer is never put together from two states of the database.** When `past` can't get a whole one, it says so.

## Why it doesn't use a library

Blood's `bsqlite` was tried first, with Blood 0.0.22 on a Mac and a made-up database of 168 MB:

| What was tried                                       | What happened                                                              |
| ---------------------------------------------------- | -------------------------------------------------------------------------- |
| Reading all rows while a log was beside the database | It wrote to the file `-shm`, which the app shares                          |
| The same, by memory                                  | It stopped at 152 MB with `ResourceLimit`, and with sorted rows at 185 MB  |
| Reading files that can't be written                  | It stopped with `Busy`                                                     |
| Building a program with it                           | 72 seconds and 1.2 GB of memory. The program had 4.7 MB in place of 1.7 MB |

The library isn't wrong in this. SQLite's own rules for reading beside a writer need a mark in the file `-shm`, and that is a change. SQLite can also open a database as `immutable`, without any mark. Then it ignores the log, and it can't notice a change.

Reading alone needs a small part of SQLite: pages, trees, and rows. The [file format](https://www.sqlite.org/fileformat.html) is documented. Databases have had it since 2004, and logs since 2010. `src/sqlite.blood` has about 800 lines.

## How it reads

1. It opens the database and the log for reading only.
2. It notes the state: the start of the log, the salts in `-shm`, and the size and time of the database.
3. It goes through the log and checks the sums of each frame. It keeps a list of which page is where, up to the last commit. What comes after that belongs to a change that isn't finished, or to an older round of the log. The file `-shm` says how many frames are in the database already (`nBackfill`), and `past` starts after those. The log of T3 Code had 75,000 frames on one computer, which are 300 MB, and all but 3,800 of them had been copied.
4. It answers the question. A page comes from the log when it is in the list, and otherwise from the database.
5. It looks at the state again. If it is no longer the same, the answer is thrown away, and everything starts again.

It tries ten times, with pauses that add up to 0.45 seconds. After that, a note says that the database `changed again and again while past read it`.

**T3 Code's database needs two more things,** because of its size:

- **An index leads to the entries that a search needs.** `past` looks up which threads no log has, and then only their messages, commands, or files, by `thread_id` and `type`. A command is read up to its output, unless you search in outputs.
- **It asks for pages before it needs them.** A disk gives many pages at once in about the time of one. So `past` tells the system which pages the next 32 rows start on, and goes on with the first. Pages near each other go into one request.

A session is read in steps of about 256 KB. Each step has a state of its own, so a long session can have a message that came while it was read. A log file that grows does the same.

## Why the check is enough

A page that `past` reads can change in three ways only:

- **A commit adds frames to the log.** It doesn't change those that are there, so the noted state stays whole.
- **A checkpoint copies pages from the log into the database.** Those up to the noted commit are in the list, so `past` reads them from the log and doesn't look at the changed place. The ones that it left out in step 3 were copied before, and only a newer frame can change their places again. For later ones, SQLite first writes into `-shm` how far it is going to copy (`nBackfillAttempted`), and only then copies. `past` looks at that number after it has read, and then once more at the salts next to it, because the app sets the number back when it starts the log again.
- **The app starts the log again from its beginning.** Before that, the whole log was copied into the database. The start of the log then has other salts, which `past` compares. The number of copied frames goes back to zero, and an answer counts only when that number isn't smaller than before.

Without a log, or without `-shm`, `past` compares the size and the time of the database. A time can be the same after two quick changes, so it only counts when it is more than 0.1 seconds old. A database without a log also has a journal, `-journal`, while a change isn't finished. As long as one is there, `past` doesn't trust the database.

`tests/databases.test.ts` checks this with a second program that writes to the database all the time. Every change adds two messages that belong together, so half a change would show. `src/sqlite_tests.blood` makes each of the changes above at an exact moment: after the first page was read, and before `past` looks at the state again.

With step 5 taken out of the program, the second program found wrong answers within two minutes. [measurements.md](measurements.md#with-opencode) has the numbers.

## What it can't read

- **A database after a crash without a log.** When its journal is still there, only the app can take the unfinished change back, and until then `past` can't read it. All three apps use a log.
- **Text in UTF-16, tables made with `WITHOUT ROWID`, and rows with negative numbers.** None of the three apps has them where `past` looks, and there would be a note.
- **An index with a condition, with `DESC` or `COLLATE`, or of an expression.** It lacks rows, or has them in another order, so `past` leaves it out and takes the next one. Both apps have a plain one wherever `past` looks. Without one, there would be a note.
- **A row of more than 16 MiB.** It gets a note, as a line of a log does.
- **A database that leads round in circles.** In a damaged file, or in one that somebody made for it, thousands of entries can lead to the same long row. A sound database needs about six times its own size to be read for one answer. After sixteen times, `past` stops. The limit counts for each session or thread, and the note names that one, so a file with many of them can still take long. When it is the table that lists them, the note names the database.

**Damage that nothing shows** can hide a match without a note. When an index leads to a row that isn't there, or when its entries are in the wrong order where `past` reads them, a note names that session or thread, and all the others are found as ever. When a page of the table that lists them is broken, the note names the database, and nothing in it is found. SQLite can't go through such a table either. For T3 Code, four tables make that list: its projects, threads, sessions (`provider_threads`), and runs (`run_attempts`). One row in any of them that can't be taken apart is enough there, and then no thread without a log is found. The logs are searched as ever, but nobody can ask then who wrote a message, so an agent's messages there count as yours unless their words tell, and the only note is the one that names the database. But `past` sees only the entries on its way. One wrong byte in an index can lead it past the right place, and then the rest of the session is missing, too, and not just one message. The text of a message can also change into other text. SQLite's `PRAGMA integrity_check` goes through the whole database and finds a wrong entry, but not a changed text. An ordinary question to SQLite says nothing about either.

The list of pages in step 3 takes memory for each page in the log that isn't in the database yet. SQLite copies them after about 1,000 pages, or as soon as no other program reads an older state.
