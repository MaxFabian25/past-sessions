/** Asks the program and the simple reader in `oracle.ts` the same question, and says where they differ. */
import * as path from "node:path";
import { Schema } from "effect";
import { answer, keyOf } from "./oracle.ts";
import type { Question, Session } from "./oracle.ts";

export const PROGRAM = process.env["PAST"] ?? path.resolve(import.meta.dirname, "../dist/past");

const Answer = Schema.fromJsonString(
  Schema.Struct({
    app: Schema.String,
    session: Schema.String,
    line: Schema.Number,
    time: Schema.optional(Schema.String),
    role: Schema.optional(Schema.String),
    text: Schema.optional(Schema.String),
    command: Schema.optional(Schema.String),
    result: Schema.optional(Schema.String),
    exit: Schema.optional(Schema.Number),
    file: Schema.optional(Schema.String),
    how: Schema.optional(Schema.String),
    times: Schema.optional(Schema.Number),
    cut: Schema.optional(Schema.Boolean),
  }),
);

export function run(home: string, args: ReadonlyArray<string>, env: Readonly<Record<string, string>> = {}) {
  const { exitCode, stdout, stderr } = Bun.spawnSync([PROGRAM, ...args], {
    env: { HOME: home, TZ: "Europe/Copenhagen", PWD: "/", ...env },
  });
  return { exitCode, stdout: stdout.toString(), stderr: stderr.toString() };
}

export function argumentsOf(q: Question): Array<string> {
  return [
    ...(q.said === undefined ? [] : ["said", ...q.said]),
    ...(q.ran === undefined ? [] : ["ran", ...q.ran]),
    ...(q.touched === undefined ? [] : ["touched", q.touched]),
    ...(q.failed === true ? ["--failed"] : []),
    ...(q.output === true ? ["--output"] : []),
    ...(q.project === undefined ? [] : ["--project", q.project]),
    "--json",
    "--limit",
    "1000",
  ];
}

/** The matches in the program's answer, each as the same line that `keyOf` makes. */
export function keysOf(stdout: string): Array<string> {
  return stdout
    .split("\n")
    .slice(0, -1)
    .map((line) => {
      const { cut, time = "", text, command, ...rest } = Schema.decodeSync(Answer)(line);
      return keyOf({
        ...rest,
        time,
        ...(text === undefined ? {} : { text: cut === true ? LONG : text }),
        ...(command === undefined ? {} : { command: cut === true ? LONG : command }),
      });
    });
}

/** A text that counts as long. */
const LONG = "x".repeat(8001);

export interface Comparison {
  readonly matches: number;
  readonly missing: ReadonlyArray<string>;
  readonly extra: ReadonlyArray<string>;
}

export function compare(home: string, sessions: ReadonlyArray<Session>, q: Question, env?: Readonly<Record<string, string>>): Comparison {
  const { stdout } = run(home, argumentsOf(q), env);
  const left = answer(sessions, q).map(keyOf);
  const matches = left.length;
  const extra = keysOf(stdout).filter((key) => {
    const at = left.indexOf(key);
    if (at >= 0) left.splice(at, 1);
    return at < 0;
  });
  return { matches, missing: left, extra };
}
