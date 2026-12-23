/**
 * A second reader of the same logs, to check the program's answers against. It was written from the README and is as
 * simple as it can be: it reads whole files, parses every line and looks through all entries.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { zstdDecompressSync } from "node:zlib";

export interface Found {
  readonly session: string;
  readonly line: number;
  readonly time: string;
  readonly role?: string | undefined;
  readonly text?: string | undefined;
  readonly command?: string | undefined;
  readonly result?: string | undefined;
  readonly exit?: number | undefined;
  readonly file?: string | undefined;
  readonly how?: string | undefined;
  readonly times?: number | undefined;
}

export interface Question {
  readonly said?: ReadonlyArray<string>;
  readonly ran?: ReadonlyArray<string>;
  readonly touched?: string;
  readonly failed?: boolean;
  readonly output?: boolean;
  readonly project?: string;
  /** Midnight UTC of a day, as the logs have it. */
  readonly since?: string;
}

interface Command {
  readonly line: number;
  readonly time: string;
  readonly command: string;
  readonly result: string;
  readonly exit?: number | undefined;
  readonly output: string;
}
interface Message {
  readonly line: number;
  readonly time: string;
  readonly role: string;
  readonly text: string;
}
interface Touch {
  readonly line: number;
  readonly time: string;
  readonly file: string;
  readonly how: string;
}
export interface Session {
  readonly id: string;
  readonly folder: string;
  readonly messages: ReadonlyArray<Message>;
  readonly commands: ReadonlyArray<Command>;
  readonly touches: ReadonlyArray<Touch>;
}

/** What Codex calls the changes that aren't plain ones. */
const HOW = new Map([
  ["add", "created"],
  ["delete", "deleted"],
]);

/** Any JSON value, with every field allowed. A missing one is another `Any` that holds nothing. */
class Any {
  readonly value: unknown;
  constructor(value: unknown) {
    this.value = value;
  }
  get(key: string): Any {
    const value = this.value;
    return new Any(
      typeof value === "object" && value !== null && !Array.isArray(value)
        ? Reflect.get(value, key)
        : undefined,
    );
  }
  get text(): string {
    return typeof this.value === "string" ? this.value : "";
  }
  get number(): number | undefined {
    return typeof this.value === "number" ? this.value : undefined;
  }
  get list(): ReadonlyArray<Any> {
    return Array.isArray(this.value) ? this.value.map((v) => new Any(v)) : [];
  }
  get fields(): ReadonlyArray<readonly [string, Any]> {
    const value = this.value;
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? Object.entries(value).map(([k, v]) => [k, new Any(v)] as const)
      : [];
  }
  /** A text, or the texts of a list, one below the other. */
  get message(): string {
    if (typeof this.value === "string") return this.value;
    return this.list
      .map((part) => part.get("text").text)
      .filter((text) => text !== "")
      .join("\n");
  }
}

interface Row {
  readonly line: number;
  readonly json: Any;
}

/** The lines that are whole. A line without its end counts too. */
function rows(bytes: Uint8Array): Array<Row> {
  const out: Array<Row> = [];
  for (const [i, line] of new TextDecoder()
    .decode(bytes)
    .split("\n")
    .entries()) {
    try {
      out.push({ line: i + 1, json: new Any(JSON.parse(line)) });
    } catch {
      // Cut off, or not JSON.
    }
  }
  return out;
}

const byApp = (kind: string) => kind !== "" && kind !== "human";

function claude(
  id: string,
  isSubagent: boolean,
  all: ReadonlyArray<Row>,
  others: ReadonlySet<string>,
): Session {
  const folder =
    all.map((r) => r.json.get("cwd").text).find((cwd) => cwd !== "") ?? "";
  const own = all.filter(
    (r) => !others.has(r.json.get("forkedFrom").get("sessionId").text),
  );
  const messages: Array<Message> = [];
  const commands: Array<Command> = [];
  const touches: Array<Touch> = [];
  const say = (row: Row, role: string, text: string) => {
    if (text.trim() !== "")
      messages.push({
        line: row.line,
        time: row.json.get("timestamp").text,
        role,
        text,
      });
  };
  const typed = (text: string) => {
    const start = text.trimStart();
    const command = /<command-name>([^]*?)(?:<\/command-name>|$)/.exec(start);
    if (
      start.startsWith("<command-name>") ||
      start.startsWith("<command-message>")
    ) {
      const args = /<command-args>([^]*?)(?:<\/command-args>|$)/.exec(start);
      return [command?.[1]?.trim() ?? "", args?.[1]?.trim() ?? ""]
        .filter((s) => s !== "")
        .join(" ");
    }
    return /^(<local-command-|<task-notification|\[Request interrupted by user)/.test(
      start,
    )
      ? ""
      : text;
  };
  /** Each tool's end, by the ID of its call. */
  const ends = new Map<string, { readonly row: Row; readonly block: Any }>();
  for (const row of own)
    if (row.json.get("type").text === "user")
      for (const block of row.json.get("message").get("content").list)
        if (block.get("type").text === "tool_result") {
          const call = block.get("tool_use_id").text;
          if (!ends.has(call)) ends.set(call, { row, block });
        }
  for (const row of own) {
    const { json } = row;
    const time = json.get("timestamp").text;
    const type = json.get("type").text;
    const written =
      json.get("isMeta").value === true ||
      json.get("isCompactSummary").value === true ||
      byApp(json.get("origin").get("kind").text);
    if (type === "attachment") {
      const a = json.get("attachment");
      if (
        !written &&
        a.get("type").text === "queued_command" &&
        a.get("commandMode").text === "prompt" &&
        a.get("isMeta").value !== true &&
        !byApp(a.get("origin").get("kind").text)
      )
        say(row, "you", typed(a.get("prompt").message));
      continue;
    }
    const content = json.get("message").get("content");
    if (type === "user") {
      if (!written)
        say(row, isSubagent ? "lead agent" : "you", typed(content.message));
      if (!content.list.some((b) => b.get("type").text === "tool_result"))
        continue;
      const result = json.get("toolUseResult");
      for (const [question, answer] of result.get("answers").fields)
        if (answer.message !== "")
          say(row, "you", `${question}\n${answer.message}`);
      const diff = result.get("bashEditDiff");
      const files = (key: string) =>
        diff
          .get(key)
          .list.map((f) => f.text)
          .filter((f) => f !== "");
      const created = files("createdFiles");
      const deleted = files("deletedFiles");
      const changed = files("changedFiles").filter(
        (f) => !created.includes(f) && !deleted.includes(f),
      );
      for (const file of changed)
        touches.push({ line: row.line, time, file, how: "changed" });
      for (const file of created)
        touches.push({ line: row.line, time, file, how: "created" });
      for (const file of deleted)
        touches.push({ line: row.line, time, file, how: "deleted" });
      continue;
    }
    if (type !== "assistant") continue;
    if (typeof content.value === "string") say(row, "agent", content.value);
    for (const block of content.list) {
      if (block.get("type").text === "text")
        say(row, "agent", block.get("text").text);
      if (block.get("type").text !== "tool_use") continue;
      const name = block.get("name").text;
      const input = block.get("input");
      const found = ends.get(block.get("id").text);
      const end =
        found !== undefined && found.row.line > row.line ? found : undefined;
      const failed = end?.block.get("is_error").value === true;
      const result = end?.row.json.get("toolUseResult") ?? new Any(undefined);
      if (name === "ExitPlanMode") say(row, "agent", input.get("plan").text);
      if (name === "AskUserQuestion")
        for (const q of input.get("questions").list)
          say(
            row,
            "agent",
            [
              q.get("question").text,
              ...q.get("options").list.map((o) => {
                const more = o.get("description").text;
                return `- ${o.get("label").text}${more === "" ? "" : `: ${more}`}`;
              }),
            ].join("\n"),
          );
      if (name === "Bash" || name === "PowerShell") {
        const printed = end?.block.get("content").message ?? "";
        const streams = [result.get("stdout").text, result.get("stderr").text]
          .filter((s) => s !== "")
          .join("\n");
        const status = /^Exit code (-?\d+)/.exec(printed)?.[1];
        const inBackground = result.get("backgroundTaskId").text !== "";
        const explained = result.get("returnCodeInterpretation").text !== "";
        const exit = failed
          ? status === undefined
            ? undefined
            : Number(status)
          : end === undefined || inBackground || explained
            ? undefined
            : 0;
        commands.push({
          line: row.line,
          time,
          command: input.get("command").text,
          result:
            end === undefined
              ? "unknown"
              : failed
                ? "failed"
                : inBackground
                  ? "background"
                  : "ok",
          ...(exit === undefined ? {} : { exit }),
          output:
            streams !== ""
              ? streams
              : printed.replace(/^Exit code .*(\n|$)/, ""),
        });
      }
      const file = input.get(
        name === "NotebookEdit" ? "notebook_path" : "file_path",
      ).text;
      if (
        ["Read", "Edit", "MultiEdit", "Write", "NotebookEdit"].includes(name) &&
        !failed
      )
        touches.push({
          line: row.line,
          time,
          file,
          how:
            result.get("type").text === "create"
              ? "created"
              : name === "Read"
                ? "read"
                : "changed",
        });
    }
  }
  return { id, folder, messages, commands, touches };
}

/** Words as someone would type them. */
function typedOut(words: ReadonlyArray<string>): string {
  if (words.length === 3 && ["-lc", "-c", "-Command"].includes(words[1] ?? ""))
    return words[2] ?? "";
  return words
    .map((w) =>
      /^[\w/.\-+:@%,=\u0080-\u{10ffff}]+$/u.test(w)
        ? w
        : `'${w.replaceAll("'", String.raw`'\''`)}'`,
    )
    .join(" ");
}

function codex(id: string, all: ReadonlyArray<Row>): Session {
  const meta =
    all.find((r) => r.line === 1)?.json.get("payload") ?? new Any(undefined);
  const items = meta.get("history_mode").text === "paginated";
  const person =
    meta.get("parent_thread_id").text === "" ? "you" : "lead agent";
  const from = meta.get("subagent_history_start_ordinal").number ?? 0;
  const messages: Array<Message> = [];
  const commands: Array<Command> = [];
  const touches: Array<Touch> = [];
  const ends = new Map<string, string>();
  for (const { json } of all) {
    const p = json.get("payload");
    if (
      p.get("type").text === "function_call_output" &&
      !ends.has(p.get("call_id").text)
    )
      ends.set(p.get("call_id").text, p.get("output").message);
  }
  for (const { line, json } of all) {
    if (line === 1 || (json.get("ordinal").number ?? Infinity) < from) continue;
    const time = json.get("timestamp").text;
    const p = json.get("payload");
    const type = p.get("type").text;
    const say = (role: string, text: string) => {
      if (text.trim() !== "") messages.push({ line, time, role, text });
    };
    const patch = (changes: Any) => {
      for (const [file, change] of changes.fields) {
        const kind = change.get("type").text;
        touches.push({
          line,
          time,
          file,
          how: HOW.get(kind) ?? "changed",
        });
        const moved = change.get("move_path").text;
        if (moved !== "")
          touches.push({ line, time, file: moved, how: "created" });
      }
    };
    if (json.get("type").text === "event_msg" && type === "item_completed") {
      const item = p.get("item");
      const kind = item.get("type").text;
      const status = item.get("status").text;
      if (kind === "UserMessage") say(person, item.get("content").message);
      if (kind === "AgentMessage") say("agent", item.get("content").message);
      if (kind === "Plan") say("agent", item.get("text").text);
      if (kind === "ImageView")
        touches.push({ line, time, file: item.get("path").text, how: "read" });
      if (kind === "FileChange" && status !== "failed" && status !== "declined")
        patch(item.get("changes"));
      if (kind === "CommandExecution") {
        const exit = item.get("exit_code").number;
        const ended =
          status === "failed" || status === "declined"
            ? "failed"
            : status === "completed"
              ? "ok"
              : "unknown";
        commands.push({
          line,
          time,
          command: typedOut(item.get("command").list.map((w) => w.text)),
          result: exit === undefined ? ended : exit === 0 ? "ok" : "failed",
          ...(exit === undefined ? {} : { exit }),
          output: item.get("aggregated_output").text,
        });
      }
    }
    if (items) continue;
    if (json.get("type").text === "event_msg") {
      if (type === "user_message") say(person, p.get("message").text);
      if (type === "agent_message") say("agent", p.get("message").text);
      if (type === "patch_apply_end" && p.get("success").value === true)
        patch(p.get("changes"));
    }
    if (json.get("type").text !== "response_item" || type !== "function_call")
      continue;
    if (
      !["shell", "shell_command", "exec_command", "container.exec"].includes(
        p.get("name").text,
      )
    )
      continue;
    const input = new Any(JSON.parse(p.get("arguments").text));
    const command = [
      typedOut(input.get("command").list.map((w) => w.text)),
      input.get("command").text,
      input.get("cmd").text,
    ].find((c) => c !== "");
    if (command === undefined) continue;
    commands.push({
      line,
      time,
      command,
      ...oldEnd(ends.get(p.get("call_id").text)),
    });
  }
  return { id, folder: meta.get("cwd").text, messages, commands, touches };
}

function oldEnd(
  printed: string | undefined,
): Pick<Command, "result" | "exit" | "output"> {
  if (printed === undefined) return { result: "unknown", output: "" };
  const ended = (exit: number) => ({
    result: exit === 0 ? "ok" : "failed",
    exit,
  });
  try {
    const both = new Any(JSON.parse(printed));
    const exit = both.get("metadata").get("exit_code").number;
    if (exit !== undefined)
      return { ...ended(exit), output: both.get("output").text };
  } catch {
    // One of the plain forms.
  }
  const cut = printed.indexOf("\nOutput:\n");
  const head = cut < 0 ? printed : printed.slice(0, cut);
  const output = cut < 0 ? printed : printed.slice(cut + 9);
  const status = /(?:Exit code: |Process exited with code )(-?\d+)/.exec(
    head,
  )?.[1];
  if (status !== undefined) return { ...ended(Number(status)), output };
  return {
    result: head.includes("Process running with session ID")
      ? "background"
      : "unknown",
    output,
  };
}

/** Calls `f` with each session in the logs of `home`, one at a time. */
export function readEach(home: string, f: (session: Session) => void): void {
  const files = (folder: string): Array<string> => {
    const root = path.join(home, folder);
    if (!fs.existsSync(root)) return [];
    return fs
      .readdirSync(root, { recursive: true, encoding: "utf8" })
      .map((name) => path.join(root, name));
  };
  const claudes = files(".claude/projects").filter((f) => f.endsWith(".jsonl"));
  const ids = new Set(claudes.map((f) => path.basename(f, ".jsonl")));
  for (const file of claudes) {
    const isSubagent = file.includes("/subagents/");
    f(
      claude(
        path.basename(file, ".jsonl"),
        isSubagent,
        rows(fs.readFileSync(file)),
        ids,
      ),
    );
  }
  const codexes = [
    ...files(".codex/sessions"),
    ...files(".codex/archived_sessions"),
  ];
  for (const file of codexes) {
    const name = /rollout-.{19}-(.+?)\.jsonl(\.zst)?$/.exec(file);
    if (
      name === null ||
      (name[2] !== undefined && codexes.includes(file.slice(0, -4)))
    )
      continue;
    const bytes = fs.readFileSync(file);
    f(
      codex(
        name[1] ?? "",
        rows(name[2] === undefined ? bytes : zstdDecompressSync(bytes)),
      ),
    );
  }
}

export function readAll(home: string): Array<Session> {
  const out: Array<Session> = [];
  readEach(home, (session) => out.push(session));
  return out;
}

/** Without regard to case. With letters outside ASCII, only then do those count too. */
function has(text: string, word: string): boolean {
  if (/^[\0-\x7f]*$/.test(word)) {
    const lower = (s: string) => s.replaceAll(/[A-Z]/g, (c) => c.toLowerCase());
    return lower(text).includes(lower(word));
  }
  const fold = (s: string) =>
    s.replaceAll(/./gsu, (c) => c.toLowerCase().replace("ς", "σ"));
  return fold(text).includes(fold(word));
}

const NAME = String.raw`A-Za-z0-9_\-\u0080-\u{10ffff}`;
const quoted = (text: string) =>
  text.replaceAll(/[$()*+./?[\\\]^{|}]/g, String.raw`\$&`);

function namedIn(command: string, file: string, folder: string): boolean {
  const end = file.endsWith("/") ? "" : `(?![${NAME}]|\\.[${NAME}])`;
  const match = (before: string, name: string) =>
    new RegExp(`${before}${quoted(name)}${end}`, "iu").test(command);
  if (!file.startsWith("/")) return match(`(?<![${NAME}.])`, file);
  if (match(`(?<![${NAME}./])`, file)) return true;
  if (!file.toLowerCase().startsWith(`${folder.toLowerCase()}/`)) return false;
  const rest = file.slice(folder.length + 1);
  return (
    rest !== "" &&
    (match(`(?<![${NAME}./])`, rest) || match(`(?<![${NAME}./])\\./`, rest))
  );
}

function isFile(logged: string, file: string, folder: string): boolean {
  const full = path.resolve(folder, logged).toLowerCase();
  const asked = file.toLowerCase();
  if (logged === "") return false;
  if (asked.startsWith("/"))
    return asked.endsWith("/") ? full.startsWith(asked) : full === asked;
  return asked.endsWith("/")
    ? full.includes(`/${asked}`)
    : full.endsWith(`/${asked}`);
}

/** The newest first. The program doesn't say how it orders things that happened at once, so neither does this. */
export function answer(
  sessions: ReadonlyArray<Session>,
  q: Question,
): Array<Found> {
  const out: Array<Found> = [];
  const since = q.since ?? "";
  for (const s of sessions) {
    if (
      q.project !== undefined &&
      !s.folder.toLowerCase().includes(q.project.toLowerCase())
    )
      continue;
    if (q.said !== undefined)
      for (const m of s.messages)
        if (m.time >= since && q.said.every((word) => has(m.text, word)))
          out.push({
            session: s.id,
            line: m.line,
            time: m.time,
            role: m.role,
            text: m.text,
          });
    if (q.ran !== undefined)
      for (const { output, ...c } of s.commands) {
        if (c.time < since || (q.failed === true && c.result !== "failed"))
          continue;
        const words = q.ran;
        const fits = words.every((word) => has(c.command, word));
        if (
          fits ||
          (q.output === true && words.every((word) => has(output, word)))
        )
          out.push({ session: s.id, ...c });
      }
    const file = q.touched;
    if (file === undefined) continue;
    const groups = new Map<string, Array<Found>>();
    const add = (key: string, found: Found) => {
      groups.set(key, [...(groups.get(key) ?? []), found]);
    };
    for (const t of s.touches)
      if (t.time >= since && isFile(t.file, file, s.folder))
        add(`${t.how} ${t.file}`, { session: s.id, ...t });
    for (const c of s.commands)
      if (c.time >= since && namedIn(c.command, file, s.folder))
        add("", {
          session: s.id,
          line: c.line,
          time: c.time,
          how: "in a command",
          command: c.command,
        });
    for (const group of groups.values()) {
      const [latest] = group.toSorted((a, b) =>
        a.time === b.time ? b.line - a.line : a.time < b.time ? 1 : -1,
      );
      if (latest !== undefined) out.push({ ...latest, times: group.length });
    }
  }
  return out;
}

/** The program cuts longer texts. */
const LONG = 8000;

/** Everything about a match that both have to agree on, as one line. */
export function keyOf(f: Found): string {
  const kept = (text = "") =>
    new TextEncoder().encode(text).length > LONG ? "long" : text;
  return JSON.stringify([
    f.session,
    f.line,
    f.time,
    f.role ?? "",
    kept(f.text),
    kept(f.command),
    f.result ?? "",
    f.exit ?? "",
    f.file ?? "",
    f.how ?? "",
    f.times ?? "",
  ]);
}
