/** Asks the program and the simple reader in `oracle.ts` the same question, and says where they differ. */
import * as path from "node:path";
import { Schema } from "effect";
import { answer, keyOf, readAll, standsInFor } from "./oracle.ts";
import type { Question, Session } from "./oracle.ts";

export const PROGRAM =
  process.env["PAST"] ?? path.resolve(import.meta.dirname, "../dist/past");

/** Every field that a line of `--json` can have. */
const Answer = Schema.fromJsonString(
  Schema.Struct({
    app: Schema.String,
    session: Schema.String,
    parent: Schema.optional(Schema.String),
    thread: Schema.optional(Schema.String),
    link: Schema.optional(Schema.String),
    line: Schema.Finite,
    project: Schema.optional(Schema.String),
    title: Schema.optional(Schema.String),
    log: Schema.String,
    open: Schema.optional(Schema.String),
    time: Schema.optional(Schema.String),
    role: Schema.optional(Schema.String),
    text: Schema.optional(Schema.String),
    command: Schema.optional(Schema.String),
    result: Schema.optional(Schema.String),
    exit: Schema.optional(Schema.Finite),
    output: Schema.optional(Schema.String),
    file: Schema.optional(Schema.String),
    how: Schema.optional(Schema.String),
    times: Schema.optional(Schema.Finite),
    cut: Schema.optional(Schema.Boolean),
  }),
);

export function run(
  home: string,
  args: ReadonlyArray<string>,
  env: Readonly<Record<string, string>> = {},
  timeout?: number,
) {
  const { exitCode, stdout, stderr } = Bun.spawnSync([PROGRAM, ...args], {
    env: { HOME: home, TZ: "Europe/Copenhagen", PWD: "/", ...env },
    ...(timeout === undefined ? {} : { timeout }),
  });
  return { exitCode, stdout: stdout.toString(), stderr: stderr.toString() };
}

/** The question as someone would type it. A text can start with a dash, so the options come first. */
export function typedOf(q: Question): Array<string> {
  const [command, texts] =
    q.said !== undefined
      ? ["said", q.said]
      : q.ran !== undefined
        ? ["ran", q.ran]
        : ["touched", [q.touched ?? ""]];
  return [
    command,
    ...(q.failed === true ? ["--failed"] : []),
    ...(q.output === true ? ["--output"] : []),
    ...(q.app === undefined ? [] : ["--app", q.app]),
    ...(q.project === undefined ? [] : ["--project", q.project]),
    ...(q.since === undefined ? [] : ["--since", q.since.slice(0, 10)]),
    "--",
    ...texts,
  ];
}

export function argumentsOf(q: Question): Array<string> {
  const [command = "", ...rest] = typedOf(q);
  return [command, "--json", "--limit", "1000", ...rest];
}

/** The lines of the program's answer. */
export const answersIn = (stdout: string) =>
  stdout
    .split("\n")
    .slice(0, -1)
    .map((line) =>
      Schema.decodeSync(Answer, { onExcessProperty: "error" })(line),
    );

/** The matches in the program's answer, each with the same line that `keyOf` makes. */
export function foundIn(stdout: string) {
  return answersIn(stdout).map(({ cut, time = "", text, command, ...rest }) => {
    const key = keyOf({
      ...rest,
      time,
      ...(text === undefined ? {} : { text: cut === true ? LONG : text }),
      ...(command === undefined
        ? {}
        : { command: cut === true ? LONG : command }),
    });
    const { session, parent = "", thread = "", log } = rest;
    return { key, time, session, parent, thread, log };
  });
}

export const keysOf = (stdout: string): Array<string> =>
  foundIn(stdout).map(({ key }) => key);

/**
 * Opens `thread` with `past show`, and says where that differs from what the simple reader has. `all` has every session as a
 * search sees it, and `whole` what T3 Code has of the thread as if there were no copies.
 */
export function compareShown(
  home: string,
  all: ReadonlyArray<Session>,
  { app, thread, id, messages, commands, touches }: Session,
): Comparison & { readonly notes: string; readonly expected: string } {
  const { stdout, stderr } = run(home, ["show", "--json", "--", id], {
    TZ: "UTC",
  });
  const from = { app, thread, session: id };
  const expected = [
    ...messages,
    ...commands.map(({ line, time, command, result, exit }) => ({
      line,
      time,
      command,
      result,
      exit,
    })),
    ...touches,
  ].map((one) => keyOf({ ...from, ...one }));
  const others = all.filter(
    (session) => session.thread === thread && session.id !== id,
  );
  const copies = (all.find((session) => session.id === id)?.copies ?? [])
    .filter((copy) => !others.some((other) => other.id === copy))
    .toSorted();
  const notes = [
    ...(others.length === 0
      ? []
      : [
          `that is the part from T3 Code's database. This thread also ran in ${others.length === 1 ? "1 session that has" : `${String(others.length)} sessions that have`} a log:`,
          ...others.map((other) => other.id),
        ]),
    ...(copies.length === 0
      ? []
      : [
          `${copies.length === 1 ? "1 copy of its sessions has" : `${String(copies.length)} copies of its sessions have`} a part of this thread, too, maybe with more than T3 Code has: ${copies.join(", ")}`,
        ]),
  ];
  // The order of the logs is that of their folders.
  const sorted = (text: string) =>
    text
      .split("\n")
      .map((line) =>
        line.replace(/(?<=: )[^ ]+(, [^ ]+)*$/, (ids) =>
          ids.split(", ").toSorted().join(", "),
        ),
      )
      .toSorted()
      .join("\n");
  return {
    ...differencesOf(expected, keysOf(stdout)),
    notes: sorted(stderr),
    expected: sorted(notes.map((note) => `past: ${note}\n`).join("")),
  };
}

/** A text that counts as long. */
const LONG = "x".repeat(8001);

/** Reads what the simple reader has in `home` for a question. Questions with the same app and project share it. */
export function readerOf(home: string): (q: Question) => Array<Session> {
  const kept = new Map<string, Array<Session>>();
  return (q) => {
    const key = `${q.app ?? ""}\0${q.project ?? ""}`;
    const found = kept.get(key) ?? readAll(home, standsInFor(q));
    kept.set(key, found);
    return found;
  };
}

export interface Comparison {
  readonly matches: number;
  readonly missing: ReadonlyArray<string>;
  readonly extra: ReadonlyArray<string>;
}

export function compare(
  home: string,
  sessions: ReadonlyArray<Session>,
  q: Question,
  env?: Readonly<Record<string, string>>,
): Comparison {
  const { stdout } = run(home, argumentsOf(q), {
    TZ: "UTC",
    PWD: q.here ?? "/",
    ...env,
  });
  return differencesOf(answer(sessions, q).map(keyOf), keysOf(stdout));
}

function differencesOf(
  expected: ReadonlyArray<string>,
  found: ReadonlyArray<string>,
): Comparison {
  const left = [...expected];
  const matches = left.length;
  const extra = found.filter((key) => {
    const at = left.indexOf(key);
    if (at >= 0) left.splice(at, 1);
    return at < 0;
  });
  return { matches, missing: left, extra };
}
