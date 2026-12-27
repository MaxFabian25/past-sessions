/**
 * Another program that writes to a database of OpenCode or T3 Code while `past` reads it:
 * `bun tests/writer.ts DATABASE MODE SECONDS`. Each change adds a pair of messages, `left N` and `right N`, to one session, and
 * most of them also take the oldest pair away. So every moment that the database ever had holds whole pairs only, without a
 * gap between them.
 *
 * T3 Code's database also has a long thread, `thread-long`. Its entries stay, and only the places where they are change.
 */
import { Database } from "bun:sqlite";
import { randomFrom } from "./random-logs.ts";

const [file = "", mode = "wal", seconds = "5"] = process.argv.slice(2);
const db = new Database(file);
db.run(`PRAGMA journal_mode = ${mode}`);
db.run("PRAGMA busy_timeout = 5000");
db.run("PRAGMA wal_autocheckpoint = 50");
const random = randomFrom(Number(seconds) + mode.length);
const ITEMS = "orchestration_v2_projection_turn_items";
const COLUMNS =
  "turn_item_id, thread_id, provider_thread_id, ordinal, type, status, updated_at, payload_json";
const isT3 =
  db.query("SELECT 1 FROM sqlite_schema WHERE name = ?").get(ITEMS) !== null;
const add = db.query(
  isT3
    ? `INSERT INTO ${ITEMS} (${COLUMNS}) VALUES (?, 'thread-pairs', NULL, ?, 'assistant_message', 'completed', '', ?)`
    : "INSERT INTO session_message VALUES (?, 'ses_1', 'user', ?, 0, 0, ?)",
);
const take = db.query(
  isT3
    ? `DELETE FROM ${ITEMS} WHERE thread_id = 'thread-pairs' AND ordinal < ?`
    : "DELETE FROM session_message WHERE seq < ?",
);
// A row that is put in again gets a new number.
const move = isT3
  ? db.query(
      `REPLACE INTO ${ITEMS} (${COLUMNS}) SELECT ${COLUMNS} FROM ${ITEMS} WHERE thread_id = 'thread-long' AND ordinal % 97 = ?`,
    )
  : undefined;
const put = (id: string, place: number, text: string) =>
  add.run(
    id,
    place,
    JSON.stringify({
      text,
      ...(isT3
        ? { type: "assistant_message", startedAt: "2026-12-01T10:00:00.000Z" }
        : {}),
    }),
  );
const change = (n: number) =>
  db.transaction(() => {
    // Long texts take pages of their own, and those are used again after a deletion.
    const long = "x".repeat(Math.floor(random() * 9000));
    put(`msg_${String(n)}a`, 2 * n, `left ${String(n)} ${long}`);
    put(`msg_${String(n)}b`, 2 * n + 1, `right ${String(n)}`);
    if (random() < 0.9) take.run(2 * (n - 30));
    if (isT3) move?.run(Math.floor(random() * 97));
    else db.run("UPDATE session_v2 SET time_updated = time_updated + 1");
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
