/**
 * Another program that writes to a database of OpenCode while `past` reads it: `bun tests/writer.ts DATABASE MODE SECONDS`.
 * Each change adds a pair of messages, `left N` and `right N`, and most of them also take the oldest pair away. So every
 * moment that the database ever had holds whole pairs only, without a gap between them.
 */
import { Database } from "bun:sqlite";
import { randomFrom } from "./random-logs.ts";

const [file = "", mode = "wal", seconds = "5"] = process.argv.slice(2);
const db = new Database(file);
db.run(`PRAGMA journal_mode = ${mode}`);
db.run("PRAGMA busy_timeout = 5000");
db.run("PRAGMA wal_autocheckpoint = 50");
const random = randomFrom(Number(seconds) + mode.length);
const add = db.query(
  "INSERT INTO session_message VALUES (?, 'ses_1', 'user', ?, 0, 0, ?)",
);
const take = db.query("DELETE FROM session_message WHERE seq < ?");
const change = (n: number) =>
  db.transaction(() => {
    // Long texts take pages of their own, and those are used again after a deletion.
    const long = "x".repeat(Math.floor(random() * 9000));
    add.run(
      `msg_${String(n)}a`,
      2 * n,
      JSON.stringify({ text: `left ${String(n)} ${long}` }),
    );
    add.run(
      `msg_${String(n)}b`,
      2 * n + 1,
      JSON.stringify({ text: `right ${String(n)}` }),
    );
    if (random() < 0.9) take.run(2 * (n - 30));
    db.run("UPDATE session_v2 SET time_updated = time_updated + 1");
  })();
const end = Date.now() + Number(seconds) * 1000;
// The session has a message already, with a lower number.
let n = 10;
while (Date.now() < end) {
  const many = 1 + Math.floor(random() * 20);
  for (let i = 0; i < many; i++) change(n++);
  const kind = random();
  if (kind < 0.1) db.run("VACUUM");
  else if (kind < 0.3) db.run("PRAGMA wal_checkpoint(TRUNCATE)");
  else if (kind < 0.5) db.run("PRAGMA wal_checkpoint(RESTART)");
  // A database without a log says only by its time that it changed, and it needs a pause to be read.
  await Bun.sleep(random() * (mode === "wal" ? 30 : 400));
}
db.close();
