/**
 * Made-up agent logs in the formats of Claude Code and Codex. Nothing here comes from a real session: the shapes were
 * read from the apps' own files, and every word was written for these tests.
 */
import { zstdCompressSync } from "node:zlib";

export type Step =
  /** A list stands for a message with a picture between its texts. */
  | {
      readonly you: string | ReadonlyArray<string>;
      readonly queued?: boolean;
    }
  | { readonly agent: string }
  | { readonly thinks: string }
  | { readonly slash: string; readonly args?: string }
  | {
      readonly asks: string;
      readonly options: ReadonlyArray<readonly [string, string?]>;
      readonly answer?: string;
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
  | { readonly writes: string; readonly to?: string }
  | { readonly deletes: string }
  | { readonly reads: string; readonly prints?: string }
  /** The agent looks at a picture. */
  | { readonly views: string; readonly fails?: boolean }
  /** The next steps happen in this folder. */
  | { readonly goes: string }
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

export interface Story {
  readonly app: "claude" | "codex";
  /** For Codex. The newest one when it is absent. */
  readonly version?: Version;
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

function clock(story: Story) {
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
const oneText = (texts: string | ReadonlyArray<string>) =>
  typeof texts === "string" ? texts : texts.join("\n");

const below = (...texts: ReadonlyArray<string>) =>
  texts.filter((text) => text !== "").join("\n");

function claudeLines(story: Story): Array<string> {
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
      entrypoint: "cli",
      cwd: folder,
      sessionId: story.parent ?? story.id,
      version: "2.1.357",
      gitBranch: "main",
    });
    parentUuid = id;
  };
  const assistant = (block: Json, timestamp: string) => {
    envelope({
      message: {
        model: "claude-opus-5-6",
        id: `msg_${String(count)}`,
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
    const now = next();
    if ("raw" in step) lines.push(step.raw);
    else if ("you" in step) {
      if (step.queued === true)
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

/** Where the app keeps the log of this session, below the home folder. */
export function pathOf(story: Story): string {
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
  const lines = story.app === "claude" ? claudeLines(story) : codexLines(story);
  const text = encoder.encode(lines.map((line) => `${line}\n`).join(""));
  return {
    path: pathOf(story),
    bytes: story.compressed === true ? zstdCompressSync(text) : text,
  };
}
