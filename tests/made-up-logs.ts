/**
 * Made-up agent logs in the formats of Claude Code and Codex. Nothing here comes from a real session: the shapes were
 * read from the apps' own files, and every word was written for these tests.
 */
import { zstdCompressSync } from "node:zlib";

export type Step =
  | { readonly you: string; readonly queued?: boolean }
  | { readonly agent: string }
  | { readonly thinks: string }
  | {
      readonly run: string;
      readonly prints: string;
      /** Absent for a command that never finished. */
      readonly exit?: number;
      readonly background?: boolean;
    }
  | { readonly edits: string; readonly to?: string }
  | { readonly writes: string; readonly to?: string }
  | { readonly reads: string; readonly prints?: string }
  /** A line that is put in the file as it is. */
  | { readonly raw: string };

export interface Story {
  readonly app: "claude" | "codex" | "codex-legacy";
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

function claudeLines(story: Story): Array<string> {
  const next = clock(story);
  const lines: Array<string> = [];
  let count = 0;
  let parentUuid: string | null = null;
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
      cwd: story.folder,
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
          message: { role: "user", content: step.you },
          timestamp: now,
        });
      put({ type: "last-prompt", lastPrompt: step.you, sessionId: story.id });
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
      if (step.background === true)
        result(
          id,
          `Command running in background with ID: b${String(count)}`,
          false,
          {
            stdout: "",
            stderr: "",
            interrupted: false,
            backgroundTaskId: `b${String(count)}`,
          },
          done,
        );
      else if (step.exit === 0)
        result(
          id,
          step.prints,
          false,
          { stdout: step.prints, stderr: "", interrupted: false },
          done,
        );
      else if (step.exit !== undefined)
        result(
          id,
          `Exit code ${String(step.exit)}\n${step.prints}`,
          true,
          `Error: Exit code ${String(step.exit)}\n${step.prints}`,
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
      result(
        id,
        `The file ${step.edits} has been updated successfully.`,
        false,
        { filePath: step.edits },
        next(),
      );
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

function codexLines(story: Story): Array<string> {
  const next = clock(story);
  const legacy = story.app === "codex-legacy";
  const lines: Array<string> = [];
  let ordinal = 0;
  const put = (timestamp: string, type: string, payload: Json) =>
    lines.push(
      JSON.stringify({ timestamp, ordinal: ordinal++, type, payload }),
    );
  const item = (timestamp: string, value: Json) => {
    put(timestamp, "event_msg", {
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
  put(story.start, "session_meta", {
    session_id: story.parent ?? story.id,
    id: story.id,
    timestamp: story.start,
    cwd: story.folder,
    originator: "codex-tui",
    cli_version: "0.180.0",
    source:
      story.parent === undefined
        ? "cli"
        : { subagent: { thread_spawn: { parent_thread_id: story.parent } } },
    ...(story.parent === undefined ? {} : { parent_thread_id: story.parent }),
    base_instructions: { text: "You are Codex, a coding agent." },
    ...(legacy ? {} : { history_mode: "paginated" }),
  });
  response(story.start, {
    type: "message",
    role: "user",
    content: [
      {
        type: "input_text",
        text: `<environment_context>\n  <cwd>${story.folder}</cwd>\n</environment_context>`,
      },
    ],
  });
  for (const step of story.steps) {
    const now = next();
    const id = `call_${story.id.slice(0, 8)}${String(ordinal).padStart(4, "0")}`;
    if ("raw" in step) lines.push(step.raw);
    else if ("you" in step) {
      response(now, {
        type: "message",
        role: "user",
        content: [{ type: "input_text", text: step.you }],
      });
      if (legacy)
        put(now, "event_msg", { type: "user_message", message: step.you });
      else
        item(now, {
          type: "UserMessage",
          id,
          content: [{ type: "text", text: step.you, text_elements: [] }],
        });
    } else if ("agent" in step) {
      response(now, {
        type: "message",
        id,
        role: "assistant",
        content: [{ type: "output_text", text: step.agent }],
      });
      if (legacy)
        put(now, "event_msg", { type: "agent_message", message: step.agent });
      else
        item(now, {
          type: "AgentMessage",
          id,
          content: [{ type: "Text", text: step.agent }],
          phase: "final_answer",
        });
    } else if ("thinks" in step)
      response(now, {
        type: "reasoning",
        summary: [],
        encrypted_content: "gAAAAAB",
      });
    else if ("run" in step || "reads" in step) {
      const command = "run" in step ? step.run : `cat ${step.reads}`;
      const prints = step.prints ?? "const a = 1";
      const exit = "run" in step ? step.exit : 0;
      const words = ["/bin/bash", "-lc", command];
      response(now, {
        type: "function_call",
        name: legacy ? "shell" : "exec_command",
        arguments: JSON.stringify(
          legacy ? { command: words } : { cmd: command, workdir: story.folder },
        ),
        call_id: id,
      });
      const done = next();
      if (exit === undefined) continue;
      response(done, {
        type: "function_call_output",
        call_id: id,
        output: legacy
          ? JSON.stringify({
              output: prints,
              metadata: { exit_code: exit, duration_seconds: 0.4 },
            })
          : `Chunk ID: 1a2b3c\nWall time: 0.4 seconds\nProcess exited with code ${String(exit)}\nOutput:\n${prints}`,
      });
      if (!legacy)
        item(done, {
          type: "CommandExecution",
          id,
          command: words,
          cwd: story.folder,
          parsed_cmd: [
            "reads" in step
              ? { type: "read", cmd: command, name: "a", path: step.reads }
              : { type: "unknown", cmd: command },
          ],
          source: "unified_exec_startup",
          aggregated_output: prints,
          exit_code: exit,
          duration: { secs: 0, nanos: 400_000_000 },
          status: exit === 0 ? "completed" : "failed",
        });
    } else {
      const path = "edits" in step ? step.edits : step.writes;
      const change =
        "edits" in step
          ? {
              type: "update",
              unified_diff: `@@ -1 +1 @@\n-before\n+${step.to ?? "after"}\n`,
              move_path: null,
            }
          : { type: "add", content: step.to ?? "new" };
      response(now, {
        type: "custom_tool_call",
        status: "completed",
        call_id: id,
        name: "apply_patch",
        input: `*** Begin Patch\n*** ${"edits" in step ? "Update" : "Add"} File: ${path}\n+${step.to ?? "x"}\n*** End Patch`,
      });
      const done = next();
      const outcome = {
        status: "completed",
        stdout: "Success.",
        stderr: "",
        changes: { [path]: change },
      };
      if (legacy)
        put(done, "event_msg", {
          type: "patch_apply_end",
          call_id: id,
          success: true,
          ...outcome,
        });
      else item(done, { type: "FileChange", id, ...outcome });
    }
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
