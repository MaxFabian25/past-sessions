/**
 * Where each message, command and file change is taken from when Claude Code or T3 Code went on with a copy of a session.
 * `docs/t3-code-logs.md` has the rule: the log that it was written in comes first, then the first log with a copy of it, and
 * then T3 Code's database.
 *
 * A session A has two runs. B copies all of A or only its first run, and adds a third one. C copies B, or A, and adds a
 * fourth. The table says for each run which of these it has to come from. Someone worked that out by hand, and neither the
 * program nor `oracle.ts` had a part in it.
 */
import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  answersIn,
  argumentsOf,
  compare,
  compareShown,
  PROGRAM,
  readerOf,
  run,
} from "./compare.ts";
import { emptied, homes, last, story } from "./homes.ts";
import { copyOf, messagesOf, render } from "./made-up-logs.ts";
import type { InT3, LogFile, Step, Story } from "./made-up-logs.ts";
import { threadsOf } from "./made-up-threads.ts";
import { answer, readAll } from "./oracle.ts";
import type { Found, Question } from "./oracle.ts";
import { copyQuestions, randomCopies } from "./random-logs.ts";

const { homeWith } = homes();
const W = "/home/ada/web";
const ITEMS = "orchestration_v2_projection_turn_items";
const DATABASE = ".t3/userdata/statev2.sqlite";
const A = "a1111111-4b0e-4c55-9d0a-2f6f3d1f8a11";
const B = "b2222222-4b0e-4c55-9d0a-2f6f3d1f8a11";
const C = "c3333333-4b0e-4c55-9d0a-2f6f3d1f8a11";

/** Everything that counts, once in each run. The second message has the same words each time. */
const runs = (n: number): ReadonlyArray<Step> => [
  { you: `Ask${String(n)} the heron` },
  { you: "Go on" },
  { run: `make nest${String(n)}`, prints: "", exit: 0 },
  { writes: `${W}/nest${String(n)}.ts` },
  { agent: `Answer${String(n)} of the heron` },
];

/** A run comes from the log of A, B or C, from the database, or from nowhere, because nothing has it any more. */
type Source = "A" | "B" | "C" | "database" | "nowhere";
/** Where B and C run: in the thread of A, in threads that were forked from it, or in a terminal. */
type Where = "the same thread" | "forked threads" | "a terminal";
const WHERE = ["the same thread", "forked threads", "a terminal"] as const;
type State = "healthy" | "damaged" | "missing";

interface Case {
  readonly name: string;
  /** The logs that are there. */
  readonly logs: string;
  /** B has only the first run of A. */
  readonly isShort?: boolean;
  /** C is a copy of A, too, and not of B. */
  readonly areTwins?: boolean;
  /** Any of them must have the same answer. Only `healthy` when it is absent. */
  readonly states?: ReadonlyArray<State>;
  /** T3 Code took A over from a terminal, with its messages and nothing else. */
  readonly isImported?: boolean;
  /** T3 Code threw away the commands and changed files of A. */
  readonly isCleaned?: boolean;
  /** T3 Code gave the answers of A an ID that no log has. */
  readonly isStrange?: boolean;
  /** An entry that the database lacks, or a line that the copy lacks, by its words. */
  readonly unnoted?: string;
  readonly uncopied?: string;
  /** The source of each run. */
  readonly runs: ReadonlyArray<Source>;
  /** The source of the commands and changed files, when that is another one, and of the message "Go on". */
  readonly tools?: ReadonlyArray<Source>;
  readonly goOn?: ReadonlyArray<Source>;
  /** How many messages have "heron" in them. */
  readonly herons: number;
}

const ANY = ["healthy", "damaged", "missing"] as const;
const CASES: ReadonlyArray<Case> = [
  { name: "no copy", logs: "A", states: ANY, runs: ["A", "A"], herons: 4 },
  {
    name: "no copy, and A is gone",
    logs: "",
    runs: ["database", "database"],
    herons: 4,
  },
  {
    name: "a whole copy",
    logs: "AB",
    states: ANY,
    runs: ["A", "A", "B"],
    herons: 6,
  },
  {
    name: "a whole copy, and A is gone",
    logs: "B",
    states: ANY,
    runs: ["B", "B", "B"],
    herons: 6,
  },
  {
    name: "a copy that ends earlier",
    logs: "AB",
    isShort: true,
    states: ANY,
    runs: ["A", "A", "B"],
    herons: 6,
  },
  {
    name: "a copy that ends earlier, and A is gone",
    logs: "B",
    isShort: true,
    runs: ["B", "database", "B"],
    herons: 6,
  },
  {
    name: "a copy that ends earlier, and A is gone, and the database can't tell",
    logs: "B",
    isShort: true,
    states: ["damaged", "missing"],
    runs: ["B", "nowhere", "B"],
    herons: 4,
  },
  {
    name: "a copy of a copy, and A and B are gone",
    logs: "C",
    states: ANY,
    runs: ["C", "C", "C", "C"],
    herons: 8,
  },
  {
    name: "a copy of a copy that ended earlier, and A and B are gone",
    logs: "C",
    isShort: true,
    runs: ["C", "database", "C", "C"],
    herons: 8,
  },
  {
    name: "a copy of a copy that ended earlier, and A is gone",
    logs: "BC",
    isShort: true,
    runs: ["B", "database", "B", "C"],
    herons: 8,
  },
  {
    name: "a copy of a copy, and B is gone",
    logs: "AC",
    states: ANY,
    runs: ["A", "A", "C", "C"],
    herons: 8,
  },
  {
    name: "a copy of a copy, and A is gone",
    logs: "BC",
    states: ANY,
    runs: ["B", "B", "B", "C"],
    herons: 8,
  },
  {
    name: "a copy of a copy, and all are there",
    logs: "ABC",
    states: ANY,
    runs: ["A", "A", "B", "C"],
    herons: 8,
  },
  {
    name: "two copies of A, which is gone",
    logs: "BC",
    areTwins: true,
    states: ANY,
    runs: ["B", "B", "B", "C"],
    herons: 8,
  },
  {
    name: "two copies of A, which is gone, and the first one ends earlier",
    logs: "BC",
    areTwins: true,
    isShort: true,
    states: ANY,
    runs: ["B", "C", "B", "C"],
    herons: 8,
  },
  {
    name: "a copy with an answer that the database lacks",
    logs: "B",
    unnoted: "Answer1",
    runs: ["B", "B", "B"],
    herons: 6,
  },
  {
    name: "a copy without a message that the database has",
    logs: "B",
    uncopied: "Go on",
    runs: ["B", "B", "B"],
    goOn: ["database", "B", "B"],
    herons: 6,
  },
  {
    name: "a copy with commands that T3 Code threw away",
    logs: "B",
    isCleaned: true,
    runs: ["B", "B", "B"],
    herons: 6,
  },
  {
    name: "a copy that ends earlier, and T3 Code threw away the commands",
    logs: "B",
    isShort: true,
    isCleaned: true,
    runs: ["B", "database", "B"],
    tools: ["B", "nowhere", "B"],
    herons: 6,
  },
  {
    name: "a whole copy, and T3 Code has other IDs for the answers",
    logs: "B",
    isStrange: true,
    runs: ["B", "B", "B"],
    herons: 6,
  },
  {
    name: "a copy that ends earlier, and T3 Code has other IDs for the answers",
    logs: "B",
    isShort: true,
    isStrange: true,
    runs: ["B", "database", "B"],
    herons: 6,
  },
  {
    name: "a copy of a copy, and T3 Code has other IDs for the answers",
    logs: "C",
    isStrange: true,
    runs: ["C", "C", "C", "C"],
    herons: 8,
  },
  {
    name: "an imported session",
    logs: "A",
    isImported: true,
    runs: ["A", "A"],
    herons: 4,
  },
  {
    name: "a copy of an imported session",
    logs: "AB",
    isImported: true,
    runs: ["A", "A", "B"],
    herons: 6,
  },
  {
    name: "a copy of an imported session, and A is gone",
    logs: "B",
    isImported: true,
    states: ANY,
    runs: ["B", "B", "B"],
    herons: 6,
  },
  {
    name: "a copy of a copy of an imported session that ended earlier, and A and B are gone",
    logs: "C",
    isShort: true,
    isImported: true,
    runs: ["C", "database", "C", "C"],
    tools: ["C", "nowhere", "C", "C"],
    herons: 8,
  },
  {
    name: "a copy of an imported session that ends earlier, and A is gone",
    logs: "B",
    isShort: true,
    isImported: true,
    runs: ["B", "database", "B"],
    tools: ["B", "nowhere", "B"],
    herons: 6,
  },
];

/** The thread of a session, or none for one that ran in a terminal. */
const threadFor = (id: string, where: Where, first: string): Partial<InT3> => {
  if (id === A || where === "the same thread") return { thread: first };
  const [above, own] =
    id === B ? [first, "thread:b"] : ["thread:b", "thread:c"];
  return { thread: own, parent: above, relation: "fork" };
};

function homeOf(c: Case, where: Where, state: State): string {
  const first = c.isImported === true ? `import:claudeAgent:${A}` : "thread:a";
  const isInT3 = (id: string) => id === A || where !== "a terminal";
  const tell = (id: string, steps: ReadonlyArray<Step>, day: number): Story => {
    const plain = story(steps, {
      id,
      start: `2026-12-0${String(day)}T10:00:00.000Z`,
    });
    if (!isInT3(id)) return plain;
    const [cleaned, strange] = [c.isCleaned === true, c.isStrange === true];
    const more = id === A ? { next: 5, cleaned, strange } : {};
    const t3 = {
      thread: first,
      title: "Mend the nest",
      ...threadFor(id, where, first),
      ...more,
    };
    return { ...plain, t3 };
  };
  const a = tell(A, [...runs(1), ...runs(2)], 1);
  const b = tell(B, runs(3), 2);
  const c4 = tell(C, runs(4), 3);
  // Who took it over from a terminal has it as the terminal wrote it.
  const { t3: _, ...terminal } = a;
  const logA = render(c.isImported === true ? terminal : a);
  const until = c.isShort === true ? "Ask2" : undefined;
  const whole = copyOf(logA, A, b, until);
  const logB = c.uncopied === undefined ? whole : without(whole, c.uncopied);
  const logC = c.areTwins === true ? copyOf(logA, A, c4) : copyOf(logB, B, c4);
  const isThere = (id: string) => c.logs.includes(id);
  const logs = [
    ...(isThere("A") ? [logA] : []),
    ...(isThere("B") ? [logB] : []),
    ...(isThere("C") ? [logC] : []),
  ];
  const names = c.runs.length;
  const known = [
    c.isImported === true ? imported(a, first) : a,
    ...(names > 2 ? [b] : []),
    ...(names > 3 ? [c4] : []),
  ];
  const home = homeWith([
    ...logs,
    ...(state === "missing" ? [] : threadsOf(known, {})),
  ]);
  const file = path.join(home, DATABASE);
  if (c.unnoted !== undefined) {
    const db = new Database(file);
    const { changes } = db.run(
      `DELETE FROM ${ITEMS} WHERE payload_json LIKE '%${c.unnoted}%'`,
    );
    db.close();
    expect(changes).toBe(1);
  }
  if (state === "damaged") emptied(file, ITEMS, "first");
  return home;
}

/** `log` without its first line with `words`. */
function without(log: LogFile, words: string): LogFile {
  const lines = new TextDecoder().decode(log.bytes).split("\n");
  const at = lines.findIndex((line) => line.includes(words));
  return { ...log, bytes: Buffer.from(lines.toSpliced(at, 1).join("\n")) };
}

/** A as T3 Code has it from a terminal. */
const imported = (a: Story, thread: string): Story => ({
  ...a,
  steps: [],
  t3: {
    thread,
    title: "Mend the nest",
    imported: { by: "agent-session-import:v2", ...messagesOf(a) },
    idle: true,
  },
});

describe.each(WHERE)("each thing once, when copies run in %s", (where) => {
  const all = CASES.flatMap((one) =>
    (one.states ?? (["healthy"] as const)).map(
      (state) => [one.name, state, one] as const,
    ),
  );
  test.each(all)("%s, with a database that is %s", (_, state, one) => {
    const home = homeOf(one, where, state);
    const sourceOf = (log: string) => {
      const name = path.basename(log, ".jsonl");
      return name === "statev2.sqlite"
        ? "database"
        : ({ [A]: "A", [B]: "B", [C]: "C" }[name] ?? name);
    };
    interface Match extends Pick<Found, "text" | "command" | "file" | "role"> {
      readonly source: string;
    }
    const program = (q: Question): ReadonlyArray<Match> => {
      const { stdout, stderr } = run(home, argumentsOf(q));
      // Only a database that can't be read may be the reason for a note.
      if (state !== "damaged") expect(stderr).toBe("");
      return answersIn(stdout).map(({ log, ...found }) => ({
        ...found,
        source: sourceOf(log),
      }));
    };
    /** The simple reader can't open a damaged database. */
    const sessions = state === "damaged" ? [] : readAll(home);
    const reader = (q: Question): ReadonlyArray<Match> =>
      answer(sessions, q).map(({ session, ...found }) => ({
        ...found,
        source: sourceOf(session.length === 36 ? session : "statev2.sqlite"),
      }));
    /** `KIND N SOURCE` for each run that something has. */
    const from = (kind: string, sources: ReadonlyArray<Source>) =>
      sources.flatMap((source, i) =>
        source === "nowhere" ? [] : [`${kind} ${String(i + 1)} ${source}`],
      );
    const tools = one.tools ?? one.runs;
    const goOn = (one.goOn ?? one.runs).filter((s) => s !== "nowhere");
    for (const ask of state === "damaged" ? [program] : [program, reader]) {
      const herons = ask({ said: ["heron"] });
      expect(herons).toHaveLength(one.herons);
      expect(
        herons
          .map(({ source, role = "", text = "" }) =>
            text.replace(/(\d) .*/, ` by ${role} $1 ${source}`),
          )
          .toSorted(),
      ).toEqual([
        ...from("Answer by agent", one.runs),
        ...from("Ask by you", one.runs),
      ]);
      expect(
        ask({ ran: ["nest"] })
          .map(({ source, command = "" }) =>
            command.replace(/make (nest)(\d)/, `$1 $2 ${source}`),
          )
          .toSorted(),
      ).toEqual(from("nest", tools));
      expect(
        ask({ touched: `${W}/` })
          .map(({ source, file = "" }) =>
            file.replace(/.*(nest)(\d)\.ts/, `$1 $2 ${source}`),
          )
          .toSorted(),
      ).toEqual(from("nest", tools));
      expect(
        ask({ said: ["Go on"] })
          .map(({ source }) => source)
          .toSorted(),
      ).toEqual(goOn.toSorted());
    }
    // A session for each log, and one for what only the database has.
    if (state === "damaged") return;
    const isAlone = [...one.runs, ...goOn].includes("database");
    const listed = run(home, ["sessions", "--json"]).stdout.matchAll(
      /"log":"([^"]+)"/g,
    );
    expect([...listed].map(([, log = ""]) => sourceOf(log)).toSorted()).toEqual(
      [...one.logs.split(""), ...(isAlone ? ["database"] : [])],
    );
  });
});

/** Only the threads say where the first one's messages are. No tool or answer has an ID that T3 Code could know them by. */
test("each message once, when the first of three forked threads has nothing else", () => {
  const tell = (id: string, words: string, day: number, t3: InT3): Story => ({
    ...story([{ you: `${words} the heron` }], {
      id,
      start: `2026-12-0${String(day)}T10:00:00.000Z`,
    }),
    t3,
  });
  const title = "Mend the nest";
  const a = tell(A, "Ask", 1, { thread: "thread:a", title });
  const b = tell(B, "Feed", 2, {
    thread: "thread:b",
    title,
    parent: "thread:a",
    relation: "fork",
  });
  const c = tell(C, "Count", 3, {
    thread: "thread:c",
    title,
    parent: "thread:b",
    relation: "fork",
  });
  const logC = copyOf(copyOf(render(a), A, b), B, c);
  const home = homeWith([logC, ...threadsOf([a, b, c], {})]);
  const { stdout } = run(home, ["said", "heron", "--json"]);
  expect(
    answersIn(stdout)
      .map(({ text, log }) => `${text ?? ""} ${path.basename(log)}`)
      .toSorted(),
  ).toEqual(
    ["Ask", "Count", "Feed"].map((word) => `${word} the heron ${C}.jsonl`),
  );
});

/** What another app has an ID for is its own, also with the words and the time of a line in the copy. */
test("a message of another app counts beside a copy with the same words", () => {
  const steps: ReadonlyArray<Step> = [
    { you: "Count the herons" },
    { agent: "Twelve herons" },
  ];
  const t3: InT3 = { thread: "thread:a", title: "Mend the nest" };
  const start = "2026-12-01T10:00:00.000Z";
  const a: Story = { ...story(steps, { id: A, start }), t3 };
  const c: Story = {
    ...story(steps, { id: C, start }),
    t3: { ...t3, agent: "cursor" },
  };
  const b = story(runs(3), { id: B, start: "2026-12-02T10:00:00.000Z" });
  // T3 Code has nothing of A any more, so only the other app's messages could be taken for those in the copy.
  const known = [{ ...a, steps: [] }, c];
  const home = homeWith([copyOf(render(a), A, b), ...threadsOf(known, {})]);
  for (const words of ["Count the herons", "Twelve herons"]) {
    const { stdout } = run(home, ["said", "--json", words]);
    const all = answersIn(stdout).map(({ log }) => path.extname(log));
    expect(all.toSorted()).toEqual([".jsonl", ".sqlite"]);
    expect(answer(readAll(home), { said: [words] })).toHaveLength(2);
  }
});

/** Its tools and answers are still in the database, and lead to it. */
test("a deleted thread doesn't say who wrote what a copy has", () => {
  const at = (id: string, day: number) => ({
    id,
    start: `2026-12-0${String(day)}T10:00:00.000Z`,
  });
  const steps: ReadonlyArray<Step> = [
    { hears: "Count the herons", sender: "a", bare: true },
    { agent: "Twelve" },
    { run: "make nest1", prints: "", exit: 0 },
  ];
  const roles = [true, false].map((isDeleted) => {
    const a: Story = {
      ...story(steps, at(A, 1)),
      t3: {
        thread: "thread:a",
        title: "Mend the nest",
        ...(isDeleted ? { state: "deleted" } : {}),
      },
    };
    const home = homeWith([
      copyOf(render(a), A, story(runs(3), at(B, 2))),
      ...threadsOf([a], {}),
    ]);
    const { stdout } = run(home, ["said", "--json", "count the herons"]);
    const all = answersIn(stdout).map(({ role }) => role);
    expect(answer(readAll(home), { said: ["count the herons"] })).toMatchObject(
      all.map((role) => ({ role })),
    );
    return all;
  });
  expect(roles).toEqual([["you"], ["lead agent"]]);
});

/** Copies name only the session just before, so nothing in D says that it also has what B did. */
test("each thing once, when T3 Code knows only a session in the middle", () => {
  const D = "d4444444-4b0e-4c55-9d0a-2f6f3d1f8a11";
  const at = (id: string, day: number) => ({
    id,
    start: `2026-12-0${String(day)}T10:00:00.000Z`,
  });
  // An agent can start with a tool, and say nothing until the end.
  const tools = [{ run: "make nest2", prints: "", exit: 0 }];
  const b: Story = {
    ...story(tools, at(B, 2)),
    t3: { thread: "thread:b", title: "Mend the nest" },
  };
  const logB = copyOf(render(story(runs(1), at(A, 1))), A, b);
  const logC = copyOf(logB, B, story(runs(3), at(C, 3)));
  const logD = copyOf(logC, C, story(runs(4), at(D, 4)));
  const home = homeWith([logD, ...threadsOf([b], {})]);
  const { stdout } = run(home, ["ran", "nest", "--json"]);
  expect(
    answersIn(stdout)
      .map(({ command, log }) => `${command ?? ""} ${path.basename(log)}`)
      .toSorted(),
  ).toEqual([1, 2, 3, 4].map((n) => `make nest${String(n)} ${D}.jsonl`));
});

/** With an agent that doesn't wait, T3 Code has the answer in the entry about the question and once more as a message. */
test.each([
  ["the whole question", undefined, "Grey", ["Answer ~", "Question ~"]],
  // The message then has more words than the answer in the log.
  ["one of two answers", undefined, "White", ["Answer ~", "Question ~"]],
  // Then only the answer comes from the entry in the database.
  ["only the question", '"answers":{', "Grey", ["Answer", "Question ~"]],
] as const)(
  "an answer once, when a copy has %s",
  (_, until, answer, expected) => {
    const at = (id: string, day: number) => ({
      id,
      start: `2026-12-0${String(day)}T10:00:00.000Z`,
    });
    const a: Story = {
      ...story(
        [
          { you: "Look around" },
          {
            asks: "Which heron?",
            options: [["Grey"], ["White"]],
            answer,
            live: true,
          },
        ],
        at(A, 1),
      ),
      t3: { thread: "thread:a", title: "Mend the nest", next: 5 },
    };
    const b = story([{ agent: "Go on" }], at(B, 2));
    const home = homeWith([
      copyOf(render(a), A, b, until),
      ...threadsOf([a], {}),
    ]);
    const { stdout } = run(home, ["said", "--json", "e"]);
    // The log shows an answer below its question, and the database without it. `~` stands for the log.
    const found = answersIn(stdout)
      .filter(({ text = "" }) => /Grey|White|heron/.test(text))
      .map(({ role = "", text = "", log }) => {
        expect(text).toContain(role === "you" ? answer : "Which heron");
        return `${role === "you" ? "Answer" : "Question"}${log.endsWith(".jsonl") ? " ~" : ""}`;
      });
    expect(found.toSorted()).toEqual([...expected]);
    // Opened by itself, the thread has the question, too.
    expect(run(home, ["show", "thread:a"]).stdout).toContain("Which heron?");
    // The thread stays in the list only while it has something that the copy lacks.
    expect(run(home, ["sessions"]).stdout.trimEnd().split("\n").at(-1)).toBe(
      until === undefined ? "1 session." : "2 sessions.",
    );
  },
);

/** The copy lost the first of two answers with the same words, and T3 Code the second one. Neither stands for the other. */
test("an answer that goes by its words, when another one has the same words", () => {
  const at = (id: string, day: number) => ({
    id,
    start: `2026-12-0${String(day)}T10:00:00.000Z`,
  });
  const a: Story = {
    ...story(
      [
        { you: "Count" },
        { agent: "Four herons" },
        { you: "Again" },
        { agent: "Four herons" },
        { run: "make nest", prints: "", exit: 0 },
      ],
      { ...at(A, 1), pace: 60 },
    ),
    t3: { thread: "thread:a", title: "Mend the nest", strange: true, next: 9 },
  };
  const home = homeWith([
    without(copyOf(render(a), A, story(runs(3), at(B, 2))), "Four herons"),
    ...threadsOf([a], {}),
  ]);
  const db = new Database(path.join(home, DATABASE));
  const second = `SELECT max(ordinal) FROM ${ITEMS} WHERE payload_json LIKE '%Four herons%'`;
  expect(
    db.run(`DELETE FROM ${ITEMS} WHERE ordinal = (${second})`).changes,
  ).toBe(1);
  db.close();
  const { stdout } = run(home, ["said", "--json", "four herons"]);
  expect(
    answersIn(stdout)
      .map(({ log, time = "" }) => `${path.extname(log)} ${time.slice(11, 19)}`)
      .toSorted(),
  ).toEqual([".jsonl 10:03:00", ".sqlite 10:01:00"]);
});

/** Most lines with a tool's result have nothing else, and are skipped. These two look like one and have more. */
test("each thing once, when what you say is beside a tool's result, and when a tool gets a result to work on", () => {
  const at = (id: string, day: number) => ({
    id,
    start: `2026-12-0${String(day)}T10:00:00.000Z`,
  });
  const a: Story = {
    ...story(
      [
        { you: "Ask the heron" },
        { run: "make nest1", prints: "", exit: 0 },
        { you: "Stop the heron" },
        { run: "make nest2", prints: "", exit: 0 },
        { agent: "Answer the heron" },
      ],
      at(A, 1),
    ),
    t3: { thread: "thread:a", title: "Mend the nest", next: 5 },
  };
  const logA = render(a);
  const lines = new TextDecoder().decode(logA.bytes);
  const [result = ""] =
    /\{"tool_use_id"[^{}]*"type":"tool_result"[^{}]*\}/.exec(lines) ?? [];
  const stop = '"content":"Stop the heron"';
  const second = '"command":"make nest2"';
  for (const part of [result, stop, second]) expect(lines).toContain(part);
  const changed = lines
    .split("\n")
    .filter((line) => !(line.includes(result) && line.includes('"uuid"')))
    .join("\n")
    .replace(
      stop,
      `"content":[${result},{"type":"text","text":"Stop the heron"}]`,
    )
    .replaceAll(second, `${second},"like":{"type":"tool_result"}`);
  const b = story([{ agent: "Feed the heron" }], at(B, 2));
  const home = homeWith([
    copyOf({ ...logA, bytes: Buffer.from(changed) }, A, b),
    ...threadsOf([a], {}),
  ]);
  const found = (...args: ReadonlyArray<string>) =>
    answersIn(run(home, [...args, "--json"]).stdout)
      .map(
        ({ text, command, log }) =>
          `${text ?? command ?? ""} ${path.basename(log)}`,
      )
      .toSorted();
  expect(found("said", "heron")).toEqual(
    ["Answer", "Ask", "Feed", "Stop"].map(
      (word) => `${word} the heron ${B}.jsonl`,
    ),
  );
  expect(found("ran", "nest")).toEqual(
    [1, 2].map((n) => `make nest${String(n)} ${B}.jsonl`),
  );
});

/**
 * A long thread can have tens of thousands of entries of other apps, and reading them all takes minutes. No copy has any of them,
 * so it makes no difference here that a disk lost some.
 */
test("the entries of another app in the same thread aren't read to find what a copy has", () => {
  const t3 = { thread: "thread:a", title: "Mend the nest" };
  const early = Array.from({ length: 40 }, (_, n) => ({
    run: `make early${String(n)}`,
    prints: "",
    exit: 0,
  }));
  const codex: Story = {
    ...story(early, {
      app: "codex",
      id: C,
      start: "2026-11-30T10:00:00.000Z",
    }),
    t3,
  };
  const start = "2026-12-01T10:00:00.000Z";
  const a: Story = {
    ...story([...runs(1), ...runs(2)], { id: A, start }),
    t3: { ...t3, next: 5 },
  };
  const b = story(runs(3), { id: B, start: "2026-12-02T10:00:00.000Z" });
  const home = homeWith([
    copyOf(render(a), A, b, "Ask2"),
    ...threadsOf([codex, a], {}),
  ]);
  const file = path.join(home, DATABASE);
  const db = new Database(file);
  const [size = 0] = db.query("PRAGMA page_size").values().flat().map(Number);
  // The made-up thread also has messages that T3 Code wrote itself, and those are read.
  db.run(
    `DELETE FROM ${ITEMS} WHERE provider_thread_id LIKE '%${C}' AND type <> 'command_execution'`,
  );
  db.run("PRAGMA journal_mode = DELETE");
  db.run("VACUUM");
  db.close();
  const bytes = fs.readFileSync(file);
  // A page with rows of a table starts with a 13.
  const pages = Array.from({ length: bytes.length / size }, (_, n) =>
    bytes.subarray(n * size, (n + 1) * size),
  ).filter(
    (page) =>
      page[0] === 13 && page.includes("make early") && !page.includes(A),
  );
  expect(pages.length).toBeGreaterThan(1);
  for (const page of pages) page.fill(0);
  fs.writeFileSync(file, bytes);
  const { stdout, stderr } = run(home, ["said", "heron"]);
  expect(stderr).toBe("");
  expect(last(stdout)).toContain("6 matches in ");
});

/** T3 Code goes on writing. The rows of the threads get other numbers all the time here, and the log of the database starts again. */
test("each thing once while another program writes to the threads that have copies", async () => {
  const numbers = [1, 2, 3, 4, 5, 6];
  const id = (letter: string, n: number) =>
    `${letter}${String(n)}000000-4b0e-4c55-9d0a-2f6f3d1f8a11`;
  const pairs = numbers.map((n) => {
    const steps = Array.from({ length: 60 }, (_, k) => runs(k)).flat();
    const lost: Story = {
      ...story(steps, {
        id: id("a", n),
        start: `2026-12-0${String(n)}T10:00:00.000Z`,
      }),
      t3: { thread: `thread:${String(n)}`, title: "Mend the nest" },
    };
    const later = story(runs(60), {
      id: id("b", n),
      start: `2026-12-1${String(n)}T10:00:00.000Z`,
    });
    return { lost, copy: copyOf(render(lost), lost.id, later) };
  });
  const home = homeWith([
    ...pairs.map(({ copy }) => copy),
    ...threadsOf(
      pairs.map(({ lost }) => lost),
      {},
    ),
  ]);
  const db = new Database(path.join(home, DATABASE));
  db.run("PRAGMA journal_mode = WAL");
  // Waiting for the disk would make the changes rare.
  db.run("PRAGMA synchronous = OFF");
  // A row that is put in again gets a new number.
  const move = db.query(
    `REPLACE INTO ${ITEMS} SELECT * FROM ${ITEMS} WHERE ordinal % 7 = ?`,
  );
  let answers = 0;
  let changes = 0;
  const until = Date.now() + 4000;
  while (Date.now() < until || answers === 0) {
    const child = Bun.spawn(
      [PROGRAM, "said", "heron", "--json", "--limit", "1000"],
      { env: { HOME: home }, stdout: "pipe", stderr: "pipe" },
    );
    const all = Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    while (child.exitCode === null) {
      move.run(changes % 7);
      db.run("PRAGMA wal_checkpoint(RESTART)");
      changes += 1;
      await Bun.sleep(20);
    }
    const [stdout, stderr] = await all;
    // It can be busy all the time, and then the answer says so.
    if (stderr.includes("it changed again and again")) continue;
    expect(stderr).toBe("");
    // Two messages in each of the 61 runs.
    expect(answersIn(stdout)).toHaveLength(2 * 61 * numbers.length);
    answers += 1;
  }
  db.close();
  expect(changes).toBeGreaterThan(answers);
}, 60_000);

test("a note says that the database can't be read when a copy ends earlier", () => {
  const short = CASES.find((c) => c.name.endsWith("the database can't tell"));
  if (short === undefined) throw new Error("No such case");
  const home = homeOf(short, "a terminal", "damaged");
  const { stdout, stderr } = run(home, ["said", "heron"]);
  expect(last(stdout)).toContain("4 matches in ");
  expect(stderr).toContain(`can't read thread thread:a in`);
});

test("nothing is left out when the indexes of a damaged database don't fit together", () => {
  const whole = CASES.find((c) => c.name === "a whole copy, and A is gone");
  if (whole === undefined) throw new Error("No such case");
  const home = homeOf(whole, "a terminal", "healthy");
  const file = path.join(home, DATABASE);
  const db = new Database(file);
  // An index with a condition lacks rows. With spaces for the condition in the list of indexes, nothing says so.
  const name = `${ITEMS}_thread_run_idx`;
  const only = "WHERE type = 'user_message' AND 1";
  db.run(`DROP INDEX ${name}`);
  db.run(`CREATE INDEX ${name} ON ${ITEMS}(thread_id, run_id) ${only}`);
  db.run("PRAGMA journal_mode = DELETE");
  db.close();
  const bytes = fs.readFileSync(file);
  bytes.fill(" ", bytes.indexOf(only), bytes.indexOf(only) + only.length);
  fs.writeFileSync(file, bytes);
  const { stdout, stderr } = run(home, ["said", "heron"]);
  expect(stderr).toContain("can't read thread thread:a in");
  // The six in the copy, and the four of A once more.
  expect(last(stdout)).toContain("10 matches in ");
});

describe("the ID of a thread whose log is gone opens", () => {
  const show = (name: string, where: Where = "a terminal") => {
    const one = CASES.find((c) => c.name === name);
    if (one === undefined) throw new Error("No such case");
    return run(homeOf(one, where, "healthy"), ["show", "thread:a"]);
  };

  test("the whole database and names the copy when one copy has all of it", () => {
    const { stdout, stderr } = show("a whole copy, and A is gone");
    expect(stdout).toContain("Answer1 of the heron");
    expect(stdout).toContain("Answer2 of the heron");
    expect(stdout).not.toContain("Answer3 of the heron");
    expect(stderr).toBe(
      `past: 1 copy of its sessions has a part of this thread, too, maybe with more than T3 Code has: ${B}\n`,
    );
  });

  test("the whole database and names the copy when it ends earlier", () => {
    const { stdout, stderr } = show("a copy that ends earlier, and A is gone");
    expect(stdout).toContain("Answer1 of the heron");
    expect(stdout).toContain("Answer2 of the heron");
    expect(stderr).toBe(
      `past: 1 copy of its sessions has a part of this thread, too, maybe with more than T3 Code has: ${B}\n`,
    );
  });

  test("the whole database and names both copies when a short and a whole copy exist", () => {
    const { stdout, stderr } = show(
      "two copies of A, which is gone, and the first one ends earlier",
    );
    expect(stdout).toContain("Answer1 of the heron");
    expect(stdout).toContain("Answer2 of the heron");
    expect(stderr).toContain(
      "2 copies of its sessions have a part of this thread, too, maybe with more than T3 Code has:",
    );
    expect(stderr).toContain(B);
    expect(stderr).toContain(C);
    expect(stderr).not.toContain("all of it");
  });

  test("the whole database and names both copies when two lost sessions of one thread have separate copies", () => {
    const D = "d4444444-4b0e-4c55-9d0a-2f6f3d1f8a11";
    const t3: InT3 = { thread: "thread:a", title: "Mend the nest" };
    const a1: Story = {
      ...story(runs(1), { id: A, start: "2026-12-01T10:00:00.000Z" }),
      t3,
    };
    const a2: Story = {
      ...story(runs(2), { id: D, start: "2026-12-02T10:00:00.000Z" }),
      t3,
    };
    const b = story(runs(3), { id: B, start: "2026-12-03T10:00:00.000Z" });
    const c = story(runs(4), { id: C, start: "2026-12-04T10:00:00.000Z" });
    const home = homeWith([
      copyOf(render(a1), A, b),
      copyOf(render(a2), D, c),
      ...threadsOf([a1, a2], {}),
    ]);
    const { stdout, stderr } = run(home, ["show", "thread:a"]);
    expect(stdout).toContain("Answer1 of the heron");
    expect(stdout).toContain("Answer2 of the heron");
    expect(stderr).toContain(
      "2 copies of its sessions have a part of this thread, too, maybe with more than T3 Code has:",
    );
    expect(stderr).toContain(B);
    expect(stderr).toContain(C);
  });

  test("the whole database and names both copies when a terminal copy and a forked copy exist", () => {
    const a: Story = {
      ...story([...runs(1), ...runs(2)], {
        id: A,
        start: "2026-12-01T10:00:00.000Z",
      }),
      t3: { thread: "thread:a", title: "Mend the nest", next: 5 },
    };
    const terminal = story(runs(3), {
      id: "a0000000-4b0e-4c55-9d0a-2f6f3d1f8a11",
      start: "2026-12-02T10:00:00.000Z",
    });
    const forked: Story = {
      ...story(runs(4), {
        id: "f9999999-4b0e-4c55-9d0a-2f6f3d1f8a11",
        start: "2026-12-03T10:00:00.000Z",
      }),
      t3: {
        thread: "thread:fork",
        title: "Forked",
        parent: "thread:a",
        relation: "fork",
      },
    };
    const logA = render(a);
    const home = homeWith([
      copyOf(logA, A, terminal),
      copyOf(logA, A, forked),
      ...threadsOf([a, forked], {}),
    ]);
    const { stdout, stderr } = run(home, ["show", "thread:a"]);
    expect(stdout).toContain("Answer1 of the heron");
    expect(stdout).toContain("Answer2 of the heron");
    expect(stderr).toContain(terminal.id);
    expect(stderr).toContain(forked.id);
  });

  test("the whole database and names both copies even when the thread has only tool or answer entries", () => {
    const a: Story = {
      ...story([{ agent: "Only an answer of the heron" }], {
        id: A,
        start: "2026-12-01T10:00:00.000Z",
      }),
      t3: { thread: "thread:a", title: "Mend the nest" },
    };
    const b = story([], { id: B, start: "2026-12-02T10:00:00.000Z" });
    const c = story([], { id: C, start: "2026-12-03T10:00:00.000Z" });
    const logA = render(a);
    const home = homeWith([
      copyOf(logA, A, b),
      copyOf(logA, A, c),
      ...threadsOf([a], {}),
    ]);
    const { stdout, stderr } = run(home, ["show", "thread:a"]);
    expect(stdout).toContain("Only an answer of the heron");
    expect(stderr).toContain(B);
    expect(stderr).toContain(C);
  });
});

/** When every database entry with the same words is later than the copy's line, the earliest later one belongs to it. */
test("a copied message matches the earliest database entry after its time", () => {
  const a: Story = {
    ...story([{ you: "Go on" }, { you: "Go on" }], {
      id: A,
      start: "2026-12-01T10:00:04.000Z",
      pace: 25,
    }),
    t3: {
      thread: "thread:a",
      title: "Mend the nest",
      next: [1],
      late: [1000, 1000],
    },
  };
  const b = story([{ agent: "Done" }], {
    id: B,
    start: "2026-12-02T10:00:00.000Z",
  });
  const logA = render(a);
  const uuids =
    new TextDecoder().decode(logA.bytes).match(/"uuid":"[^"]+"/g) ?? [];
  expect(uuids.length).toBeGreaterThanOrEqual(2);
  const home = homeWith([copyOf(logA, A, b, uuids[1]), ...threadsOf([a], {})]);
  const { stdout } = run(home, ["said", "Go on", "--json"]);
  const found = answersIn(stdout)
    .map(({ log, time = "" }) => `${path.extname(log)} ${time.slice(11, 19)}`)
    .toSorted();
  expect(found).toEqual([".jsonl 10:00:04", ".sqlite 10:00:30"]);
  expect(answer(readAll(home), { said: ["Go on"] })).toHaveLength(2);
});

/** `--app t3` and `--project` only let copies that match the filter stand in for T3 Code's database. */
describe("a copy that the filter leaves out never hides T3 Code's thread", () => {
  test.each(["terminal fork", "background compaction"] as const)(
    "--app t3 keeps the thread when only a %s copy exists",
    (kind) => {
      const a: Story = {
        ...story([...runs(1), ...runs(2)], {
          id: A,
          start: "2026-12-01T10:00:00.000Z",
        }),
        t3: { thread: "thread:a", title: "Mend the nest", next: 5 },
      };
      const b = story(
        kind === "background compaction"
          ? [
              {
                raw: JSON.stringify({
                  type: "custom-title",
                  customTitle: "T3 Code (background compaction)",
                }),
              },
              { sent: "/compact", unnoted: true },
            ]
          : runs(3),
        { id: B, start: "2026-12-02T10:00:00.000Z" },
      );
      const home = homeWith([copyOf(render(a), A, b), ...threadsOf([a], {})]);
      const t3Said = answersIn(
        run(home, ["said", "--app", "t3", "heron", "--json"]).stdout,
      );
      expect(t3Said).toHaveLength(4);
      expect(t3Said.every((one) => one.thread === "thread:a")).toBe(true);
      expect(t3Said.every((one) => one.log.endsWith(".sqlite"))).toBe(true);
      const t3Sessions = run(home, ["sessions", "--app", "t3", "--json"])
        .stdout.trim()
        .split("\n")
        .filter(Boolean);
      expect(t3Sessions).toHaveLength(1);
      expect(t3Sessions[0]).toContain('"thread":"thread:a"');
      // Without `--app t3`, each message still counts once from the copy.
      const anySaid = answersIn(run(home, ["said", "heron", "--json"]).stdout);
      expect(anySaid).toHaveLength(kind === "background compaction" ? 4 : 6);
      expect(anySaid.every((one) => one.log.endsWith(".jsonl"))).toBe(true);
    },
  );

  test("--project keeps the thread when the only copy is in another project", () => {
    const a: Story = {
      ...story(runs(1), {
        id: A,
        folder: "/home/ada/payments",
        start: "2026-12-01T10:00:00.000Z",
      }),
      t3: { thread: "thread:a", title: "Mend the nest" },
    };
    const b = story(runs(3), {
      id: B,
      folder: "/home/ada/website",
      start: "2026-12-02T10:00:00.000Z",
    });
    const logA = render(a);
    const rewritten = new TextDecoder()
      .decode(logA.bytes)
      .replaceAll("/home/ada/payments", "/home/ada/website");
    const home = homeWith([
      copyOf({ ...logA, bytes: Buffer.from(rewritten) }, A, b),
      ...threadsOf([a], {}),
    ]);
    const found = answersIn(
      run(home, ["said", "--project", "payments", "heron", "--json"]).stdout,
    );
    expect(found).toHaveLength(2);
    expect(found.every((one) => one.log.endsWith(".sqlite"))).toBe(true);
  });

  test.each(["healthy", "missing"] as const)(
    "--project finds the messages in its own copy when another project has one, too, with a database that is %s",
    (state) => {
      const [own, other] = ["/home/ada/payments", "/home/ada/blog"];
      const a: Story = {
        ...story(runs(1), {
          id: A,
          folder: own,
          start: "2026-12-01T10:00:00.000Z",
        }),
        t3: { thread: "thread:a", title: "Mend the nest" },
      };
      const inOwn = render(a);
      const inOther = {
        ...inOwn,
        bytes: Buffer.from(
          new TextDecoder().decode(inOwn.bytes).replaceAll(own, other),
        ),
      };
      const at = (id: string, folder: string) =>
        story(runs(3), { id, folder, start: "2026-12-02T10:00:00.000Z" });
      const home = homeWith([
        copyOf(inOwn, A, at(B, own)),
        // This one comes first in the order of the folders.
        copyOf(inOther, A, at(C, other)),
        ...(state === "missing" ? [] : threadsOf([a], {})),
      ]);
      const sessionsOf = readerOf(home);
      for (const [project, id, matches] of [
        ["payments", B, 4],
        ["blog", C, 4],
        [undefined, undefined, 6],
      ] as const) {
        const q: Question = {
          said: ["heron"],
          ...(project === undefined ? {} : { project }),
        };
        expect({ q, ...compare(home, sessionsOf(q), q) }).toEqual({
          q,
          matches,
          missing: [],
          extra: [],
        });
        const { stdout } = run(home, argumentsOf(q));
        if (id !== undefined)
          expect(answersIn(stdout).map((one) => one.session)).toEqual(
            Array.from({ length: matches }, () => id),
          );
      }
    },
  );
});

/** Thinking blocks never hide the text or second thinking block of the same message, and user text beside a tool_result stays. */
test("a copy ending on thinking or a tool_result doesn't hide text or second thinking in another copy or the database", () => {
  const a: Story = {
    ...story(
      [
        { you: "Check the nest" },
        { agent: "Look at the heron", thinks: "Silent thought" },
        { agent: "Count twelve herons" },
      ],
      { id: A, start: "2026-12-01T10:00:00.000Z" },
    ),
    t3: { thread: "thread:a", title: "Mend the nest" },
  };
  const logA = render(a);
  const raw = new TextDecoder().decode(logA.bytes);
  // Put both thinking:0 and text on the same message id, and cut B right after thinking:0.
  const lines = raw.split("\n").filter(Boolean);
  const thinkIdx = lines.findIndex((line) => line.includes("Silent thought"));
  const textIdx = lines.findIndex((line) => line.includes("Count twelve"));
  expect(thinkIdx).toBeGreaterThan(-1);
  expect(textIdx).toBeGreaterThan(thinkIdx);
  const msgId = /"id":"(msg_[^"]+)"/.exec(lines[thinkIdx] ?? "")?.[1] ?? "";
  expect(msgId).not.toBe("");
  const sameId = lines
    .map((line, i) =>
      i === textIdx
        ? line.replace(/"id":"msg_[^"]+"/, `"id":"${msgId}"`)
        : line,
    )
    .join("\n")
    .concat("\n");
  const fullA: LogFile = { ...logA, bytes: Buffer.from(sameId) };
  const b = story([], { id: B, start: "2026-12-02T10:00:00.000Z" });
  const c = story([], { id: C, start: "2026-12-03T10:00:00.000Z" });
  // B ends right after Silent thought (thinking:0), stopping before the second thinking line; C has all of A.
  const homeTwins = homeWith([
    copyOf(fullA, A, b, "Look at the heron"),
    copyOf(fullA, A, c),
  ]);
  expect(
    answersIn(run(homeTwins, ["said", "Look at the heron", "--json"]).stdout),
  ).toHaveLength(1);
  expect(
    answersIn(run(homeTwins, ["said", "Count twelve herons", "--json"]).stdout),
  ).toHaveLength(1);
  // With only B and T3 Code's database, both thinking:1 and text still come from the database.
  const homeDb = homeWith([
    copyOf(fullA, A, b, "Look at the heron"),
    ...threadsOf([a], {}),
  ]);
  expect(
    answersIn(run(homeDb, ["said", "Look at the heron", "--json"]).stdout),
  ).toHaveLength(1);
  expect(
    answersIn(run(homeDb, ["said", "Count twelve herons", "--json"]).stdout),
  ).toHaveLength(1);
});

test("a copy ending after tool_use doesn't hide user text beside its tool_result in another copy", () => {
  const a = story(
    [
      { you: "Start" },
      { run: "make nest", prints: "", exit: 0 },
      { you: "Stop the heron" },
    ],
    { id: A, start: "2026-12-01T10:00:00.000Z" },
  );
  const logA = render(a);
  const text = new TextDecoder().decode(logA.bytes);
  const [result = ""] =
    /\{"tool_use_id"[^{}]*"type":"tool_result"[^{}]*\}/.exec(text) ?? [];
  const combined = text
    .split("\n")
    .filter((line) => !(line.includes(result) && line.includes('"uuid"')))
    .join("\n")
    .replace(
      '"content":"Stop the heron"',
      `"content":[${result},{"type":"text","text":"Stop the heron"}]`,
    );
  const fullA: LogFile = { ...logA, bytes: Buffer.from(combined) };
  const b = story([], { id: B, start: "2026-12-02T10:00:00.000Z" });
  const c = story([], { id: C, start: "2026-12-03T10:00:00.000Z" });
  const home = homeWith([
    copyOf(fullA, A, b, "Stop the heron"),
    copyOf(fullA, A, c),
  ]);
  expect(
    answersIn(run(home, ["said", "Stop the heron", "--json"]).stdout),
  ).toHaveLength(1);
});

/** Many lost-source copies report a whole-database failure only once. */
test("a damaged database table is reported once across many lost-source copies", () => {
  const stories: Array<Story> = [];
  const copies: Array<LogFile> = [];
  for (let i = 1; i <= 5; i++) {
    const idA = `a${String(i)}111111-4b0e-4c55-9d0a-2f6f3d1f8a11`;
    const idB = `b${String(i)}222222-4b0e-4c55-9d0a-2f6f3d1f8a11`;
    const s: Story = {
      ...story(runs(i), {
        id: idA,
        start: `2026-12-0${String(i)}T10:00:00.000Z`,
      }),
      t3: { thread: `thread:${String(i)}`, title: "Mend the nest" },
    };
    stories.push(s);
    copies.push(
      copyOf(
        render(s),
        idA,
        story(runs(i + 10), {
          id: idB,
          start: `2026-12-1${String(i)}T10:00:00.000Z`,
        }),
      ),
    );
  }
  const home = homeWith([...copies, ...threadsOf(stories, {})]);
  const file = path.join(home, DATABASE);
  const db = new Database(file);
  db.run(`DROP TABLE ${ITEMS}`);
  db.run("PRAGMA journal_mode = DELETE");
  db.close();
  const { stderr } = run(home, ["said", "heron"]);
  const lines = stderr
    .trim()
    .split("\n")
    .filter((line) => line.includes("statev2.sqlite"));
  expect(lines).toHaveLength(1);
});

/** Empty `questionAnswer.answers: {}` counts as unanswered, so `async-answer:` still shows and short copies don't leave empty threads. */
test("empty questionAnswer.answers doesn't hide async-answer or list an empty thread", () => {
  const a: Story = {
    ...story(
      [
        { you: "Look around" },
        {
          asks: "Which heron?",
          options: [["Grey"], ["White"]],
          answer: "Grey",
          live: true,
        },
      ],
      { id: A, start: "2026-12-01T10:00:00.000Z" },
    ),
    t3: { thread: "thread:a", title: "Mend the nest" },
  };
  const b = story([], { id: B, start: "2026-12-02T10:00:00.000Z" });
  const home = homeWith([
    copyOf(render(a), A, b, '"answers":{'),
    ...threadsOf([a], {}),
  ]);
  const file = path.join(home, DATABASE);
  const db = new Database(file);
  const rows = db
    .query(
      `SELECT rowid, payload_json FROM ${ITEMS} WHERE type = 'user_input_request'`,
    )
    .values();
  expect(rows).toHaveLength(1);
  const [rowid, rawPayload] = rows[0] ?? [];
  expect(typeof rowid).toBe("number");
  expect(typeof rawPayload).toBe("string");
  const emptiedAnswers = String(rawPayload).replace(
    /"answers":\{[^{}]*\}/,
    '"answers":{}',
  );
  expect(emptiedAnswers).not.toBe(String(rawPayload));
  db.run(`UPDATE ${ITEMS} SET payload_json = ? WHERE rowid = ?`, [
    emptiedAnswers,
    Number(rowid),
  ]);
  db.close();
  // The async-answer message is still found as your answer because the card has no answers.
  const grey = answersIn(run(home, ["said", "Grey", "--json"]).stdout).filter(
    ({ role }) => role === "you",
  );
  expect(grey).toHaveLength(1);
  // Deleting async-answer leaves nothing else in the database, so the thread isn't listed as an empty session.
  const db2 = new Database(file);
  db2.run(`DELETE FROM ${ITEMS} WHERE payload_json LIKE '%async-answer:%'`);
  db2.close();
  expect(run(home, ["sessions"]).stdout.trimEnd().split("\n").at(-1)).toBe(
    "1 session.",
  );
});

/** A copy whose only Claude ID is a second thinking block still finds its thread via `:thinking:1`. */
test("a copy with only a second thinking block still finds its thread in T3 Code", () => {
  const a: Story = {
    ...story([{ agent: "Looking at the heron", thinks: "Silent" }], {
      id: A,
      start: "2026-12-01T10:00:00.000Z",
    }),
    t3: { thread: "thread:a", title: "Mend the nest" },
  };
  const b = story([], { id: B, start: "2026-12-02T10:00:00.000Z" });
  const c = story([], { id: C, start: "2026-12-03T10:00:00.000Z" });
  // Copy of a copy so `forkedFrom` names B (not A), forcing `threads_with` to find thread:a via `:thinking:1`.
  const logC = copyOf(copyOf(render(a), A, b), B, c);
  const home = homeWith([logC, ...threadsOf([a], {})]);
  const found = answersIn(
    run(home, ["said", "Looking at the heron", "--json"]).stdout,
  );
  expect(found).toHaveLength(1);
  expect(found[0]?.log).toContain(`${C}.jsonl`);
});

describe("random copies match the simple reader for searches, filters, and show", () => {
  test.each([1, 3, 6, 38, 43, 83])(
    "random copies %i",
    (seed) => {
      const home = homeWith(randomCopies(seed));
      const sessionsOf = readerOf(home);
      for (const q of copyQuestions) {
        const difference = compare(home, sessionsOf(q), q);
        expect({ q, ...difference }).toEqual({
          q,
          matches: difference.matches,
          missing: [],
          extra: [],
        });
      }
      const all = sessionsOf({});
      for (const one of readAll(home, () => false)) {
        if (one.id !== one.thread) continue;
        const shown = compareShown(home, all, one);
        expect({
          id: one.id,
          missing: shown.missing,
          extra: shown.extra,
          notes: shown.notes,
        }).toEqual({
          id: one.id,
          missing: [],
          extra: [],
          notes: shown.expected,
        });
      }
    },
    60_000,
  );
});
