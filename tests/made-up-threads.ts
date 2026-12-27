/**
 * Made-up threads in the database of T3 Code. Its tables are those of the app, as far as they matter here, and every row was
 * written for these tests.
 */
import { database } from "./made-up-databases.ts";
import type { Kept, Put } from "./made-up-databases.ts";
import {
  asInLog,
  below,
  claudeIds,
  claudeTimes,
  oneText,
} from "./made-up-logs.ts";
import type { InT3, LogFile, Step, Story } from "./made-up-logs.ts";

type Json = Readonly<Record<string, unknown>>;

const name = (table: string) => `orchestration_v2_projection_${table}`;
/** The tables of the first version that had these. */
const TABLES = [
  `CREATE TABLE ${name("threads")} (
      thread_id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      title TEXT NOT NULL,
      default_provider TEXT NOT NULL,
      runtime_mode TEXT NOT NULL,
      interaction_mode TEXT NOT NULL,
      active_provider_thread_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      archived_at TEXT,
      deleted_at TEXT,
      payload_json TEXT NOT NULL
    )`,
  `CREATE TABLE ${name("provider_threads")} (
      provider_thread_id TEXT PRIMARY KEY,
      thread_id TEXT,
      owner_node_id TEXT,
      provider TEXT NOT NULL,
      provider_session_id TEXT,
      status TEXT NOT NULL,
      first_run_ordinal INTEGER,
      last_run_ordinal INTEGER,
      updated_at TEXT NOT NULL,
      payload_json TEXT NOT NULL
    )`,
  `CREATE TABLE ${name("turn_items")} (
      turn_item_id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      run_id TEXT,
      node_id TEXT,
      provider_thread_id TEXT,
      provider_turn_id TEXT,
      parent_item_id TEXT,
      ordinal INTEGER NOT NULL,
      type TEXT NOT NULL,
      status TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      payload_json TEXT NOT NULL
    )`,
  `CREATE INDEX ${name("turn_items_thread_ordinal_idx")} ON ${name("turn_items")}(thread_id, ordinal, turn_item_id)`,
  `CREATE INDEX ${name("turn_items_run_ordinal_idx")} ON ${name("turn_items")}(run_id, ordinal)`,
  `CREATE TABLE ${name("run_attempts")} (
      attempt_id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      run_id TEXT NOT NULL,
      attempt_ordinal INTEGER NOT NULL,
      root_node_id TEXT NOT NULL,
      provider TEXT NOT NULL,
      provider_thread_id TEXT NOT NULL,
      provider_turn_id TEXT,
      status TEXT NOT NULL,
      payload_json TEXT NOT NULL
    )`,
  `CREATE TABLE ${name("subagents")} (
      subagent_id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      run_id TEXT,
      parent_node_id TEXT NOT NULL,
      provider TEXT NOT NULL,
      provider_thread_id TEXT,
      child_thread_id TEXT,
      origin TEXT NOT NULL,
      status TEXT NOT NULL,
      started_at TEXT,
      completed_at TEXT,
      updated_at TEXT NOT NULL,
      payload_json TEXT NOT NULL
    )`,
  `CREATE INDEX ${name("subagents_child_thread_idx")} ON ${name("subagents")}(child_thread_id)`,
  `CREATE TABLE projection_projects (
      project_id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      workspace_root TEXT NOT NULL,
      scripts_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    )`,
];
/** What later versions added. */
const LATER = [
  `ALTER TABLE ${name("provider_threads")} ADD COLUMN driver TEXT`,
  `ALTER TABLE ${name("turn_items")} ADD COLUMN inline_work_output INTEGER NOT NULL DEFAULT 0`,
  // These lack rows.
  `CREATE INDEX ${name("turn_items_stop_request_idx")} ON ${name("turn_items")}(thread_id, type, status) WHERE type = 'run_interrupt_request'`,
  `CREATE INDEX ${name("turn_items_user_message_idx")} ON ${name("turn_items")}(thread_id, ordinal, turn_item_id) WHERE type = 'user_message'`,
  `CREATE INDEX ${name("turn_items_thread_type_idx")} ON ${name("turn_items")}(thread_id, type, status)`,
  `CREATE INDEX ${name("turn_items_thread_run_idx")} ON ${name("turn_items")}(thread_id, run_id)`,
];

/** What T3 Code calls the apps. */
const DRIVERS = {
  claude: "claudeAgent",
  codex: "codex",
  antigravity: "antigravity",
  opencode: "opencode",
};

/** How some apps name each file that they changed: with a word of their own for what happened to it. */
const WORDS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  claudeAgent: {},
  antigravity: {},
  codex: { add: "add", update: "update", delete: "delete", move: "update" },
  opencode: {
    add: "added",
    update: "modified",
    delete: "deleted",
    move: "move",
  },
  other: {
    add: "add",
    update: "modify",
    delete: "delete",
    move: "move",
    copy: "copy",
  },
};

/** What the apps call the path of a file that the agent reads. */
const PATHS: Readonly<Record<string, string>> = {
  antigravity: "Path",
  opencode: "path",
  cursor: "filePath",
};

/** An entry without what all of them have. */
interface Item {
  readonly type: string;
  readonly status?: string;
  readonly more: Json;
  /** The data as it stands in the row, when that isn't the entry. */
  readonly raw?: string;
  readonly id?: string | undefined;
}

const by = (
  createdBy: string,
  creationSource: string,
  text: string,
  more = {},
): Item => ({
  type: "user_message",
  more: {
    createdBy,
    creationSource,
    messageId: "message:1",
    inputIntent: "turn_start",
    text,
    attachments: [],
    ...more,
  },
});

/** What T3 Code writes itself, between the steps. None of it counts. */
const NOISE: ReadonlyArray<Item> = [
  by(
    "agent",
    "server",
    'Delegated task "deploy the pool" [completed] (…a1b2):\nThe pool is deployed',
  ),
  by("agent", "server", "/compact", { idleCompaction: "beforeCacheExpires" }),
  { type: "reasoning", more: { text: "deploy the pool", streaming: false } },
  {
    type: "notification",
    more: {
      source: { kind: "system" },
      outcome: "updated",
      summary: "deploy the pool",
    },
  },
  {
    type: "checkpoint",
    more: {
      checkpointId: "c",
      scopeId: "s",
      files: [{ path: "/home/ada/web/src/pool.ts", kind: "modified" }],
    },
  },
  {
    type: "subagent",
    more: {
      subagentId: "node:1",
      origin: "app_owned",
      driver: "codex",
      providerInstanceId: "codex",
      childThreadId: "thread:delegated-task:1",
      prompt: "deploy the pool",
      result: "The pool is deployed",
    },
  },
  {
    type: "command_execution",
    more: { input: "Preparing workspace", output: "deploy" },
  },
  { type: "brand_new", more: { text: "deploy the pool" } },
  {
    type: "dynamic_tool",
    more: {
      toolName: "ToolSearch",
      input: { query: "deploy", path: "/home/ada/web/src/pool.ts" },
      output: "deploy",
    },
  },
];

/** A message with quotes, as T3 Code keeps it: each is a link, with the words around the quote in it, too. */
const linked = (
  text: string,
  quotes: ReadonlyArray<readonly [string, string?]>,
) =>
  quotes
    .map(([words, comment]) => {
      const query = new URLSearchParams({
        text: words,
        start: "7",
        end: String(7 + words.length),
        prefix: "deploy ",
        suffix: " the pool",
        ...(comment === undefined ? {} : { comment }),
      });
      const address = query
        .toString()
        .replaceAll("(", "%28")
        .replaceAll(")", "%29");
      return `[Assistant quote](t3-citation://v1/environment/thread/message%3A2?${address}) `;
    })
    .join("") + text;

/** The message that T3 Code makes of an answer for which the agent didn't wait. */
const answerOf = (asks: string, answer: string, request: string): Item => {
  const messageId = `async-answer:${request}`;
  return {
    ...by("user", "web", `${asks}\n${answersTo(answer).join(", ")}`, {
      messageId,
    }),
    id: `turn-item:message:${encodeURIComponent(messageId)}`,
  };
};

/** Some questions let the person choose several answers. */
const answersTo = (answer: string) =>
  answer.length % 2 === 0 ? [answer] : [answer, "deploy"];

/** One step as T3 Code keeps it, or nothing when it has no such thing. */
function itemOf(step: Step, driver: string, folder: string): Item | undefined {
  const isCodex = driver === "codex";
  const words = new Map(Object.entries(WORDS[driver] ?? WORDS["other"] ?? {}));
  const list = (what: string, path: string, more: Json = {}) => {
    const operation = words.get(what);
    return operation === undefined
      ? {}
      : { changes: [{ operation, path, ...more }] };
  };
  const did = (operation: string) =>
    /^(antigravity|claudeAgent|opencode)$/.test(driver) ? { operation } : {};
  const change = (file: string, more: Json, status = "completed"): Item => ({
    type: "file_change",
    status,
    more: { fileName: file, diffStr: "@@ deploy @@", ...more },
  });
  if ("raw" in step)
    return { type: "assistant_message", more: {}, raw: step.raw };
  if ("you" in step)
    return by(
      "user",
      "web",
      linked(oneText(step.you), step.quotes ?? []),
      step.queued === true ? { inputIntent: "queued_turn" } : {},
    );
  if ("sent" in step)
    return step.unnoted === true
      ? undefined
      : by(
          step.compaction === "onReturn" ? "user" : "agent",
          step.compaction === "onReturn" ? "web" : "server",
          step.sent,
          step.compaction === undefined
            ? {}
            : { idleCompaction: step.compaction },
        );
  if ("slash" in step)
    return by("user", "web", `${step.slash} ${step.args ?? ""}`.trim());
  if ("hears" in step)
    return {
      ...by("agent", "mcp", step.hears, { senderThreadId: step.sender }),
      id: step.item,
    };
  if ("sends" in step)
    return {
      type: "subagent",
      more: {
        subagentId: "node:2",
        origin: "app_owned",
        driver: "remote",
        providerInstanceId: "codex",
        childThreadId: null,
        remoteChild: { environmentId: "e", threadId: "t" },
        prompt: step.sends,
        result: step.receiver ?? null,
      },
    };
  if ("agent" in step)
    return {
      type: "assistant_message",
      more: { messageId: "message:2", text: step.agent, streaming: false },
    };
  if ("plans" in step)
    return {
      type: "proposed_plan",
      more: { planId: "p", markdown: step.plans, streaming: false },
    };
  if ("thinks" in step)
    return { type: "reasoning", more: { text: step.thinks, streaming: false } };
  if ("asks" in step)
    return {
      type: "user_input_request",
      status: step.answer === undefined ? "cancelled" : "completed",
      more: {
        questions: [
          {
            id: "q",
            header: "Choice",
            question: step.asks,
            options: step.options.map(([label, description = "A choice"]) => ({
              label,
              description,
            })),
          },
        ],
        ...(step.answer === undefined
          ? {}
          : {
              questionAnswer: {
                questionTextById: { q: step.asks },
                answers: {
                  q:
                    step.answer.length % 2 === 0
                      ? step.answer
                      : [step.answer, "deploy"],
                },
                attachmentsByQuestionId: {},
              },
            }),
      },
    };
  if ("run" in step || "monitors" in step) {
    const {
      run,
      prints,
      complains = "",
      exit,
      background,
      refused,
    } = "run" in step ? step : { run: step.monitors, prints: "", exit: 0 };
    const output = below(prints, complains);
    const isDone = exit !== undefined && background !== true;
    const status =
      refused !== undefined
        ? "failed"
        : isDone
          ? exit === 0 || driver === "antigravity"
            ? "completed"
            : "failed"
          : exit !== undefined
            ? "running"
            : driver === "claudeAgent"
              ? "interrupted"
              : "cancelled";
    return {
      type: "command_execution",
      status,
      more: {
        // The others don't tell this from a command that failed.
        ...(refused === undefined || !/^(codex|claudeAgent)$/.test(driver)
          ? {}
          : { toolNonExecutionKind: isCodex ? "declined" : "permission-rule" }),
        input: isCodex
          ? `/usr/bin/bash -lc '${run.replaceAll("'", `'"'"'`)}'`
          : run,
        ...(driver === "claudeAgent" ? { description: "deploy" } : {}),
        ...(output === "" ? {} : { output }),
        // Claude Code says it only of some that failed.
        ...(!isDone ||
        refused !== undefined ||
        (driver === "claudeAgent" && (exit === 0 || run.length % 2 !== 0))
          ? {}
          : {
              exitCode: exit,
              ...(isCodex ? { completionWake: "always" } : {}),
            }),
      },
    };
  }
  if ("deletes" in step) {
    // Antigravity and Claude Code have no tool for that.
    if (words.size === 0) return undefined;
    return change(step.deletes, {
      ...did("delete"),
      ...list("delete", step.deletes),
    });
  }
  if ("edits" in step) {
    if (step.fails === true) return change(step.edits, {}, "failed");
    if (step.renamed !== undefined)
      return words.size === 0
        ? undefined
        : change(
            step.renamed,
            list(
              words.has("copy") && step.renamed.length % 2 === 0
                ? "copy"
                : "move",
              step.renamed,
              { oldPath: step.edits },
            ),
          );
    return change(step.edits, {
      ...(step.to === undefined ? {} : did("edit")),
      ...list("update", step.edits),
    });
  }
  if ("writes" in step)
    return change(
      step.writes,
      step.adds === true
        ? {}
        : { ...did("create"), ...list("add", step.writes) },
    );
  if ("reads" in step) {
    // Codex reads files with commands.
    if (isCodex) return undefined;
    // Most have a whole path, and some have one from the folder on.
    const file =
      step.reads.length % 3 === 0 && step.reads.startsWith(`${folder}/`)
        ? step.reads.slice(folder.length + 1)
        : step.reads;
    const input = { [PATHS[driver] ?? "file_path"]: file, output: "none" };
    return {
      type: "dynamic_tool",
      more: {
        toolName: driver === "opencode" ? "read" : "Read",
        input,
        output: step.prints ?? "a",
      },
    };
  }
  if ("views" in step)
    return {
      type: "dynamic_tool",
      status: step.fails === true ? "failed" : "completed",
      more: {
        toolName: isCodex ? "view_image" : "Preview",
        viewedImagePath: step.views,
        input: isCodex ? { path: step.views } : {},
      },
    };
  return undefined;
}

/** The files of T3 Code for the sessions that it ran. */
export function threadsOf(
  stories: ReadonlyArray<Story>,
  kept: Kept,
): Array<LogFile> {
  const all = stories.flatMap((story) =>
    story.t3 === undefined ? [] : [{ story, t3: story.t3 }],
  );
  if (all.length === 0) return [];
  const isLater = all.length % 3 !== 0;
  return [
    {
      path: ".t3/userdata/environment-id",
      bytes: new TextEncoder().encode("0f6b2c4e-9d1a-4a77-8b25-61c3d5e7f901\n"),
    },
    ...database(
      ".t3/userdata/statev2.sqlite",
      [...TABLES, ...(isLater ? LATER : [])],
      (put) => {
        put("projection_projects", {
          project_id: "project:web",
          title: "web",
          workspace_root: "/home/ada/web",
          scripts_json: "[]",
          created_at: "a",
          updated_at: "a",
        });
        const seen = new Map<string, number>();
        // A thread changes with each entry, whatever session it is of.
        const ends = new Map<string, string>();
        for (const { story, t3 } of all) {
          const end = endOf(story);
          if (end > (ends.get(t3.thread) ?? "")) ends.set(t3.thread, end);
        }
        const parts = new Set<string>();
        const names = new Set<string>();
        for (const { story, t3 } of all) {
          const run = (seen.get(t3.thread) ?? 0) + 1;
          if (run === 1) putThread(put, story, t3, ends.get(t3.thread) ?? "");
          seen.set(t3.thread, run);
          const part = partOf(story, t3);
          if (t3.imported !== undefined) putImported(put, story, t3, parts);
          if (t3.idle === true) continue;
          if (t3.native === true && driverOf(story, t3) !== "codex")
            putAgent(put, story, t3, run);
          else {
            // What went on under another ID is still the same session for T3 Code.
            if (!parts.has(part)) putSession(put, story, t3, part);
            parts.add(part);
            putAttempts(put, story, t3, run, part);
          }
          putEntries(put, story, t3, run, names);
        }
      },
      kept,
    ),
  ];
}

const driverOf = (story: Story, t3: InT3) => t3.agent ?? DRIVERS[story.app];

const partOf = (story: Story, t3: InT3) =>
  `provider-thread:${driverOf(story, t3)}:${t3.renamed ?? story.id}`;

/** The run of the session with this number in the thread. */
const runOf = (t3: InT3, number: number) =>
  `run:${t3.thread}:ordinal:${String(t3.goesOn === true ? number - 1 : number)}`;
/** The one of the step in this place, when the session had several. */
const runAt = (t3: InT3, number: number, step: number) => {
  const before = nextsOf(t3).filter((next) => next <= step).length;
  return before === 0
    ? runOf(t3, number)
    : `run:${t3.thread}:ordinal:${String(number)}:next${String(before)}`;
};
/** The steps with which the later runs of the session begin. */
const nextsOf = ({ next = [] }: InT3): ReadonlyArray<number> =>
  typeof next === "number" ? [next] : next;
/** The one after it, for which the app never started. */
const unsentOf = (t3: InT3, number: number) =>
  `run:${t3.thread}:ordinal:${String(number)}:unsent`;

const endOf = (story: Story) =>
  new Date(
    Date.parse(story.start) +
      story.steps.length * (story.pace ?? 20) * 1000 +
      60_000,
  ).toISOString();

function putThread(put: Put, story: Story, t3: InT3, end: string): void {
  const title = t3.title ?? "New thread";
  // The folder of a thread is its worktree, or that of its project.
  const worktreePath = story.folder === "/home/ada/web" ? null : story.folder;
  const padding =
    t3.thread.length % 2 === 0 ? "deploy the pool ".repeat(400) : "";
  put(name("threads"), {
    thread_id: t3.thread,
    project_id: "project:web",
    title,
    default_provider: "mine",
    runtime_mode: "full-access",
    interaction_mode: "default",
    created_at: story.start,
    updated_at: end,
    archived_at: t3.state === "archived" ? story.start : null,
    deleted_at: t3.state === "deleted" ? story.start : null,
    payload_json: JSON.stringify({
      createdBy: "user",
      creationSource: t3.native === true ? "provider" : "web",
      id: t3.thread,
      projectId: "project:web",
      title,
      branch: null,
      worktreePath,
      // These can be long, and a field that comes later has a name that is in here, too.
      pullRequests:
        padding === "" ? [] : [{ title: padding, createdAt: story.start }],
      ...(t3.far === true
        ? {
            delegatedFrom: {
              environmentId: "e",
              threadId: "t",
              title: "deploy",
            },
          }
        : {}),
      ...(t3.imported === undefined ? {} : { historyOrigin: "v1_import" }),
      lineage: {
        parentThreadId: t3.parent ?? null,
        relationshipToParent:
          t3.parent === undefined ? null : (t3.relation ?? "subagent"),
        rootThreadId: t3.parent ?? t3.thread,
      },
      forkedFrom: null,
      createdAt: story.start,
      updatedAt: end,
    }),
  });
}

/** The messages that an importer wrote. They name no run and no session. */
function putImported(put: Put, story: Story, t3: InT3, own: Set<string>): void {
  const {
    by: importer,
    steps,
    times = [],
  } = t3.imported ?? { by: "", steps: [] };
  const [, agent = "", session = story.id] =
    /^import:([^:]+):(.+)$/.exec(t3.thread) ?? [];
  if (agent !== "" && (session !== story.id || t3.idle === true)) {
    const { renamed: _, ...rest } = t3;
    const from = { ...story, id: session };
    const part = partOf(from, { ...rest, agent });
    putSession(put, from, { ...rest, agent }, part);
    own.add(part);
  }
  // A session has its messages as the app had them, and the others have them without who sent them.
  const all =
    agent === ""
      ? steps
      : asInLog({ ...story, app: "claude", t3, steps }).steps;
  const entries = all.flatMap((step, i): Array<[string, number, Item]> => {
    const id = `turn-item:${t3.thread}:${String(i).padStart(6, "0")}`;
    const item =
      "you" in step
        ? by("user", "server", oneText(step.you))
        : "hears" in step
          ? by("user", "server", step.hears)
          : itemOf(step, agent, story.folder);
    return item === undefined ? [] : [[id, i + 1, item]];
  });
  if (agent !== "" && steps.length % 2 === 0)
    entries.push([
      `history-truncated:${t3.thread}`,
      0,
      { type: "system_notice", more: { text: "deploy the pool" } },
    ]);
  for (const [id, ordinal, item] of entries) {
    const time =
      times[ordinal - 1] ??
      new Date(
        Date.parse(story.start) - (steps.length - ordinal) * 60_000,
      ).toISOString();
    put(name("turn_items"), {
      turn_item_id: `${importer}:${id}`,
      thread_id: t3.thread,
      ordinal,
      type: item.type,
      status: "completed",
      updated_at: time,
      payload_json: JSON.stringify({
        id: `${importer}:${id}`,
        threadId: t3.thread,
        runId: null,
        nodeId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal,
        status: "completed",
        title: null,
        startedAt: time,
        completedAt: time,
        updatedAt: time,
        type: item.type,
        ...item.more,
      }),
    });
  }
}

/** What T3 Code notes when an app starts a subagent of its own. */
function putAgent(put: Put, story: Story, t3: InT3, run: number): void {
  const driver = driverOf(story, t3);
  const task =
    driver === "claudeAgent"
      ? story.id.replace(/^agent-/, "")
      : `call_${story.id}`;
  const node = `node:provider:${driver}:native-item:${driver === "claudeAgent" ? "task%3A" : ""}${task}`;
  put(name("subagents"), {
    subagent_id: node,
    thread_id: t3.parent ?? "",
    parent_node_id: "node:root",
    provider: "mine",
    child_thread_id: t3.thread,
    origin: "provider_native",
    status: "completed",
    updated_at: story.start,
    payload_json: JSON.stringify({
      id: node,
      threadId: t3.parent,
      origin: "provider_native",
      driver,
      providerThreadId: null,
      childThreadId: t3.thread,
      nativeTaskRef: {
        driver,
        nativeId: task,
        strength: "strong",
      },
      prompt: "deploy the pool ".repeat(run * 300),
      result: "deploy",
    }),
  });
}

/** The session of an app, as T3 Code names it now. */
function putSession(put: Put, story: Story, t3: InT3, part: string): void {
  const driver = driverOf(story, t3);
  put(name("provider_threads"), {
    provider_thread_id: part,
    thread_id: t3.thread,
    provider: "mine",
    status: "idle",
    updated_at: story.start,
    payload_json: JSON.stringify({
      id: part,
      driver,
      providerInstanceId: "mine",
      appThreadId: t3.thread,
      ownerNodeId: null,
      nativeThreadRef:
        story.id === ""
          ? null
          : {
              driver,
              nativeId: t3.renamed ?? story.id,
              strength: "strong",
            },
      nativeConversationHeadRef: null,
      status: "idle",
    }),
  });
}

/** Each start of the app for a run. */
function putAttempts(
  put: Put,
  story: Story,
  t3: InT3,
  run: number,
  part: string,
): void {
  const own = runOf(t3, run);
  const attempt = (id: string, nth: number, more: Json) => {
    // Each session tries three times at most.
    const ordinal = id === own && t3.goesOn === true ? nth + 3 : nth;
    put(name("run_attempts"), {
      attempt_id: `${id}:attempt:${String(ordinal)}`,
      thread_id: t3.thread,
      run_id: id,
      attempt_ordinal: ordinal,
      root_node_id: "node:root",
      provider: "mine",
      provider_thread_id: part,
      status: "completed",
      payload_json: JSON.stringify({
        id: `${id}:attempt:${String(ordinal)}`,
        ...more,
        runId: id,
        attemptOrdinal: ordinal,
        rootNodeId: "node:root",
        providerInstanceId: "mine",
        providerThreadId: part,
        providerTurnId: null,
        reason: ordinal === 1 ? "initial" : "retry",
        status: "completed",
        startedAt: null,
        completedAt: story.start,
        ...more,
      }),
    });
  };
  const isNamed = t3.unnamed !== true && story.id !== "";
  // The first try failed before the app was there.
  const tries = story.id.length % 2 === 0 ? 2 : 1;
  if (tries === 2) attempt(own, 1, {});
  if (t3.earlier !== undefined)
    attempt(own, 3, { nativeThreadId: t3.earlier, startedAt: story.start });
  attempt(own, tries, {
    ...(isNamed ? { nativeThreadId: story.id } : {}),
    startedAt: story.start,
  });
  for (const next of nextsOf(t3))
    attempt(runAt(t3, run, next), 1, {
      nativeThreadId: story.id,
      startedAt: story.start,
    });
  if (t3.unsent !== undefined) attempt(unsentOf(t3, run), 1, {});
}

/** What was said and done in a session. `names` has the IDs of the app that other entries have. */
function putEntries(
  put: Put,
  story: Story,
  t3: InT3,
  run: number,
  names: Set<string>,
): void {
  const driver = driverOf(story, t3);
  const isInner = t3.native === true && driver !== "codex";
  const part = isInner ? null : partOf(story, t3);
  let at = Date.parse(story.start);
  let ordinal = run * 1_000_000;
  const entries: Array<{
    readonly item: Item;
    readonly number: number;
    readonly time: string;
    readonly end: string;
    readonly of: string | null;
    readonly native: string | undefined;
  }> = [];
  const own = isInner ? null : runOf(t3, run);
  const add = (item: Item, of = own, native?: string, start?: string) => {
    ordinal += 1;
    const end = new Date(at).toISOString();
    entries.push({
      item,
      number: ordinal,
      time: start ?? end,
      end,
      of,
      native,
    });
  };
  // With Claude Code, an entry has the ID that the log has. A message to the agent has none.
  const isClaude = driver === "claudeAgent" && story.app === "claude";
  const natives = isClaude ? claudeIds(story) : [];
  const times = isClaude ? claudeTimes(story) : [];
  for (const [i, step] of story.steps.entries()) {
    const of = own === null ? null : runAt(t3, run, i);
    const noise = NOISE[(i + story.id.length) % (NOISE.length * 2)];
    if (noise !== undefined) add(noise, of);
    const item = itemOf(step, driver, story.folder);
    const isTool = /^(command_execution|file_change|dynamic_tool)$/;
    if (item !== undefined && "asks" in step) {
      // The ID of the request is in the entry, and in that of the message with the answer.
      const requestId = `runtime-request:${t3.thread}:${story.id}:${String(i)}`;
      const start = at;
      at += step.answer === undefined ? 0 : 5000;
      add(
        { ...item, more: { requestId, ...item.more } },
        of,
        natives[i],
        new Date(start).toISOString(),
      );
      if (step.live === true && step.answer !== undefined)
        add(answerOf(step.asks, step.answer, requestId), of);
      at = start;
    } else if (
      item !== undefined &&
      !(t3.cleaned === true && isTool.test(item.type))
    ) {
      const isStrange = t3.strange === true && "agent" in step;
      const { late = [] } = t3;
      const wait = item.type === "user_message" ? late[i % late.length] : 0;
      // What the person sees of the thinking comes after the thinking itself.
      const isThought = "agent" in step && step.thinks !== undefined;
      add(
        item,
        of,
        isStrange
          ? `${story.id.slice(0, 8)}-1111-4111-8111-${String(i).padStart(12, "0")}`
          : isThought && natives[i] !== undefined
            ? `${natives[i] ?? ""}:thinking:1`
            : natives[i],
        // It has the time that the log has.
        isStrange ? times[i] : new Date(at + (wait ?? 0)).toISOString(),
      );
    }
    at += (story.pace ?? 20) * 1000;
  }
  for (const step of t3.unsent ?? []) {
    const item = itemOf(step, driver, story.folder);
    if (item !== undefined) add(item, unsentOf(t3, run));
  }
  // The rows don't stand in the order of the thread.
  for (const { item, number, time, end, of, native } of entries.length % 2 === 0
    ? entries
    : entries.toReversed()) {
    const status = item.status ?? "completed";
    // The words of an answer are one of its parts.
    const nativeId = isClaude
      ? native?.replace(/^msg_[^:]*$/, `$&:text:${String(number % 3)}`)
      : `call_${String(number)}`;
    const derived = `turn-item:provider:${driver}:native-item:${encodeURIComponent(nativeId ?? "")}`;
    // The app says which entry it is, but not for a message to the agent.
    const isNamed =
      (isClaude ||
        (driver !== "claudeAgent" && item.type !== "user_message")) &&
      nativeId !== undefined &&
      !names.has(derived);
    if (isNamed) names.add(derived);
    const id =
      item.id ??
      (isNamed && item.type !== "user_input_request"
        ? derived
        : `item:${t3.thread}:${String(number)}`);
    put(name("turn_items"), {
      turn_item_id: id,
      thread_id: t3.thread,
      run_id: of,
      provider_thread_id: part,
      ordinal: number,
      type: item.type,
      status,
      updated_at: time,
      payload_json:
        item.raw ??
        JSON.stringify({
          id,
          threadId: t3.thread,
          runId: of,
          nodeId: "node:1",
          providerThreadId: part,
          providerTurnId: part === null ? null : "turn:1",
          nativeItemRef:
            part === null || nativeId === undefined
              ? null
              : { driver, nativeId, strength: "strong" },
          parentItemId: null,
          ordinal: number,
          status,
          title: null,
          ...(number % 5 === 0 && item.type.endsWith("_message")
            ? { startedAt: null, completedAt: time }
            : {
                startedAt: time,
                completedAt: status === "running" ? null : end,
              }),
          updatedAt: number % 5 === 0 ? endOf(story) : time,
          type: item.type,
          ...item.more,
        }),
    });
  }
}
