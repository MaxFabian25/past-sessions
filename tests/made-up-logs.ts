/**
 * Made-up agent logs in the formats of Claude Code, Codex and Antigravity. Nothing here comes from a real session: the shapes were
 * read from the apps' own files, and every word was written for these tests. `made-up-databases.ts` has OpenCode,
 * `made-up-threads.ts` has T3 Code, and `files.ts` gives the files of any session.
 */
import { zstdCompressSync } from "node:zlib";

export type Step =
  /**
   * A list stands for a message with a picture between its texts. T3 Code put `above` over the message and `below` under
   * it, and the app has all of it as one. With `quotes`, the message starts with words of the agent, each with what the
   * person wrote about it. `skill` is the name of one that is in it as `$review`, and T3 Code starts that in Claude Code.
   */
  | {
      readonly you: string | ReadonlyArray<string>;
      readonly skill?: string;
      readonly queued?: boolean;
      readonly above?: string;
      readonly below?: string;
      readonly quotes?: ReadonlyArray<readonly [string, string?]>;
    }
  /**
   * T3 Code sent this itself. `compaction` says when it shortens a waiting session. Its database doesn't have one that is
   * `unnoted`.
   */
  | {
      readonly sent: string;
      readonly compaction?: "beforeCacheExpires" | "onReturn";
      readonly unnoted?: boolean;
    }
  /** With `thinks`, Claude thinks that, and says the rest as its next thought. */
  | { readonly agent: string; readonly thinks?: string }
  | { readonly thinks: string }
  | { readonly slash: string; readonly args?: string }
  | {
      readonly asks: string;
      readonly options: ReadonlyArray<readonly [string, string?]>;
      readonly answer?: string;
      /** T3 Code: the agent didn't wait for the answer, so there is a message with it, too. */
      readonly live?: boolean;
    }
  | { readonly plans: string }
  | {
      readonly run: string;
      readonly prints: string;
      /** What it printed to standard error. */
      readonly complains?: string;
      /** Absent for a command that never finished. */
      readonly exit?: number;
      /** The app called this exit status fine, and left the number out. */
      readonly fine?: boolean;
      readonly background?: boolean;
      /** Antigravity: the app says later how the command ended that it left running. */
      readonly later?: boolean;
      /** Antigravity: a line that only says that the command isn't done comes before its result. */
      readonly waits?: boolean;
      /** Who refused it, so that it never ran. */
      readonly refused?: "person" | "hook" | "rule" | "app";
    }
  | { readonly monitors: string }
  /** A command that the person ran with `!`. */
  | {
      readonly byHand: string;
      readonly prints?: string;
      readonly complains?: string;
    }
  | {
      readonly edits: string;
      readonly to?: string;
      readonly renamed?: string;
      readonly fails?: boolean;
    }
  /** `adds`: Antigravity adds to a file that is there, and OpenCode replaces one. */
  | { readonly writes: string; readonly to?: string; readonly adds?: boolean }
  | { readonly deletes: string }
  | { readonly reads: string; readonly prints?: string }
  /** The agent looks at a picture. */
  | { readonly views: string; readonly fails?: boolean }
  /** The next steps happen in this folder. */
  | { readonly goes: string }
  /**
   * Antigravity, OpenCode and T3 Code: a message to another agent, and one from another agent. The other apps leave these
   * out here. In T3 Code the first is a task for an agent on another computer, and `receiver` is its answer. With `item`,
   * T3 Code passed the second one on to any app, and that is the ID of its own entry. Codex gets only the ID. With `bare`,
   * no line above it says who sent it, as in the first versions, and still above a command.
   */
  | { readonly sends: string; readonly receiver?: string }
  | {
      readonly hears: string;
      readonly sender: string;
      readonly item?: string;
      readonly bare?: boolean;
      readonly skill?: string;
    }
  /** A line that is put in the file as it is. */
  | { readonly raw: string };

/**
 * Versions of Codex, one for each form that its logs had. `docs/codex-logs.md` says what each of them wrote and which
 * tags of its source that was read at.
 */
export const VERSIONS = [
  "0.62",
  "0.98",
  "0.110",
  "0.128",
  "0.130",
  "0.137",
  "0.144",
  "0.180",
] as const;
export type Version = (typeof VERSIONS)[number];

/** How T3 Code ran a session. */
export interface InT3 {
  /** The thread's ID. Sessions with the same one ran in the same thread, one after the other. */
  readonly thread: string;
  readonly title?: string;
  /** The thread that this one comes from, and how. An agent there started it when `relation` is absent. */
  readonly parent?: string;
  readonly relation?: "fork";
  /** An agent on another computer started it. */
  readonly far?: boolean;
  /** The app made this one for a subagent of its own. */
  readonly native?: boolean;
  readonly state?: "archived" | "deleted";
  /** The app, as T3 Code names it, when it is none that `past` has a reader for. */
  readonly agent?: string;
  /** The app's own log isn't there. */
  readonly gone?: boolean;
  /** The app went on under this ID. T3 Code then has the old one only with the runs. */
  readonly renamed?: string;
  /** A run after this session's that the app never started for. Only T3 Code has that. */
  readonly unsent?: ReadonlyArray<Step>;
  /** The app was started for the same run in this session before. */
  readonly earlier?: string;
  /** This session went on with the run of the one before in the same thread, when another app couldn't. */
  readonly goesOn?: boolean;
  /** T3 Code didn't note in which session the run was. */
  readonly unnamed?: boolean;
  /**
   * What T3 Code took over from elsewhere before the first run, and with which of its importers. The ID of a thread that
   * it made for a session of an app is `import:APP:SESSION`, with its own name for the app.
   */
  readonly imported?: {
    readonly by: Importer;
    readonly steps: ReadonlyArray<Step>;
    /** When each was in the session. A minute apart, up to the start of this one, when it is absent. */
    readonly times?: ReadonlyArray<string>;
  };
  /** Nobody went on with the thread since then, so nothing of this story is in it. */
  readonly idle?: boolean;
  /** The next run of the same session begins with the step in this place, or a run with each of these. */
  readonly next?: number | ReadonlyArray<number>;
  /**
   * How many milliseconds after the line in the log T3 Code notes each message to the agent, or before it with a minus. The
   * first again after the last. At the same time when it is absent.
   */
  readonly late?: ReadonlyArray<number>;
  /** T3 Code threw away its commands and changed files, as it does some days or weeks later. */
  readonly cleaned?: boolean;
  /** Its answers have an ID that no log has. T3 Code gives some of Claude Code's such a one. */
  readonly strange?: boolean;
}

/** From its own first version, from another computer, and from a session of an app on this one. */
export const IMPORTERS = [
  "migration:v1",
  "thread-import:v1",
  "agent-session-import:v2",
] as const;
export type Importer = (typeof IMPORTERS)[number];

export interface Story {
  readonly app: "claude" | "codex" | "antigravity" | "opencode";
  readonly t3?: InT3;
  /** For Claude Code: which program ran it. When it is absent, T3 Code did with `t3`, and otherwise the person. */
  readonly entrypoint?: string;
  /** For Codex. The newest one when it is absent. */
  readonly version?: Version;
  /** For Antigravity: where the session ran. In the app itself when it is absent. */
  readonly place?: "app" | "cli" | "t3";
  /** For OpenCode: version 1 wrote it, or version 2 with the parts of a message inside it, or in a table of their own. */
  readonly written?: "first" | "inside" | "apart";
  /** For OpenCode: the session that this one goes on from, with copies of its messages. */
  readonly from?: string;
  /**
   * For OpenCode: someone deleted the session, and only the copies of its messages are left. When version 2 had taken it
   * over, version 1 still has it.
   */
  readonly deleted?: boolean;
  /** For OpenCode: how many messages are left after someone took the others back. Another session can still have copies. */
  readonly left?: number;
  /**
   * For OpenCode: how many messages are from a release of 2025. Version 2 can't read the agent's, nor the person's in the
   * first half, and skipped them when it took the session over.
   */
  readonly early?: number;
  /** For OpenCode: what version 1 added after version 2 had taken the session over. */
  readonly late?: ReadonlyArray<Step>;
  /** For OpenCode: version 1 has that, or all of the session, from another computer, with its old times. */
  readonly brought?: boolean;
  /** For OpenCode: what someone threw away in the tables of version 1, once version 2 had the session. */
  readonly emptied?: "parts" | "outputs" | "fields";
  /** For OpenCode: version 1 was still at the last answers when version 2 took the session over, and ended them after that. */
  readonly running?: boolean;
  readonly id: string;
  readonly folder: string;
  readonly title?: string;
  readonly start: string;
  /** Seconds between two steps. */
  readonly pace?: number;
  /** The session that started this one as a subagent. */
  readonly parent?: string;
  readonly archived?: boolean;
  readonly compressed?: boolean;
  readonly steps: ReadonlyArray<Step>;
}

export interface LogFile {
  readonly path: string;
  readonly bytes: Uint8Array;
}

type Json = Readonly<Record<string, unknown>>;

const encoder = new TextEncoder();

export function clock(story: Story) {
  let at = Date.parse(story.start);
  return () => {
    const now = new Date(at).toISOString();
    at += (story.pace ?? 20) * 1000;
    return now;
  };
}

const REFUSALS = {
  person:
    "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file).",
  hook: "PreToolUse:Bash hook error: [check.sh]: Not here",
  rule: "Permission to use Bash with command x has been denied.",
  app: "<tool_use_error>InputValidationError: Bash failed</tool_use_error>",
};

/** What Codex told the model about a refused `command` before 0.158, in the words of its source. */
function refusal(
  by: keyof typeof REFUSALS,
  command: string,
  minor: number,
): string {
  if (by === "hook")
    return `Command blocked by PreToolUse hook: Not here. Command: ${command}`;
  const why = {
    person: "rejected by user",
    rule: `\`${command}\` rejected: blocked by policy`,
    app:
      minor < 110
        ? "approval policy is Never; reject command — you should not ask for escalated permissions if the approval policy is Never"
        : "This action was rejected due to unacceptable risk.\nReason: It deletes files",
  }[by];
  // These versions have the command in `exec_command`, which puts Rust's way to write a value around the reason.
  if (minor === 128 || minor === 130)
    return `exec_command failed for \`${command}\`: CreateProcess { message: ${JSON.stringify(`Rejected(${JSON.stringify(why)})`)} }`;
  return by === "person" ? `exec command ${why}` : why;
}

/** What Codex and Claude Code show as one text. */
export const oneText = (texts: string | ReadonlyArray<string>) =>
  typeof texts === "string" ? texts : texts.join("\n");

export const below = (...texts: ReadonlyArray<string>) =>
  texts.filter((text) => text !== "").join("\n");

/** A message with quotes, as T3 Code writes it for an app. */
function quoting(
  text: string,
  quotes: ReadonlyArray<readonly [string, string?]>,
): string {
  if (quotes.length === 0) return text;
  const list = quotes.map(([words, comment], i) => ({
    id: `assistant-quote-${String(i + 1)}`,
    citation: {
      v: 1,
      text: words,
      ...(comment === undefined ? {} : { comment }),
    },
  }));
  const data = JSON.stringify(list, null, 2).replaceAll(
    "<",
    String.raw`\u003c`,
  );
  return `${list.map(({ id }) => `[${id}] `).join("")}${text}\n\n<assistant_citations>\nThe following excerpts were selected.\n${data}\n</assistant_citations>`;
}

const skillOf = ({ skill }: { readonly skill?: string }) =>
  skill === undefined ? {} : { skill };

/** What the app itself has of a session that T3 Code ran. */
export const asInLog = (story: Story): Story => ({
  ...story,
  steps: story.steps.map((step): Step => {
    if ("sent" in step) return { you: step.sent };
    if ("hears" in step && step.bare === true)
      return { you: step.hears, ...skillOf(step) };
    if ("you" in step) {
      const { above, below: under, quotes } = step;
      if (above === undefined && under === undefined && quotes === undefined)
        return step;
      const own = quoting(oneText(step.you), quotes ?? []);
      return {
        you: [
          above === undefined ? own : `${above}\n\nUser message:\n${own}`,
          ...(under === undefined ? [] : [under]),
        ].join("\n\n"),
        queued: step.queued ?? false,
        ...skillOf(step),
      };
    }
    if (!("hears" in step) || step.item === undefined) return step;
    const pointer = {
      threadId: story.t3?.thread ?? "a",
      itemId: step.item,
      maxCharsPerItem: 20_000,
    };
    return {
      you: `[T3 Code: the agent in T3 thread ${JSON.stringify(step.sender)} sent this message, not the user.]\n\n${
        story.app === "codex"
          ? `Read the message with t3_thread_read ${JSON.stringify(pointer)}`
          : step.hears
      }`,
    };
  }),
});

/** `starts` gets how many lines there were before each step. */
function claudeLines(story: Story, starts: Array<number> = []): Array<string> {
  const next = clock(story);
  const lines: Array<string> = [];
  let count = 0;
  let parentUuid: string | null = null;
  let folder = story.folder;
  const put = (record: Json) => lines.push(JSON.stringify(record));
  const uuid = () =>
    `${story.id.slice(0, 8)}-0000-4000-8000-${String(++count).padStart(12, "0")}`;
  const envelope = (record: Json) => {
    const id = uuid();
    put({
      parentUuid,
      isSidechain: story.parent !== undefined,
      ...(story.parent === undefined ? {} : { agentId: story.id }),
      ...record,
      uuid: id,
      userType: "external",
      entrypoint:
        story.entrypoint ?? (story.t3 === undefined ? "cli" : "t3-code"),
      cwd: folder,
      sessionId: story.parent ?? story.id,
      version: "2.1.357",
      gitBranch: "main",
    });
    parentUuid = id;
  };
  const assistant = (block: Json, timestamp: string, id = count) => {
    envelope({
      message: {
        model: "claude-opus-5-6",
        id: `msg_${story.id.slice(0, 8)}${String(id)}`,
        type: "message",
        role: "assistant",
        content: [block],
        stop_reason: null,
        usage: { input_tokens: 3, output_tokens: 9 },
      },
      type: "assistant",
      timestamp,
    });
  };
  const result = (
    id: string,
    content: unknown,
    failed: boolean,
    toolUseResult: unknown,
    timestamp: string,
  ) => {
    const message = {
      role: "user",
      content: [
        { tool_use_id: id, type: "tool_result", content, is_error: failed },
      ],
    };
    envelope({ type: "user", message, timestamp, toolUseResult });
    // Claude Code also keeps what it sent to the model, so the same text is in the file twice.
    put({
      type: "api-request-blob",
      sessionId: story.parent ?? story.id,
      hash: `h${String(count)}`,
      message,
    });
  };
  const tool = (name: string, input: Json, timestamp: string) => {
    const id = `toolu_${story.id.slice(0, 8)}${String(count).padStart(4, "0")}`;
    put({
      type: "call-started",
      sessionId: story.parent ?? story.id,
      timestamp,
      toolUseId: id,
      name,
      input,
    });
    assistant(
      { type: "tool_use", id, name, input, caller: { type: "direct" } },
      timestamp,
    );
    return id;
  };
  const person = (content: string, timestamp: string) => {
    envelope({ type: "user", message: { role: "user", content }, timestamp });
  };
  /** A command that changed files, as the app found out. */
  const byCommand = (command: string, bashEditDiff: Json) => {
    const id = tool("Bash", { command, description: "Run it" }, next());
    result(
      id,
      "",
      false,
      { stdout: "", stderr: "", interrupted: false, bashEditDiff },
      next(),
    );
  };
  if (story.title !== undefined)
    put({
      type: "custom-title",
      customTitle: story.title,
      sessionId: story.id,
    });
  for (const step of story.steps) {
    starts.push(lines.length);
    if ("sends" in step || "hears" in step || "sent" in step) continue;
    const now = next();
    if ("raw" in step) lines.push(step.raw);
    else if ("you" in step) {
      const command = step.skill === undefined ? undefined : "/" + step.skill;
      const whole =
        command === undefined
          ? oneText(step.you)
          : oneText(step.you).replaceAll("$" + command.slice(1), command);
      const at = command === undefined ? -1 : whole.lastIndexOf(command);
      if (command !== undefined && at >= 0 && step.queued !== true) {
        // The app writes the command first, and then what it stands for, with all of the message when that has more.
        const args = whole.slice(at + command.length).trim();
        person(
          `<command-message>${command.slice(1)}</command-message>\n<command-name>${command}</command-name>${args === "" ? "" : `\n<command-args>${args}</command-args>`}`,
          now,
        );
        const isMore = whole.slice(0, at).trim() !== "";
        const meant = `Base directory for this skill: /opt${command}\n\nDeploy the pool.`;
        envelope({
          type: "user",
          message: {
            role: "user",
            content: [...(isMore ? [whole.trimEnd()] : []), meant].map(
              (text) => ({ type: "text", text }),
            ),
          },
          isMeta: true,
          ...(isMore ? { commandTextBlocks: { own: 1, all: 2 } } : {}),
          timestamp: now,
        });
      } else if (step.queued === true)
        envelope({
          attachment: {
            type: "queued_command",
            prompt: step.you,
            commandMode: "prompt",
            timestamp: now,
          },
          type: "attachment",
          timestamp: now,
        });
      else
        envelope({
          type: "user",
          message: {
            role: "user",
            content:
              typeof step.you === "string"
                ? step.you
                : step.you.flatMap((text, i) => [
                    ...(i === 0 ? [] : [{ type: "image", source: {} }]),
                    { type: "text", text },
                  ]),
          },
          timestamp: now,
        });
      put({
        type: "last-prompt",
        lastPrompt: oneText(step.you),
        sessionId: story.id,
      });
    } else if ("slash" in step)
      person(
        `<command-message>${step.slash.slice(1)}</command-message>\n<command-name>${step.slash}</command-name>${step.args === undefined ? "" : `\n<command-args>${step.args}</command-args>`}`,
        now,
      );
    else if ("byHand" in step) {
      const input = `<bash-input>${step.byHand}</bash-input>`;
      if (step.prints === undefined) {
        person(input, now);
        continue;
      }
      const output = `<bash-stdout>${step.prints}</bash-stdout><bash-stderr>${step.complains ?? ""}</bash-stderr>`;
      // The app writes one message or two.
      if (count % 3 === 0) person(input + output, now);
      else {
        person(input, now);
        person(output, next());
      }
    } else if ("goes" in step) folder = step.goes;
    else if ("asks" in step) {
      const id = tool(
        "AskUserQuestion",
        {
          questions: [
            {
              question: step.asks,
              header: "Choice",
              multiSelect: false,
              options: step.options.map(([label, description]) => ({
                label,
                ...(description === undefined ? {} : { description }),
              })),
            },
          ],
        },
        now,
      );
      if (step.answer !== undefined)
        result(
          id,
          `User has answered your questions: "${step.asks}"="${step.answer}"`,
          false,
          { questions: [], answers: { [step.asks]: step.answer } },
          next(),
        );
    } else if ("plans" in step) {
      const id = tool("ExitPlanMode", { plan: step.plans }, now);
      result(id, "User has approved your plan.", false, {}, next());
    } else if ("monitors" in step) {
      const id = tool(
        "Monitor",
        { command: step.monitors, description: "Watch it", persistent: false },
        now,
      );
      result(
        id,
        "Monitor started (task m1, timeout 300000ms).",
        false,
        { taskId: "m1", timeoutMs: 300_000, persistent: false },
        next(),
      );
    } else if ("agent" in step && step.thinks !== undefined) {
      const id = count;
      for (const thinking of [step.thinks, step.agent])
        assistant({ type: "thinking", thinking, signature: "x" }, now, id);
    } else if ("agent" in step)
      assistant({ type: "text", text: step.agent }, now);
    else if ("thinks" in step)
      assistant(
        { type: "thinking", thinking: step.thinks, signature: "x" },
        now,
      );
    else if ("run" in step) {
      const id = tool(
        "Bash",
        { command: step.run, description: "Run it" },
        now,
      );
      const done = next();
      const complains = step.complains ?? "";
      if (step.refused !== undefined)
        result(
          id,
          REFUSALS[step.refused],
          true,
          step.refused === "person"
            ? "User rejected tool use"
            : `Error: ${REFUSALS[step.refused]}`,
          done,
        );
      else if (step.background === true)
        result(
          id,
          `Command running in background with ID: b${String(count)}`,
          false,
          {
            stdout: "",
            stderr: "",
            interrupted: false,
            // Many logs lack the field.
            ...(count % 2 === 0
              ? {}
              : { backgroundTaskId: `b${String(count)}` }),
          },
          done,
        );
      else if (step.exit === 0 || step.fine === true)
        result(
          id,
          below(step.prints, complains),
          false,
          {
            stdout: step.prints,
            stderr: complains,
            interrupted: false,
            ...(step.fine === true
              ? { returnCodeInterpretation: "No matches found" }
              : {}),
          },
          done,
        );
      else if (step.exit !== undefined)
        result(
          id,
          `Exit code ${String(step.exit)}\n${below(step.prints, complains)}`,
          true,
          `Error: Exit code ${String(step.exit)}\n${below(step.prints, complains)}`,
          done,
        );
    } else if ("edits" in step) {
      const id = tool(
        "Edit",
        {
          file_path: step.edits,
          old_string: "before",
          new_string: step.to ?? "after",
          replace_all: false,
        },
        now,
      );
      if (step.fails === true)
        result(
          id,
          "<tool_use_error>String to replace not found in file.</tool_use_error>",
          true,
          "Error: String to replace not found in file.",
          next(),
        );
      else
        result(
          id,
          `The file ${step.edits} has been updated successfully.`,
          false,
          { filePath: step.edits },
          next(),
        );
      // The app has no tool that renames a file, so agents use a command.
      if (step.renamed !== undefined)
        byCommand(`mv ${step.edits} ${step.renamed}`, {
          changedFiles: [step.edits, step.renamed],
          createdFiles: [step.renamed],
          deletedFiles: [step.edits],
        });
    } else if ("writes" in step) {
      const id = tool(
        "Write",
        { file_path: step.writes, content: step.to ?? "new" },
        now,
      );
      result(
        id,
        `File created successfully at: ${step.writes}`,
        false,
        { type: "create", filePath: step.writes },
        next(),
      );
    } else if ("deletes" in step)
      byCommand(`rm ${step.deletes}`, {
        changedFiles: [step.deletes],
        createdFiles: [],
        deletedFiles: [step.deletes],
      });
    else if ("views" in step) {
      const id = tool("Read", { file_path: step.views }, now);
      if (step.fails === true)
        result(
          id,
          "File does not exist.",
          true,
          "Error: File does not exist.",
          next(),
        );
      else
        result(
          id,
          [{ type: "image", source: { type: "base64", data: "iVBORw0" } }],
          false,
          { type: "image", file: {} },
          next(),
        );
    } else {
      const id = tool("Read", { file_path: step.reads }, now);
      result(
        id,
        step.prints ?? "1\tconst a = 1",
        false,
        { type: "text", file: { filePath: step.reads } },
        next(),
      );
    }
  }
  return lines;
}

/** What a tool's end said to the model: a structure at first, and plain text later. */
const structured = (output: string, exit: number) =>
  JSON.stringify({
    output,
    metadata: { exit_code: exit, duration_seconds: 0.4 },
  });
const inWords = (output: string, exit: number) =>
  `Exit code: ${String(exit)}\nWall time: 0.4 seconds\nOutput:\n${output}`;
const inChunks = (output: string, exit: number) =>
  `Chunk ID: 1a2b3c\nWall time: 0.4 seconds\nProcess exited with code ${String(exit)}\nOriginal token count: 9\nOutput:\n${output}`;

function codexLines(story: Story): Array<string> {
  const next = clock(story);
  const version = story.version ?? "0.180";
  const minor = Number(version.slice(2));
  /** Finished messages, commands and changes are items since 0.158. */
  const hasItems = minor >= 158;
  const lines: Array<string> = [];
  let folder = story.folder;
  let calls = 0;
  const put = (timestamp: string, type: string, payload: Json) =>
    lines.push(
      JSON.stringify({
        timestamp,
        ...(hasItems ? { ordinal: lines.length } : {}),
        type,
        payload,
      }),
    );
  const event = (timestamp: string, payload: Json) => {
    put(timestamp, "event_msg", payload);
  };
  const item = (timestamp: string, value: Json) => {
    event(timestamp, {
      type: "item_completed",
      thread_id: story.id,
      turn_id: "turn-1",
      item: value,
      started_at_ms: Date.parse(timestamp) - 1000,
      completed_at_ms: Date.parse(timestamp),
    });
  };
  const response = (timestamp: string, payload: Json) => {
    put(timestamp, "response_item", payload);
  };
  const message = (timestamp: string, role: string, text: string) => {
    response(timestamp, {
      type: "message",
      role,
      content: [{ type: role === "user" ? "input_text" : "output_text", text }],
    });
  };
  const called = (timestamp: string, id: string, name: string, input: Json) => {
    response(timestamp, {
      type: "function_call",
      name,
      arguments: JSON.stringify(input),
      call_id: id,
    });
  };
  const custom = (
    timestamp: string,
    id: string,
    name: string,
    input: string,
  ) => {
    response(timestamp, {
      type: "custom_tool_call",
      status: "completed",
      call_id: id,
      name,
      input,
    });
  };
  const answered = (
    timestamp: string,
    id: string,
    output: unknown,
    isCustom = false,
  ) => {
    response(timestamp, {
      type: isCustom ? "custom_tool_call_output" : "function_call_output",
      call_id: id,
      output,
    });
  };
  const turn = (timestamp: string) => {
    put(timestamp, "turn_context", {
      cwd: folder,
      approval_policy: "on-request",
      sandbox_policy: { mode: "workspace-write" },
      model: "gpt-6.3-astra",
      summary: "auto",
    });
  };
  const said = (timestamp: string, texts: string | ReadonlyArray<string>) => {
    message(timestamp, "user", oneText(texts));
    if (hasItems)
      item(timestamp, {
        type: "UserMessage",
        id: "u1",
        content:
          typeof texts === "string"
            ? [{ type: "text", text: texts, text_elements: [] }]
            : texts.flatMap((text, i) => [
                ...(i === 0 ? [] : [{ type: "image", image_url: "data:" }]),
                { type: "text", text, text_elements: [] },
              ]),
      });
    else event(timestamp, { type: "user_message", message: oneText(texts) });
  };
  const replied = (timestamp: string, text: string) => {
    message(timestamp, "assistant", text);
    if (hasItems)
      item(timestamp, {
        type: "AgentMessage",
        id: "a1",
        content: [{ type: "Text", text }],
        phase: "final_answer",
      });
    else event(timestamp, { type: "agent_message", message: text });
  };

  /** Starts a command as this version's models did, and gives back how its end is written. */
  const start = (timestamp: string, id: string, command: string) => {
    const words = ["/bin/bash", "-lc", command];
    if (minor === 110) {
      response(timestamp, {
        type: "local_shell_call",
        call_id: id,
        status: "completed",
        action: { type: "exec", command: words, working_directory: folder },
      });
      return structured;
    }
    if (minor < 98) {
      called(timestamp, id, "shell", { command: words, workdir: folder });
      return structured;
    }
    if (minor === 98 || minor === 137) {
      called(timestamp, id, "shell_command", { command, workdir: folder });
      return inWords;
    }
    called(timestamp, id, "exec_command", { cmd: command, workdir: folder });
    return inChunks;
  };

  const execution = (
    timestamp: string,
    command: string,
    more: Readonly<Record<"status" | "output" | "source", string>>,
    exit: number | undefined,
  ) => {
    item(timestamp, {
      type: "CommandExecution",
      id: "c1",
      command: ["/bin/bash", "-lc", command],
      cwd: folder,
      parsed_cmd: [{ type: "unknown", cmd: command }],
      source: more.source,
      aggregated_output: more.output,
      ...(exit === undefined ? {} : { exit_code: exit }),
      duration: { secs: 0, nanos: 400_000_000 },
      status: more.status,
    });
  };

  const runs = (
    timestamp: string,
    id: string,
    step: Extract<Step, { readonly run: string }>,
  ) => {
    const { run, exit, refused, background } = step;
    const prints = below(step.prints, step.complains ?? "");
    if (minor === 144) {
      custom(
        timestamp,
        id,
        "exec",
        `const r = await tools.exec_command({ cmd: ${JSON.stringify(run)} });\ntext(r.output);\n`,
      );
      if (exit === undefined) return;
      const state =
        background === true
          ? "Script running with cell ID 7"
          : refused === undefined
            ? "Script completed"
            : "Script failed";
      answered(
        next(),
        id,
        [
          {
            type: "input_text",
            text: `${state}\nWall time 0.4 seconds\nOutput:\n`,
          },
          { type: "input_text", text: prints },
        ],
        true,
      );
      return;
    }
    const written = start(timestamp, id, run);
    const no = refused === undefined ? undefined : refusal(refused, run, minor);
    if (exit === undefined && no === undefined) return;
    const done = next();
    if (no !== undefined) answered(done, id, no);
    else if (background === true)
      answered(
        done,
        id,
        written === inChunks
          ? `Chunk ID: 1a2b3c\nWall time: 10.0 seconds\nProcess running with session ID 7\nOutput:\n${prints}`
          : "aborted by user after 1.2s",
      );
    else answered(done, id, written(prints, exit ?? 0));
    if (!hasItems) return;
    if (no !== undefined)
      execution(
        done,
        run,
        {
          status: "declined",
          output: no,
          source: "agent",
        },
        -1,
      );
    // An item comes when the command has ended, also in the background.
    else
      execution(
        done,
        run,
        {
          status: exit === 0 ? "completed" : "failed",
          output: prints,
          source: "unified_exec_startup",
        },
        exit,
      );
  };

  /** Models name files from the folder on in which they work. */
  const named = (file: string) =>
    file.startsWith(`${folder}/`) ? file.slice(folder.length + 1) : file;

  const patches = (
    timestamp: string,
    id: string,
    patch: string,
    changes: Json,
    fails: boolean,
  ) => {
    const input = `*** Begin Patch\n${patch}\n*** End Patch`;
    const asFunction = minor === 110;
    if (asFunction) called(timestamp, id, "apply_patch", { input });
    else custom(timestamp, id, "apply_patch", input);
    const done = next();
    if (fails) {
      if (hasItems)
        item(done, {
          type: "FileChange",
          id,
          changes,
          status: "failed",
          stdout: "",
          stderr: "",
        });
      answered(
        done,
        id,
        "apply_patch verification failed: Failed to find expected lines",
        !asFunction,
      );
      return;
    }
    const outcome = {
      status: "completed",
      stdout: "Success. Updated the following files:\n",
      stderr: "",
      changes,
    };
    if (hasItems) item(done, { type: "FileChange", id, ...outcome });
    else if (minor >= 130)
      event(done, {
        type: "patch_apply_end",
        call_id: id,
        turn_id: "turn-1",
        success: true,
        ...outcome,
      });
    const list = Object.keys(changes).map((file) => `M ${named(file)}\n`);
    answered(
      done,
      id,
      (minor <= 130 ? structured : inWords)(
        `Success. Updated the following files:\n${list.join("")}`,
        0,
      ),
      !asFunction,
    );
  };

  put(story.start, "session_meta", {
    ...(minor >= 144 ? { session_id: story.parent ?? story.id } : {}),
    id: story.id,
    timestamp: story.start,
    cwd: story.folder,
    originator: "codex-tui",
    cli_version: `${version}.0`,
    source:
      story.parent === undefined || minor < 98
        ? "cli"
        : {
            subagent: {
              thread_spawn: { parent_thread_id: story.parent, depth: 1 },
            },
          },
    ...(story.parent === undefined || minor < 137
      ? {}
      : { parent_thread_id: story.parent }),
    ...(minor < 98
      ? { instructions: null }
      : { base_instructions: { text: "You are Codex, a coding agent." } }),
    ...(minor < 144 ? {} : { history_mode: hasItems ? "paginated" : "legacy" }),
  });
  message(
    story.start,
    "user",
    `<environment_context>\n  <cwd>${story.folder}</cwd>\n</environment_context>`,
  );
  turn(story.start);
  for (const step of story.steps) {
    if ("sends" in step || "hears" in step || "sent" in step) continue;
    const now = next();
    calls += 1;
    const id = `call_${story.id.slice(0, 8)}${String(calls).padStart(4, "0")}`;
    if ("raw" in step) lines.push(step.raw);
    else if ("you" in step) said(now, step.you);
    else if ("slash" in step)
      said(now, `${step.slash} ${step.args ?? ""}`.trim());
    else if ("agent" in step) replied(now, step.agent);
    else if ("asks" in step) {
      replied(now, step.asks);
      if (step.answer !== undefined) said(next(), step.answer);
    } else if ("plans" in step) {
      if (minor < 98) replied(now, step.plans);
      else item(now, { type: "Plan", id, text: step.plans });
    } else if ("thinks" in step)
      response(now, {
        type: "reasoning",
        summary: [],
        encrypted_content: "gAAAAAB",
      });
    else if ("goes" in step) {
      folder = step.goes;
      turn(now);
    } else if ("run" in step) runs(now, id, step);
    else if ("reads" in step)
      runs(now, id, {
        run: `cat ${step.reads}`,
        prints: step.prints ?? "const a = 1",
        exit: 0,
      });
    else if ("monitors" in step)
      runs(now, id, {
        run: step.monitors,
        prints: "",
        exit: 0,
        background: !hasItems,
      });
    else if ("byHand" in step) {
      const prints = below(step.prints ?? "", step.complains ?? "");
      message(
        now,
        "user",
        `<user_shell_command>\n<command>\n${step.byHand}\n</command>\n<result>\nExit code: 0\nDuration: 0.0123 seconds\nOutput:\n${prints}\n</result>\n</user_shell_command>`,
      );
      if (hasItems)
        execution(
          now,
          step.byHand,
          { status: "completed", output: prints, source: "user_shell" },
          0,
        );
    } else if ("views" in step) {
      called(now, id, "view_image", { path: named(step.views) });
      const done = next();
      if (step.fails === true)
        answered(
          done,
          id,
          `unable to locate image at \`${step.views}\`: No such file`,
        );
      else if (minor <= 98) answered(done, id, "attached local image path");
      else
        answered(done, id, [
          { type: "input_image", image_url: "data:image/png;base64,iVBORw0" },
        ]);
      if (hasItems && step.fails !== true)
        item(done, {
          type: "ImageView",
          id,
          path: Bun.pathToFileURL(step.views).href,
        });
    } else if ("deletes" in step)
      patches(
        now,
        id,
        `*** Delete File: ${named(step.deletes)}`,
        { [step.deletes]: { type: "delete", content: "old" } },
        false,
      );
    else if ("edits" in step)
      patches(
        now,
        id,
        `*** Update File: ${named(step.edits)}\n${step.renamed === undefined ? "" : `*** Move to: ${named(step.renamed)}\n`}@@\n-before\n+${(step.to ?? "after").replaceAll("\n", "\n+")}`,
        {
          [step.edits]: {
            type: "update",
            unified_diff: `@@ -1 +1 @@\n-before\n+${step.to ?? "after"}\n`,
            move_path: step.renamed ?? null,
          },
        },
        step.fails === true,
      );
    else
      patches(
        now,
        id,
        `*** Add File: ${named(step.writes)}\n+${(step.to ?? "new").replaceAll("\n", "\n+")}`,
        { [step.writes]: { type: "add", content: step.to ?? "new" } },
        false,
      );
  }
  return lines;
}

/** How many tools the agent calls in one message at most. */
const TOGETHER = 3;

function antigravityLines(story: Story): Array<string> {
  const next = clock(story);
  const lines: Array<string> = [];
  let index = 0;
  let tasks = 0;
  const put = (
    timestamp: string,
    [source, type, status]: readonly [string, string, string],
    more: Json,
    before: Json = {},
  ) => {
    lines.push(
      JSON.stringify({
        step_index: index,
        source,
        type,
        status,
        ...before,
        created_at: seconds(timestamp),
        ...more,
      }),
    );
    index += 1;
  };
  const seconds = (timestamp: string) => `${timestamp.slice(0, 19)}Z`;
  type Result = (timestamp: string) => void;
  /** The message of the agent that isn't written yet, because more tools can come into it. */
  let open:
    | {
        readonly time: string;
        readonly text: Json;
        readonly calls: Array<Json>;
        readonly results: Array<Result>;
      }
    | undefined;
  const flush = () => {
    if (open === undefined) return;
    const { time, text, calls, results } = open;
    open = undefined;
    put(time, ["MODEL", "PLANNER_RESPONSE", "DONE"], {
      model: "model-3",
      input_tokens: 900,
      cache_read_tokens: 400,
      output_tokens: 90,
      ...text,
      ...(calls.length === 0 ? {} : { tool_calls: calls }),
    });
    for (const result of results) result(next());
  };
  const reply = (time: string, text: Json) => {
    flush();
    open = { time, text, calls: [], results: [] };
  };
  const call = (time: string, name: string, args: Json, result: Result) => {
    if (open === undefined || open.calls.length >= 1 + (index % TOGETHER))
      reply(time, {});
    open?.calls.push({ name, args });
    open?.results.push(result);
  };
  const times = (timestamp: string) =>
    `Created At: ${seconds(timestamp)}\nCompleted At: ${seconds(timestamp)}\n`;
  const done = (timestamp: string, content: string, before: Json = {}) => {
    put(
      timestamp,
      ["MODEL", "GENERIC", "DONE"],
      { content: times(timestamp) + content },
      before,
    );
  };
  const wrong = (timestamp: string, error: string, status = "ERROR") => {
    put(
      timestamp,
      ["MODEL", "GENERIC", status],
      {
        content: `${times(timestamp)}Encountered error in step execution: ${error}`,
      },
      { error },
    );
  };
  /** The app's words about a command that has ended. */
  const report = (prints: string, exit: number) =>
    `Command exited with code ${String(exit)}.\n\n${prints === "" ? "No output from the command." : `Command output:\n${prints}`}`;
  const SHORTENED = `The tool's output was truncated due to being too long. You can find the full output in a file at file:///home/ada/output.txt\n\nHere is a preview with the middle of the output truncated:\n`;
  const system = (timestamp: string, sender: string, content: string) => {
    put(timestamp, ["SYSTEM", "SYSTEM_MESSAGE", "DONE"], {
      content: `The following is a <SYSTEM_MESSAGE> not actually sent by the user. It is provided by the system as important information to pay attention to.\n\n<SYSTEM_MESSAGE>\n[Message] timestamp=${seconds(timestamp)} sender=${sender} priority=MESSAGE_PRIORITY_HIGH content=${content}\n</SYSTEM_MESSAGE>`,
    });
  };
  const runs = (
    time: string,
    step: Extract<Step, { readonly run: string }>,
    wait = 5000,
  ) => {
    const { run, exit, refused, background, later } = step;
    const prints = below(step.prints, step.complains ?? "");
    const args = {
      CommandLine: run,
      WaitMsBeforeAsync: wait,
      toolSummary: "Run it",
    };
    call(time, "run_command", args, (at) => {
      if (step.waits === true) {
        put(at, ["MODEL", "GENERIC", index % 2 === 0 ? "WAITING" : "RUNNING"], {
          content:
            index % 3 === 0 ? "" : `Created At: ${seconds(at)}\nNot done`,
        });
        // The result has the same number.
        index -= 1;
      }
      if (refused === "app") {
        wrong(at, "command line is missing", "INVALID");
        return;
      }
      if (refused !== undefined) {
        wrong(
          at,
          {
            hook: "tool call denied by pre-tool hook: Not here",
            rule: `permission check failed for command "${run}": Not here`,
            person: `JSON hook "check_PreToolUse_0_0" failed: Not here`,
          }[refused],
        );
        return;
      }
      if (background === true || later === true) {
        tasks += 1;
        const task = `${story.id}/task-${String(tasks)}`;
        put(at, ["MODEL", "GENERIC", "RUNNING"], {
          content: `Created At: ${seconds(at)}\nTool is running as a background task with task id: ${task}\nTask Description: ${run}\nTask logs are available at: file:///home/ada/${task}.log${tasks % 2 === 0 ? "" : `\nLog output:\n${step.prints}`}`,
        });
        if (later !== true) return;
        const log = `\nLog: file:///home/ada/${task}.log`;
        ends.push((when) => {
          if (tasks % 2 === 0)
            system(
              when,
              task,
              `Background command is still running after 600s: ${run}`,
            );
          system(
            when,
            task,
            exit === undefined
              ? `Task id "${task}" was canceled with result:\nTool execution was canceled${log}`
              : `Task id "${task}" finished with result:\n${tasks % 3 === 0 ? SHORTENED : ""}${tasks % 2 === 0 ? "" : "Duration: 12s\n"}${report(prints, exit)}${log}`,
          );
        });
        return;
      }
      if (exit === undefined) {
        // The step has its number, and the app was stopped before it wrote the line.
        index += 1;
        return;
      }
      const head = index % 4 === 0 ? SHORTENED + times(at) : "";
      done(
        at,
        (index % 3 === 0 ? times(at) : "") + head + report(prints, exit),
        index % 2 === 0 ? { exit_code: exit } : {},
      );
    });
  };
  /** The messages about commands that were left running. They come a little later. */
  const ends: Array<Result> = [];
  let isFirst = true;
  for (const step of story.steps) {
    const now = next();
    if ("raw" in step) {
      flush();
      lines.push(step.raw);
    } else if ("you" in step || "slash" in step) {
      flush();
      const text =
        "you" in step
          ? oneText(step.you)
          : `${step.slash} ${step.args ?? ""}`.trim();
      if (story.parent !== undefined && isFirst)
        system(now, story.parent, text);
      else {
        // T3 Code puts its own words for the agent above those of the person.
        const own =
          story.place === "t3" && isFirst
            ? `<t3_code_instructions>\nAsk in T3 Code.\n</t3_code_instructions>\n\n<user_request>\n${text}\n</user_request>`
            : text;
        put(now, ["USER_EXPLICIT", "USER_INPUT", "DONE"], {
          content: `<USER_REQUEST>\n${own}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is: ${now}.\n</ADDITIONAL_METADATA>`,
        });
      }
      isFirst = false;
    } else if ("hears" in step) {
      flush();
      system(now, step.sender, step.hears);
    } else if ("sends" in step)
      call(
        now,
        "send_message",
        {
          Message: step.sends,
          Recipient: step.receiver ?? story.parent ?? "someone",
        },
        (at) => {
          done(at, "Message sent.");
        },
      );
    else if ("agent" in step) reply(now, { content: step.agent });
    else if ("plans" in step) reply(now, { content: step.plans });
    else if ("thinks" in step) reply(now, { thinking: step.thinks });
    else if ("asks" in step) {
      call(
        now,
        "ask_question",
        {
          questions: [
            {
              question: step.asks,
              options: step.options.map(([label, meaning]) =>
                meaning === undefined ? label : `${label}: ${meaning}`,
              ),
              is_multi_select: false,
            },
            { question: "Anything else?", options: [], is_multi_select: false },
          ],
        },
        (at) => {
          done(
            at,
            `${index % 2 === 0 ? "Duration: 1m4s\n" : ""}A1: ${step.answer ?? "User Skipped"}\nA2: User Skipped`,
          );
        },
      );
    } else if ("run" in step) runs(now, step);
    else if ("monitors" in step)
      runs(now, { run: step.monitors, prints: "", background: true }, 0);
    else if ("deletes" in step)
      runs(now, { run: `rm ${step.deletes}`, prints: "", exit: 0 });
    else if ("edits" in step) {
      call(
        now,
        "edit_file",
        { Path: step.edits, Target: "before", Replacement: step.to ?? "after" },
        (at) => {
          if (step.fails === true)
            wrong(at, "target content not found in the file");
          else done(at, `The following changes were made to: ${step.edits}`);
        },
      );
      // The app has no tool that renames a file, so agents use a command.
      if (step.renamed !== undefined)
        runs(now, {
          run: `mv ${step.edits} ${step.renamed}`,
          prints: "",
          exit: 0,
        });
    } else if ("writes" in step)
      call(
        now,
        "write_file",
        {
          Path: step.writes,
          Content: step.to ?? "new",
          ...(step.adds === true ? { Append: true } : { Overwrite: true }),
        },
        (at) => {
          done(at, "Created file.");
        },
      );
    else if ("reads" in step)
      call(now, "read_file", { Path: step.reads, StartLine: 1 }, (at) => {
        done(at, step.prints ?? "1: const a = 1");
      });
    else if ("views" in step)
      call(now, "read_file", { Path: step.views, ImageOptions: {} }, (at) => {
        if (step.fails === true) wrong(at, "file does not exist");
        else done(at, "The image is attached.");
      });
    if (lines.length % 2 === 0)
      for (const end of ends.splice(0)) {
        flush();
        end(next());
      }
  }
  flush();
  for (const end of ends.splice(0)) end(next());
  return lines;
}

/** Antigravity's folders for each place where it runs. T3 Code has one for each account. */
export const ANTIGRAVITY = {
  app: ".gemini/antigravity",
  cli: ".gemini/antigravity-cli",
  t3: `.t3/userdata/providers/antigravity/${"5e".repeat(32)}/antigravity-acp`,
};

/** The files that Antigravity keeps beside the log of this session, below the home folder. */
export function besides(story: Story): Array<LogFile> {
  if (story.app !== "antigravity") return [];
  const root = ANTIGRAVITY[story.place ?? "app"];
  const file = (path: string, text: string): LogFile => ({
    path: `${root}/${path}`,
    bytes: encoder.encode(text),
  });
  // Protocol Buffers writes a text like this.
  const quoted = (text: string) =>
    Array.from(encoder.encode(text), (byte) => {
      const c = String.fromCharCode(byte);
      if (c === "\n") return String.raw`\n`;
      if (/["'\\]/.test(c)) return `\\${c}`;
      return byte < 32 || byte > 126
        ? `\\${byte.toString(8).padStart(3, "0")}`
        : c;
    }).join("");
  return [
    ...(story.title === undefined
      ? []
      : [
          file(
            `annotations/${story.id}.pbtxt`,
            `title:"${quoted(story.title)}"\n`,
          ),
        ]),
    // The short log has the arguments of each tool as text, with long ones cut.
    file(
      `brain/${story.id}/.system_generated/logs/transcript.jsonl`,
      `${JSON.stringify({ step_index: 0, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", content: "This is the short log, with deploy, pool and queue." })}\n`,
    ),
    ...(story.parent === undefined
      ? []
      : [
          file(
            `brain/${story.parent}/.system_generated/subagents/${story.id}.json`,
            JSON.stringify({
              conversationId: story.id,
              subagentDescriptor: { typeName: "self", role: "Helper" },
              state: "SUBAGENT_STATE_COMPLETED",
              spawnStepIndex: 3,
            }),
          ),
        ]),
  ];
}

/** Where the app keeps the log of this session, below the home folder. */
export function pathOf(story: Story): string {
  if (story.app === "antigravity")
    return `${ANTIGRAVITY[story.place ?? "app"]}/brain/${story.id}/.system_generated/logs/transcript_full.jsonl`;
  if (story.app === "claude") {
    const project = `.claude/projects/${story.folder.replace(/[^A-Za-z0-9]/g, "-")}`;
    return story.parent === undefined
      ? `${project}/${story.id}.jsonl`
      : `${project}/${story.parent}/subagents/agent-${story.id}.jsonl`;
  }
  const stamp = story.start.slice(0, 19).replaceAll(":", "-");
  const name = `rollout-${stamp}-${story.id}.jsonl${story.compressed === true ? ".zst" : ""}`;
  return story.archived === true
    ? `.codex/archived_sessions/${name}`
    : `.codex/sessions/${story.start.slice(0, 10).replaceAll("-", "/")}/${name}`;
}

export function render(story: Story): LogFile {
  if (story.app === "opencode")
    throw new Error("OpenCode has all sessions in one database");
  const lines = {
    claude: claudeLines,
    codex: codexLines,
    antigravity: antigravityLines,
  }[story.app](asInLog(story));
  const text = encoder.encode(lines.map((line) => `${line}\n`).join(""));
  return {
    path: pathOf(story),
    bytes: story.compressed === true ? zstdCompressSync(text) : text,
  };
}

/** What Claude Code calls the tool or the answer of each step in its log. T3 Code has these IDs, too. */
export function claudeIds(story: Story): ReadonlyArray<string | undefined> {
  return inLines(story).map(
    (own) =>
      (/"type":"tool_use","id":"([^"]+)"/.exec(own) ??
        /"id":"(msg_[^"]+)"/.exec(own))?.[1],
  );
}

/** The time of the first line of each step in Claude Code's log. */
export const claudeTimes = (story: Story): ReadonlyArray<string | undefined> =>
  inLines(story).map((own) => /"timestamp":"([^"]+)"/.exec(own)?.[1]);

/** The lines of each step in Claude Code's log. */
function inLines(story: Story): ReadonlyArray<string> {
  const starts: Array<number> = [];
  const lines = claudeLines(asInLog(story), starts);
  return starts.map((start, i) => lines.slice(start, starts[i + 1]).join("\n"));
}

/** What T3 Code takes over from the log of a session: the messages, each with its time there. */
export function messagesOf(story: Story): {
  readonly steps: ReadonlyArray<Step>;
  readonly times: ReadonlyArray<string>;
} {
  const times = claudeTimes(story);
  const all = story.steps.flatMap((step, i) => {
    const time = times[i];
    return time !== undefined && ("you" in step || "agent" in step)
      ? [{ step, time }]
      : [];
  });
  return {
    steps: all.map(({ step }) => step),
    times: all.map(({ time }) => time),
  };
}

/**
 * The log of a session that goes on from another one as a new one, as Claude Code writes it: a copy of the lines of `from`,
 * which each name the session `source`, and then those of `own`. The copy ends before the first line with `until`.
 */
export function copyOf(
  from: LogFile,
  source: string,
  own: Story,
  until?: string,
): LogFile {
  const lines = new TextDecoder().decode(from.bytes).split("\n").slice(0, -1);
  const end =
    until === undefined ? -1 : lines.findIndex((l) => l.includes(until));
  const copies = lines
    .slice(0, end < 0 ? undefined : end)
    .flatMap((line, i) => {
      let record: unknown;
      try {
        record = JSON.parse(line);
      } catch {
        return [];
      }
      if (typeof record !== "object" || record === null || !("uuid" in record))
        return [];
      // Each line gets an ID of its own, and keeps only the one that it had in the session just before.
      const uuid = (n: number) =>
        `${own.id.slice(0, 8)}-c0b1-4000-8000-${String(n).padStart(12, "0")}`;
      return [
        JSON.stringify({
          ...record,
          parentUuid: i === 0 ? null : uuid(i - 1),
          uuid: uuid(i),
          sessionId: own.id,
          forkedFrom: { sessionId: source, messageUuid: record.uuid },
        }),
      ];
    });
  const { path, bytes } = render(own);
  const head = encoder.encode(copies.map((line) => `${line}\n`).join(""));
  return { path, bytes: Buffer.concat([head, bytes]) };
}
