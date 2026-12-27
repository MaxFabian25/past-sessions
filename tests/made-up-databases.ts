/**
 * Made-up databases in the forms of OpenCode and Antigravity, beside the logs of `made-up-logs.ts`. The tables are those of
 * the apps, and every row was written for these tests. `opencode-rows.json` has rows that OpenCode itself wrote, and
 * `recorded.test.ts` checks that the forms here are the same.
 */
import { Database } from "bun:sqlite";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { ANTIGRAVITY, asInLog, oneText } from "./made-up-logs.ts";
import type { LogFile, Step, Story } from "./made-up-logs.ts";
import { OPENCODE } from "./oracle.ts";

/** How an app leaves its database behind. */
export interface Kept {
  readonly pageSize?: number;
  /**
   * What the app has not put into the main file yet: nothing, a log beside it as after a crash, or that log and the
   * memory that the apps share, as while the app runs.
   */
  readonly log?: "none" | "beside" | "shared";
}

type Json = Readonly<Record<string, unknown>>;
type Values = Array<string | number | null>;
export type Put = (
  table: string,
  row: Readonly<Record<string, string | number | null>>,
) => void;

const SECOND = [
  `CREATE TABLE \`session_v2\` (
    \`id\` text PRIMARY KEY,
    \`project_id\` text NOT NULL,
    \`workspace_id\` text,
    \`parent_id\` text,
    \`fork_session_id\` text,
    \`fork_boundary\` text,
    \`slug\` text NOT NULL,
    \`directory\` text NOT NULL,
    \`path\` text,
    \`title\` text,
    \`version\` text NOT NULL,
    \`cost\` real DEFAULT 0 NOT NULL,
    \`time_created\` integer NOT NULL,
    \`time_updated\` integer NOT NULL, \`time_busy\` integer, \`doorbell\` integer DEFAULT false NOT NULL,
    CONSTRAINT \`fk_session_v2_project_id_project_id_fk\` FOREIGN KEY (\`project_id\`) REFERENCES \`project\`(\`id\`) ON DELETE CASCADE
  )`,
  `CREATE INDEX \`session_v2_project_idx\` ON \`session_v2\` (\`project_id\`)`,
  `CREATE TABLE \`session_message\` (
    \`id\` text PRIMARY KEY,
    \`session_id\` text NOT NULL,
    \`type\` text NOT NULL,
    \`seq\` integer NOT NULL,
    \`time_created\` integer NOT NULL,
    \`time_updated\` integer NOT NULL,
    \`data\` text NOT NULL,
    CONSTRAINT \`fk_session_message_session_id_session_v2_id_fk\` FOREIGN KEY (\`session_id\`) REFERENCES \`session_v2\`(\`id\`) ON DELETE CASCADE
  )`,
  // An index that lacks most of the rows. The app has such ones for other tables.
  `CREATE INDEX \`session_message_user_idx\` ON \`session_message\` (\`session_id\`,\`seq\`) WHERE \`type\` = 'user'`,
  `CREATE UNIQUE INDEX \`session_message_session_seq_idx\` ON \`session_message\` (\`session_id\`,\`seq\`)`,
  `CREATE INDEX \`session_message_session_type_seq_idx\` ON \`session_message\` (\`session_id\`,\`type\`,\`seq\`)`,
  `CREATE INDEX \`session_message_session_time_created_id_idx\` ON \`session_message\` (\`session_id\`,\`time_created\`,\`id\`)`,
  `CREATE INDEX \`session_message_time_created_idx\` ON \`session_message\` (\`time_created\`)`,
  // The app has a table for searching, too, and triggers that fill it.
  `CREATE VIEW session_search_source AS SELECT id, title FROM session_v2`,
  `CREATE TABLE \`kv\` (
    \`key\` text PRIMARY KEY,
    \`value\` text NOT NULL,
    \`time_created\` integer NOT NULL,
    \`time_updated\` integer NOT NULL
  )`,
];
/** Newer ones of version 2 have this table, too. */
const PARTS = [
  `CREATE TABLE \`session_part\` (
    \`message_id\` text NOT NULL,
    \`session_id\` text NOT NULL,
    \`ordinal\` integer NOT NULL,
    \`type\` text NOT NULL,
    \`call_id\` text,
    \`time_created\` integer NOT NULL,
    \`time_updated\` integer NOT NULL,
    \`data\` text NOT NULL,
    CONSTRAINT \`session_part_pk\` PRIMARY KEY(\`message_id\`, \`ordinal\`)
  )`,
  `CREATE INDEX \`session_part_session_message_idx\` ON \`session_part\` (\`session_id\`,\`message_id\`,\`ordinal\`)`,
];
const FIRST = [
  `CREATE TABLE \`session\` (
    \`id\` text PRIMARY KEY,
    \`project_id\` text NOT NULL,
    \`parent_id\` text,
    \`slug\` text NOT NULL,
    \`directory\` text NOT NULL,
    \`title\` text NOT NULL,
    \`version\` text NOT NULL,
    \`time_created\` integer NOT NULL,
    \`time_updated\` integer NOT NULL,
    CONSTRAINT \`fk_session_project_id_project_id_fk\` FOREIGN KEY (\`project_id\`) REFERENCES \`project\`(\`id\`) ON DELETE CASCADE
  )`,
  `CREATE TABLE \`message\` (
    \`id\` text PRIMARY KEY,
    \`session_id\` text NOT NULL,
    \`time_created\` integer NOT NULL,
    \`time_updated\` integer NOT NULL,
    \`data\` text NOT NULL,
    CONSTRAINT \`fk_message_session_id_session_id_fk\` FOREIGN KEY (\`session_id\`) REFERENCES \`session\`(\`id\`) ON DELETE CASCADE
  )`,
  `CREATE TABLE \`part\` (
    \`id\` text PRIMARY KEY,
    \`message_id\` text NOT NULL,
    \`session_id\` text NOT NULL,
    \`time_created\` integer NOT NULL,
    \`time_updated\` integer NOT NULL,
    \`data\` text NOT NULL,
    CONSTRAINT \`fk_part_message_id_message_id_fk\` FOREIGN KEY (\`message_id\`) REFERENCES \`message\`(\`id\`) ON DELETE CASCADE
  )`,
];
/** Version 1 had other indexes before March 2026. */
const FIRST_INDEXES = [
  [
    `CREATE INDEX \`message_session_idx\` ON \`message\` (\`session_id\`)`,
    `CREATE INDEX \`part_message_idx\` ON \`part\` (\`message_id\`)`,
    `CREATE INDEX \`part_session_idx\` ON \`part\` (\`session_id\`)`,
  ],
  [
    `CREATE INDEX \`message_session_time_created_id_idx\` ON \`message\` (\`session_id\`,\`time_created\`,\`id\`)`,
    `CREATE INDEX \`part_message_id_id_idx\` ON \`part\` (\`message_id\`,\`id\`)`,
  ],
];
const SUMMARIES = [
  `CREATE TABLE \`conversation_summaries\` (\`conversation_id\` text,\`title\` text NOT NULL DEFAULT "",\`step_count\` integer NOT NULL DEFAULT 0,\`last_modified_time\` datetime NOT NULL,\`workspace_uris\` text NOT NULL,\`killed\` numeric NOT NULL DEFAULT false, pinned NUMERIC NOT NULL DEFAULT 0,PRIMARY KEY (\`conversation_id\`))`,
  `CREATE INDEX \`idx_conversation_summaries_last_modified_time\` ON \`conversation_summaries\`(\`last_modified_time\`)`,
];

type Shell = Extract<Step, { readonly run: string }>;
const PERSON_REFUSED = "The user declined this tool call";
/** The words of a hook, a rule and the app. */
const REASONS = {
  hook: { type: "unknown", message: "Not here" },
  rule: { type: "permission.rejected", message: "Permission denied: shell" },
  app: {
    type: "tool.input-json",
    message: "The tool input could not be parsed as JSON.",
  },
  person: { type: "aborted", message: PERSON_REFUSED },
} as const;

/** One message of a session as it goes into the database. */
interface Row {
  readonly type: string;
  readonly at: number;
  /** A text goes in as it is. */
  readonly data: Json | string;
  readonly parts?: ReadonlyArray<Json>;
  /** For version 1: when it was written there, if that was later. */
  readonly written?: number;
  /** It was only ended then. Its parts are older, apart from the last one of several. */
  readonly isEnded?: boolean;
}

const wrong = (error: Json, input: Json, metadata?: Json): Json => ({
  status: "error",
  input,
  error,
  ...(metadata === undefined ? {} : { metadata }),
});
const texts = (...all: ReadonlyArray<string>) =>
  all.map((text) => ({ type: "text", text }));

function clock(story: Story) {
  let at = Date.parse(story.start);
  return () => {
    const now = at;
    at += (story.pace ?? 20) * 1000;
    return now;
  };
}

/** The messages of a session as version 2 has them. */
function secondRows(story: Story): Array<Row> {
  const next = clock(story);
  const rows: Array<Row> = [];
  let calls = 0;
  /** The message of the agent that more parts can come into. */
  let open: { readonly at: number; readonly parts: Array<Json> } | undefined;
  const flush = () => {
    if (open === undefined) return;
    const { at, parts } = open;
    open = undefined;
    rows.push({
      type: "assistant",
      at,
      data: {
        agent: "build",
        model: { id: "model-3", providerID: "someone" },
        finish: "tool-calls",
        cost: 0.1,
      },
      parts,
    });
  };
  const put = (at: number, type: string, data: Json) => {
    flush();
    rows.push({ type, at, data });
  };
  const part = (at: number, value: Json) => {
    if (open === undefined || open.parts.length > rows.length % 4) {
      flush();
      open = { at, parts: [] };
    }
    open?.parts.push(value);
  };
  /**
   * A program that the agent wrote. Newer versions list what all its calls did to files, and no call says that itself.
   */
  const program = (
    at: number,
    call: Json,
    listed: ReadonlyArray<Json>,
    isOld = false,
  ) => {
    calls += 1;
    part(at, {
      type: "tool",
      id: `call_${String(calls)}`,
      name: "execute",
      executed: false,
      state: {
        status: "completed",
        input: { code: "await tools.run('deploy the pool')" },
        content: texts("deploy pool"),
        metadata: {
          toolCalls: [
            { tool: "search", status: "error" },
            {
              status: "completed",
              ...call,
              ...(isOld ? {} : { metadata: { truncated: false } }),
            },
          ],
          truncated: false,
          ...(isOld || listed.length === 0 ? {} : { files: listed }),
        },
      },
      time: { created: at, ran: at + 100, completed: at + 900 },
    });
  };
  /** A call of a tool. Every fifth one that a program can make comes from a program. */
  const tool = (
    at: number,
    name: string,
    state: Json,
    isDirect = false,
    listed: ReadonlyArray<Json> = [],
  ) => {
    if (calls % 5 === 4 && !isDirect && state["status"] === "completed") {
      program(at, { tool: name, input: state["input"] }, listed, calls % 2 > 0);
      return;
    }
    calls += 1;
    part(at, {
      type: "tool",
      id: `call_${String(calls)}`,
      name,
      executed: false,
      state,
      time: { created: at, ran: at + 100, completed: at + 900 },
    });
  };
  const done = (
    input: Json,
    metadata: Json,
    ...all: ReadonlyArray<string>
  ) => ({
    status: "completed",
    input,
    content: texts(...all),
    metadata: { truncated: false, ...metadata },
  });
  const file = (name: string, status: string) => ({
    file: name.startsWith(`${story.folder}/`)
      ? name.slice(story.folder.length + 1)
      : name,
    patch: "@@ -1 +1 @@\n-deploy\n+pool\n",
    status,
    additions: 1,
    deletions: 1,
  });
  /** A patch with one part. The app notes one file for it, and of a renamed one the new name only. */
  const patched = (at: number, part: string, noted?: Json) => {
    tool(
      at,
      "patch",
      done(
        { patchText: `*** Begin Patch\n${part}\n*** End Patch` },
        noted === undefined ? {} : { files: [noted] },
        "Success. Updated the following files:\nM a",
      ),
      false,
      noted === undefined ? [] : [noted],
    );
  };
  /** The messages about commands that went on in the background. They come a little later. */
  const ends: Array<(at: number) => void> = [];
  const runs = (at: number, step: Shell) => {
    const { run, exit, refused } = step;
    const input = { command: run };
    const prints = [step.prints, step.complains ?? ""]
      .filter((text) => text !== "")
      .join("\n");
    const printed = prints === "" ? "(no output)" : prints;
    if (refused !== undefined) {
      // A person can say why, and then their words are the whole message.
      const isTold = refused === "person" && prints !== "";
      tool(
        at,
        "shell",
        wrong(
          isTold
            ? { type: "permission.rejected", message: prints }
            : REASONS[refused],
          input,
        ),
      );
      return;
    }
    if (step.background === true || step.later === true) {
      const shellID = `sh_${story.id.slice(4)}${String(calls)}`;
      tool(
        at,
        "shell",
        done(
          input,
          { status: "running", shellID, pid: 7 },
          `Command moved to the background (shell ID: ${shellID}).\nOutput is streaming to: /home/ada/${shellID}`,
          "You will be notified automatically when the command finishes.",
        ),
        true,
      );
      if (step.later !== true) return;
      ends.push((when) => {
        const isOld = rows.length % 3 === 0;
        const isNew = rows.length % 3 === 1;
        const state = exit === undefined ? "cancelled" : "completed";
        const notice =
          exit === undefined
            ? `Command cancelled${isOld ? "" : " because the server restarted"}`
            : isOld
              ? `Command exited with code ${String(exit)}.`
              : exit === 0
                ? ""
                : `Exit code: ${String(exit)}`;
        const body =
          exit === undefined
            ? notice
            : [printed, notice].filter((text) => text !== "").join("\n\n");
        put(when, "synthetic", {
          text: isOld
            ? `<shell id="${shellID}" state="${state}" command="${run}">\n${body}\n</shell>`
            : `<background-result kind="shell" id="${shellID}" state="${state}" command="${run}">\n${body}\n</background-result>`,
          description: run,
          metadata: {
            source: "shell",
            shellID,
            state,
            ...(exit === undefined
              ? {}
              : {
                  truncated: false,
                  exit,
                  ...(isNew
                    ? { jobID: shellID, outputLength: printed.length }
                    : {}),
                }),
          },
        });
      });
      return;
    }
    if (exit === undefined) {
      const notice = `[full output saved to /home/ada/out]\n\nCommand interrupted by the user (shell ID: sh_1).`;
      const kind = calls % 4;
      if (kind === 0)
        tool(at, "shell", { status: "streaming", input: `{"command":"deploy` });
      else if (kind === 1)
        tool(at, "shell", { status: "running", input, metadata: {} });
      else if (kind === 2)
        tool(
          at,
          "shell",
          wrong(
            { type: "aborted", message: "Tool execution interrupted" },
            input,
          ),
        );
      else
        tool(
          at,
          "shell",
          wrong(
            { type: "tool.execution", message: `${printed}\n\n${notice}` },
            input,
            { interrupted: true, truncated: false, shellID: "sh_1", notice },
          ),
        );
      return;
    }
    // A signal ended it, or the time that it had, and then there is no exit status.
    const isStopped = exit > 0 && exit % 7 === 0;
    tool(
      at,
      "shell",
      done(
        input,
        {
          status: "completed",
          ...(isStopped
            ? exit % 2 === 0
              ? { signal: "SIGTERM", timeout: true }
              : { killed: true }
            : { exit }),
        },
        exit === 0 && prints === "" ? "(no output, exit code 0)" : printed,
        ...(exit === 0 ? [] : [`Exit code: ${String(exit)}`]),
      ),
    );
  };
  for (const step of story.steps) {
    const at = next();
    if ("raw" in step) {
      flush();
      rows.push({ type: typeOf(step.raw), at, data: step.raw });
    } else if ("you" in step)
      put(at, "user", {
        text: oneText(step.you),
        ...(rows.length % 2 === 0 ? { files: [] } : {}),
      });
    else if ("slash" in step)
      put(at, "user", { text: `${step.slash} ${step.args ?? ""}`.trim() });
    else if ("sent" in step) put(at, "user", { text: step.sent });
    else if ("hears" in step)
      put(at, "user", {
        text: step.hears,
        metadata: { sessionOrigin: { sessionID: "ses_other" } },
      });
    else if ("byHand" in step) {
      const text = [step.prints ?? "", step.complains ?? ""]
        .filter((t) => t !== "")
        .join("\n");
      put(at, "shell", {
        shellID: "sh_2",
        command: step.byHand,
        ...(step.prints === undefined
          ? { status: "running" }
          : rows.length % 3 === 0
            ? { status: "timeout" }
            : { status: "exited", exit: rows.length % 2 }),
        ...(step.prints === undefined
          ? {}
          : { output: { output: text, cursor: 9, size: 9, truncated: false } }),
      });
      if (rows.length % 2 === 0)
        put(at, "synthetic", {
          text: `The following shell command was executed by the user:\n<shell id="sh_2">\n${text}\n</shell>`,
          metadata: { source: "shell", shellID: "sh_2", state: "completed" },
        });
    } else if ("agent" in step) part(at, { type: "text", text: step.agent });
    else if ("plans" in step) part(at, { type: "text", text: step.plans });
    else if ("thinks" in step)
      part(at, { type: "reasoning", text: step.thinks, time: { created: at } });
    else if ("asks" in step) {
      const input = {
        questions: [
          {
            question: step.asks,
            header: "Choice",
            options: step.options.map(([label, description]) => ({
              label,
              ...(description === undefined ? {} : { description }),
            })),
          },
          { question: "Anything else?", header: "More", options: [] },
        ],
      };
      tool(
        at,
        "question",
        step.answer === undefined
          ? wrong(
              { type: "aborted", message: "Question dismissed by user" },
              input,
            )
          : done(
              input,
              { answers: [[step.answer, "deploy"], []] },
              "User has answered your questions: deploy pool",
            ),
        true,
      );
    } else if ("run" in step) runs(at, step);
    else if ("monitors" in step)
      runs(at, { run: step.monitors, prints: "", background: true });
    else if ("sends" in step)
      tool(at, "opencode.session.prompt", done({ text: step.sends }, {}, "a"));
    else if ("goes" in step)
      put(at, "location-switched", { location: { directory: step.goes } });
    else if ("deletes" in step) {
      if (calls % 2 === 0)
        // `Bun.file(…).unlink()`: the app notes the file as read, and the deletion in the list only.
        program(at, { tool: "read", input: { path: step.deletes } }, [
          file(step.deletes, "deleted"),
        ]);
      else
        patched(
          at,
          `*** Delete File: ${step.deletes}`,
          file(step.deletes, "deleted"),
        );
    } else if ("edits" in step) {
      const input = {
        path: step.edits,
        oldString: "before",
        newString: step.to ?? "after",
      };
      if (step.fails === true)
        tool(
          at,
          "edit",
          wrong({ type: "tool.execution", message: "deploy not found" }, input),
        );
      else
        tool(
          at,
          "edit",
          done(input, { files: [file(step.edits, "modified")] }, "Edited"),
          false,
          [file(step.edits, "modified")],
        );
      if (step.renamed !== undefined)
        patched(
          at,
          `*** Update File: ${step.edits}\n*** Move to: ${step.renamed}\n@@\n-a\n+b`,
          // Without a list of the files, the patch itself has to do.
          calls % 2 === 0 ? undefined : file(step.renamed, "modified"),
        );
    } else if ("writes" in step) {
      const input = { path: step.writes, content: step.to ?? "new" };
      const replaces = step.adds === true;
      tool(
        at,
        "write",
        calls % 2 === 0
          ? done(
              input,
              {},
              `${replaces ? "Wrote" : "Created"} file successfully: a`,
            )
          : done(
              input,
              { files: [file(step.writes, replaces ? "modified" : "added")] },
              "Saved",
            ),
        false,
        [file(step.writes, replaces ? "modified" : "added")],
      );
    } else if ("reads" in step)
      tool(at, "read", done({ path: step.reads }, {}, step.prints ?? "1: a"));
    else if (step.fails === true)
      tool(
        at,
        "read",
        wrong({ type: "tool.execution", message: "a" }, { path: step.views }),
      );
    else tool(at, "read", done({ path: step.views }, {}, "a"));
    if (rows.length % 2 === 0) for (const end of ends.splice(0)) end(next());
  }
  flush();
  for (const end of ends.splice(0)) end(next());
  return rows;
}

/** The type of a record that is put in as it is. */
function typeOf(raw: string): string {
  return /^\{"type":"([^"]+)"/.exec(raw)?.[1] ?? "user";
}

/** The messages of a session as version 1 has them. The data of its parts have the type. */
function firstRows(story: Story): Array<Row> {
  const next = clock(story);
  const rows: Array<Row> = [];
  let calls = 0;
  let open: { readonly at: number; readonly parts: Array<Json> } | undefined;
  const flush = () => {
    if (open === undefined) return;
    const { at, parts } = open;
    open = undefined;
    rows.push({
      type: "message",
      at,
      data: {
        role: "assistant",
        modelID: "model-3",
        time: { created: at },
        agent: "build",
      },
      parts: [
        { type: "step-start" },
        ...parts,
        { type: "step-finish", cost: 0 },
      ],
    });
  };
  const person = (at: number, ...parts: ReadonlyArray<Json>) => {
    flush();
    rows.push({
      type: "message",
      at,
      data: { role: "user", time: { created: at }, agent: "build" },
      parts,
    });
  };
  const part = (at: number, value: Json) => {
    if (open === undefined || open.parts.length > rows.length % 4) {
      flush();
      open = { at, parts: [] };
    }
    open?.parts.push(value);
  };
  const tool = (at: number, name: string, state: Json) => {
    calls += 1;
    part(at, {
      type: "tool",
      callID: `call_${String(calls)}`,
      tool: name,
      state: {
        ...state,
        ...(state["status"] === "pending" ? {} : { time: { start: at + 100 } }),
      },
    });
  };
  const done = (input: Json, output: string, metadata: Json): Json => ({
    status: "completed",
    input,
    output,
    title: "deploy",
    metadata,
  });
  const failed = (input: Json, error: string): Json => ({
    status: "error",
    input,
    error,
  });
  const runs = (at: number, step: Shell) => {
    const { run, exit, refused } = step;
    const input = { command: run, description: "Run it" };
    const prints = [step.prints, step.complains ?? ""]
      .filter((text) => text !== "")
      .join("\n");
    const printed = prints === "" ? "(no output)" : prints;
    const name = calls % 2 === 0 ? "bash" : "shell";
    if (refused !== undefined)
      tool(
        at,
        name,
        failed(
          input,
          {
            // Older versions write `Error: ` first.
            person: `${calls % 3 === 0 ? "Error: " : ""}The user rejected permission to use this specific tool call${prints === "" ? "." : ` with the following feedback: ${prints}`}`,
            rule: "The user has specified a rule which prevents you from using this specific tool call. Here are some of the relevant rules []",
            hook: "Not here",
            app: "The bash tool was called with invalid arguments: a",
          }[refused],
        ),
      );
    else if (exit === undefined) {
      const kind = calls % 3;
      if (kind === 0)
        tool(at, name, { status: "pending", input: {}, raw: "deploy" });
      else if (kind === 1)
        tool(at, name, { status: "running", input, metadata: { output: "a" } });
      else tool(at, name, failed(input, "Tool execution aborted"));
    } else if (step.background === true) {
      const isLate = calls % 2 === 0;
      if (calls % 3 === 0) {
        // As a release of 2025 wrote it.
        const words = isLate
          ? "(Command timed out after 120000 ms)"
          : "(Command was aborted)";
        const cut = "(Output was truncated due to length limit)";
        tool(
          at,
          name,
          done(input, `${printed}\n\n${cut}\n\n${words}`, {
            exit: null,
            output: "a",
          }),
        );
        return;
      }
      const why = isLate
        ? `${name} tool terminated command after exceeding timeout 120000 ms`
        : "User aborted the command";
      tool(
        at,
        name,
        done(
          input,
          `${printed}\n\n<${name}_metadata>\n${why}\n</${name}_metadata>`,
          { exit: null, truncated: false },
        ),
      );
    } else tool(at, name, done(input, printed, { exit, truncated: false }));
  };
  for (const step of story.steps) {
    const at = next();
    if ("raw" in step) {
      flush();
      rows.push({ type: "message", at, data: step.raw });
    } else if ("you" in step)
      person(
        at,
        ...(typeof step.you === "string" ? [step.you] : step.you).flatMap(
          (text, i): Array<Json> => [
            ...(i === 0 ? [] : [{ type: "file", mime: "image/png", url: "a" }]),
            { type: "text", text },
          ],
        ),
        { type: "text", text: "deploy the pool", synthetic: true },
      );
    else if ("slash" in step)
      person(at, {
        type: "text",
        text: `${step.slash} ${step.args ?? ""}`.trim(),
      });
    else if (
      "sends" in step ||
      "hears" in step ||
      "sent" in step ||
      "goes" in step
    )
      continue;
    else if ("byHand" in step) {
      person(at, {
        type: "text",
        text: "The following tool was executed by the user",
        synthetic: true,
      });
      runs(at, { run: step.byHand, prints: step.prints ?? "", exit: 0 });
      flush();
    } else if ("agent" in step) part(at, { type: "text", text: step.agent });
    else if ("plans" in step) part(at, { type: "text", text: step.plans });
    else if ("thinks" in step) part(at, { type: "reasoning", text: "deploy" });
    else if ("asks" in step) {
      const input = {
        questions: [
          {
            question: step.asks,
            header: "Choice",
            options: step.options.map(([label, description = ""]) => ({
              label,
              description,
            })),
          },
        ],
      };
      tool(
        at,
        "question",
        step.answer === undefined
          ? failed(input, "The user dismissed this question")
          : done(input, "User has answered: deploy", {
              answers: [[step.answer]],
            }),
      );
    } else if ("run" in step) runs(at, step);
    else if ("monitors" in step)
      runs(at, { run: step.monitors, prints: "", exit: 0 });
    else if ("deletes" in step)
      tool(
        at,
        "apply_patch",
        done({ patchText: "a" }, "Success", {
          files: [{ filePath: step.deletes, type: "delete", patch: "" }],
        }),
      );
    else if ("edits" in step) {
      const input = {
        filePath: step.edits,
        oldString: "before",
        newString: step.to ?? "after",
      };
      if (step.fails === true)
        tool(at, "edit", failed(input, "Could not find oldString in the file"));
      else if (step.renamed !== undefined)
        tool(
          at,
          "apply_patch",
          done({ patchText: "a" }, "Success", {
            files: [
              {
                filePath: step.edits,
                type: "move",
                movePath: step.renamed,
              },
            ],
          }),
        );
      else
        tool(
          at,
          "edit",
          done(input, "Edit applied successfully.", {
            filediff: { file: step.edits },
          }),
        );
    } else if ("writes" in step)
      tool(
        at,
        "write",
        done(
          { filePath: step.writes, content: step.to ?? "new" },
          "Wrote file successfully.",
          { filepath: step.writes, exists: step.adds === true },
        ),
      );
    else if ("reads" in step)
      tool(at, "read", done({ filePath: step.reads }, step.prints ?? "a", {}));
    else if (step.fails === true)
      tool(at, "read", failed({ filePath: step.views }, "File not found"));
    else tool(at, "read", done({ filePath: step.views }, "Image read", {}));
  }
  flush();
  // The app's own summary of what came before.
  rows.push({
    type: "message",
    at: rows.at(-1)?.at ?? next(),
    data: {
      role: "assistant",
      mode: "compaction",
      summary: true,
      agent: "compaction",
    },
    parts: [{ type: "text", text: "deploy the pool, in short" }],
  });
  return rows;
}

const asText = (data: Json | string) =>
  typeof data === "string" ? data : JSON.stringify(data);

interface Numbered extends Row {
  readonly id: string;
  readonly seq: number;
}

/** The messages of a session of version 2: copies of the first ones of another session, and then its own. */
function numbered(story: Story, others: ReadonlyArray<Story>): Array<Numbered> {
  const name = `msg_${story.id.slice(4)}`;
  const from = others.find((other) => other.id === story.from);
  // A copy keeps the number and the time.
  const copies =
    from === undefined
      ? []
      : numbered(from, others)
          .slice(0, 9)
          .map((row) => ({ ...row, id: `${name}_${String(row.seq)}` }));
  const last = copies.at(-1)?.seq ?? 3;
  return [
    ...copies,
    // The numbers have gaps.
    ...secondRows(story).map((row, i) => ({
      ...row,
      id: `${name}${String(i).padStart(6, "0")}`,
      seq: last + i * (1 + (story.id.length % 2)) + 1,
    })),
  ];
}

/** Puts a session of version 2 into its tables. */
function putSecond(put: Put, story: Story, all: ReadonlyArray<Numbered>): void {
  put("session_v2", {
    id: story.id,
    project_id: "global",
    parent_id: story.parent ?? null,
    fork_session_id: story.from ?? null,
    slug: "quick-pool",
    directory: story.folder,
    title: story.title ?? null,
    version: "2.6.7",
    time_created: Date.parse(story.start),
    // The app changes this before it adds a message, and not for every one.
    time_updated: Date.parse(story.start),
  });
  for (const row of all.slice(0, story.left)) {
    const { id, seq } = row;
    const parts = row.parts ?? [];
    const isApart = story.written === "apart" && row.parts !== undefined;
    const times = { time_created: row.at, time_updated: row.at };
    const data =
      typeof row.data === "string" || row.parts === undefined
        ? row.data
        : {
            ...row.data,
            content: isApart ? [] : parts,
            time: { created: row.at, completed: row.at + 1 },
          };
    put("session_message", {
      id,
      session_id: story.id,
      type: row.type,
      seq,
      ...times,
      data: asText(data),
    });
    if (isApart)
      for (const [ordinal, part] of parts.entries())
        put("session_part", {
          message_id: id,
          session_id: story.id,
          ordinal,
          type: String(part["type"]),
          ...times,
          data: JSON.stringify(part),
        });
  }
}

/** Puts a session of version 1 into its tables. */
function putFirst(
  put: Put,
  story: Story,
  made: number,
  all: ReadonlyArray<Row & { readonly id?: string }> = firstRows(story),
): void {
  put("session", {
    id: story.id,
    project_id: "global",
    parent_id: story.parent ?? null,
    slug: "quick-pool",
    directory: story.folder,
    title: story.title ?? `New session - ${story.start}`,
    version: "1.4.3",
    time_created: made,
    time_updated: Date.parse(story.start),
  });
  // An index has the order, or the time and the ID have. The rows themselves can be in any.
  for (const [i, row] of [...all.entries()].toReversed()) {
    const id =
      row.id ?? `msg_${story.id.slice(4)}${String(i).padStart(6, "0")}`;
    const times = {
      time_created: row.at,
      time_updated: row.written ?? row.at,
    };
    put("message", {
      id,
      session_id: story.id,
      ...times,
      data: asText(row.data),
    });
    for (const [k, part] of [...(row.parts ?? []).entries()].toReversed())
      put("part", {
        id: `prt_${story.id.slice(4)}${String(i).padStart(6, "0")}${String(k).padStart(3, "0")}`,
        message_id: id,
        session_id: story.id,
        time_created:
          row.isEnded === true && (k === 0 || k < (row.parts ?? []).length - 1)
            ? row.at
            : times.time_updated,
        time_updated: times.time_updated,
        data: JSON.stringify(part),
      });
  }
}

/** When version 1 went on with a session, which is in the middle of what version 2 has. */
const wentOn = (all: ReadonlyArray<Row>) =>
  (all[Math.floor(all.length / 2)]?.at ?? 0) + 500;

/** Whether version 2 skipped this message of version 1, the one at `i`, because it couldn't read it. */
const isSkipped = ({ early = 0 }: Story, row: Row, i: number) =>
  i < early &&
  typeof row.data !== "string" &&
  (row.data["role"] === "assistant" || i < early / 2);

/** The parts of a message of version 1, after someone made the database smaller. */
const emptied = (
  parts: ReadonlyArray<Json> = [],
  how: Story["emptied"],
): ReadonlyArray<Json> =>
  how === "parts"
    ? []
    : parts.map((part) => {
        const { state } = part;
        if (how === undefined || typeof state !== "object") return part;
        const none = how === "fields" ? undefined : "";
        const notes = how === "fields" ? undefined : {};
        return { ...part, state: { ...state, output: none, metadata: notes } };
      });

/** What version 2 took over of a session at `taken`, and its own messages. */
function tookOver(
  story: Story,
  all: ReadonlyArray<Numbered>,
  taken: number,
): Array<Numbered> {
  const originals = firstRows(story);
  return all.filter((row, i) => {
    const old = originals[i];
    return row.at >= taken || old === undefined || !isSkipped(story, old, i);
  });
}

/**
 * What version 1 has of a session that version 2 took over at `taken`: the messages that both have, one that someone took
 * back in version 2, and what came later.
 */
function firstAgain(
  story: Story,
  all: ReadonlyArray<Numbered>,
  taken: number,
): Array<Row & { readonly id: string }> {
  const name = `msg_${story.id.slice(4)}`;
  const originals = firstRows(story);
  const ended =
    story.running === true ? { written: taken + 900, isEnded: true } : {};
  const olds = all.filter((row) => row.at < taken);
  return [
    // What version 1 wrote. Version 2 has the same in its own form.
    ...olds.flatMap(({ id, at }, i) => {
      const old = originals[i];
      if (old === undefined) return [];
      const row = { ...old, ...(i >= olds.length - 2 ? ended : {}) };
      const parts = emptied(row.parts, story.emptied);
      if (!isSkipped(story, row, i) || typeof row.data === "string")
        return [{ ...row, id, at, parts }];
      // That is what it lacks.
      const { agent: _, ...data } = row.data;
      return [{ ...row, id, at, data, parts }];
    }),
    {
      type: "message",
      id: `${name}back`,
      // Version 2 lost it with all that came after it.
      at: taken - 400,
      data: { role: "user", agent: "build" },
      parts: [{ type: "text", text: "deploy the pool as before" }],
      ...ended,
    },
    ...(story.late?.length === 0
      ? []
      : firstRows({
          ...story,
          start: new Date(
            // Then it can stand before and between what version 2 has.
            story.brought === true ? Math.max(1, taken - 300_500) : wentOn(all),
          ).toISOString(),
          steps: story.late ?? [],
        })
    ).map((row, i) => ({
      ...row,
      id: `${name}late${String(i).padStart(3, "0")}`,
      ...(story.brought === true ? { written: taken + 900 } : {}),
    })),
  ];
}

/**
 * The files of a database with these tables and rows. With a log, a part of the rows is only there, older frames come
 * after the last commit, and one more change isn't finished.
 */
export function database(
  name: string,
  tables: ReadonlyArray<string>,
  rows: (put: Put) => void,
  { pageSize = 4096, log = "none" }: Kept,
): Array<LogFile> {
  const inserts: Array<readonly [string, Values]> = [];
  rows((table, row) => {
    const columns = Object.keys(row);
    inserts.push([
      `INSERT INTO \`${table}\` (${columns.map((c) => `\`${c}\``).join(",")}) VALUES (${columns.map(() => "?").join(",")})`,
      Object.values(row),
    ]);
  });
  const insert = (db: Database, some: typeof inserts) => {
    db.transaction(() => {
      for (const [sql, values] of some) db.query(sql).run(...values);
    })();
  };
  if (log === "none") {
    const db = new Database(":memory:");
    db.run(`PRAGMA page_size = ${String(pageSize)}`);
    for (const sql of tables) db.run(sql);
    insert(db, inserts);
    const bytes = db.serialize();
    db.close();
    return [{ path: name, bytes }];
  }
  const work = fs.mkdtempSync(path.join(tmpdir(), "past-database-"));
  try {
    const file = path.join(work, "a.db");
    const db = new Database(file, { create: true });
    db.run(`PRAGMA page_size = ${String(pageSize)}`);
    db.run("PRAGMA journal_mode = WAL");
    // Nothing here has to outlive a power cut, and on a busy disk each wait for it takes seconds.
    db.run("PRAGMA synchronous = OFF");
    db.run("PRAGMA wal_autocheckpoint = 0");
    for (const sql of tables) db.run(sql);
    const half = Math.floor(inserts.length / 2);
    insert(db, inserts.slice(0, half));
    db.run("PRAGMA wal_checkpoint(RESTART)");
    const step = Math.max(1, Math.floor((inserts.length - half) / 3));
    for (let i = half; i < inserts.length; i += step)
      insert(db, inserts.slice(i, i + step));
    // With so little memory, the database writes pages before the change is finished.
    db.run("PRAGMA cache_size = 1");
    db.run("BEGIN");
    db.run("CREATE TABLE unfinished (a)");
    for (let i = 0; i < 40; i++)
      db.query("INSERT INTO unfinished VALUES (?)").run("deploy ".repeat(99));
    const kept = ["", "-wal", ...(log === "shared" ? ["-shm"] : [])].map(
      (end) => ({
        path: `${name}${end}`,
        bytes: new Uint8Array(fs.readFileSync(file + end)),
      }),
    );
    db.run("ROLLBACK");
    db.close();
    return kept;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

/** The databases of OpenCode with its sessions, and those of Antigravity with the folders of its own. */
export function databasesOf(
  stories: ReadonlyArray<Story>,
  kept: Kept,
): Array<LogFile> {
  const out: Array<LogFile> = [];
  for (const [place, folder] of Object.entries(ANTIGRAVITY)) {
    const here = stories.filter(
      (s) => s.app === "antigravity" && (s.place ?? "app") === place,
    );
    if (here.length === 0) continue;
    out.push(
      ...database(
        `${folder}/conversation_summaries.db`,
        SUMMARIES,
        (put) => {
          for (const { id, start, folder: at } of here)
            put("conversation_summaries", {
              conversation_id: id,
              last_modified_time: start,
              workspace_uris: JSON.stringify([
                `file://${at.split("/").map(encodeURIComponent).join("/")}`,
              ]),
            });
        },
        kept,
      ),
    );
  }
  const all = stories.filter((story) => story.app === "opencode").map(asInLog);
  const first = all.filter(
    (story) => story.deleted !== true && story.written === "first",
  );
  const second = all.filter(
    (story) =>
      story.written !== "first" &&
      (story.deleted !== true || story.late !== undefined),
  );
  if (first.length + second.length === 0) return out;
  const rows = new Map(
    second.map((story) => [story, numbered(story, all)] as const),
  );
  const again = second.filter((story) => story.late !== undefined);
  const taken = Math.min(
    ...again.map((story) => wentOn(rows.get(story) ?? [])),
  );
  out.push(
    ...database(
      `${OPENCODE}/opencode.db`,
      [
        ...(first.length + again.length === 0
          ? []
          : [
              ...FIRST,
              ...(FIRST_INDEXES[(first.length + second.length) % 2] ?? []),
            ]),
        ...(second.length === 0 && first.length > 0 ? [] : SECOND),
        ...(second.some((story) => story.written === "apart") ? PARTS : []),
      ],
      (put) => {
        // When version 2 lacks one of these, version 1 made it later.
        for (const story of first) {
          const start = Date.parse(story.start);
          if (again.length === 0) putFirst(put, story, start);
          else if (story.brought === true)
            putFirst(
              put,
              story,
              Math.min(taken - 1, start),
              firstRows(story).map((row) => ({ ...row, written: taken + 900 })),
            );
          else putFirst(put, story, Math.max(taken, start));
        }
        for (const [story, messages] of rows)
          if (story.deleted !== true)
            putSecond(
              put,
              story,
              story.late === undefined
                ? messages
                : tookOver(story, messages, taken),
            );
        for (const story of again)
          putFirst(
            put,
            story,
            Math.min(taken - 1, Date.parse(story.start)),
            firstAgain(story, rows.get(story) ?? [], taken),
          );
        if (again.length > 0)
          put("kv", {
            key: "migration.v1-v2",
            value: '{"phase":"completed"}',
            time_created: taken,
            time_updated: taken + 100,
          });
      },
      kept,
    ),
  );
  return out;
}
