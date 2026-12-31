/**
 * A second reader of the same logs, to check the program's answers against. It was written from the README, its part for
 * the older logs of Codex from Codex's source, and its parts for Antigravity, OpenCode and T3 Code from
 * `docs/antigravity-logs.md`, `docs/opencode-logs.md` and `docs/t3-code-logs.md`. It is as simple as it can be: it reads
 * whole files, parses every line and looks through all entries. It lets SQLite itself read the databases, in a copy,
 * because opening one can change its files. T3 Code's real one is too large for that: see `threadsOf`.
 */
import { Database } from "bun:sqlite";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { zstdDecompressSync } from "node:zlib";

export interface Found {
  readonly app?: string | undefined;
  /** The thread of T3 Code. */
  readonly thread?: string | undefined;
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
  /** The folder that the person is in. The root when it is absent. */
  readonly here?: string;
  readonly failed?: boolean;
  readonly output?: boolean;
  readonly app?: string;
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
/** A line that only names the entry of T3 Code with the message, or whose writer only T3 Code can tell. */
interface Pointer {
  readonly line: number;
  readonly time: string;
  readonly item?: string | undefined;
  readonly text?: string | undefined;
  /** The words are T3 Code's own, unless the thread has them from the person. */
  readonly isT3s?: boolean;
  /** The session that the line was copied from. Its thread has the message. */
  readonly origin?: string;
}
export interface Session {
  readonly app: string;
  readonly thread?: string | undefined;
  /** T3 Code ran it, also when no thread says so. */
  readonly inT3?: boolean;
  readonly id: string;
  readonly folder: string;
  readonly messages: ReadonlyArray<Message>;
  readonly commands: ReadonlyArray<Command>;
  readonly touches: ReadonlyArray<Touch>;
  readonly pointers?: ReadonlyArray<Pointer>;
  /** What T3 Code has of a thread: the logs with a copy of something in it, also when that counts here. */
  readonly copies?: ReadonlyArray<string>;
}

/** What Codex calls the changes that aren't plain ones. */
const HOW = new Map([
  ["add", "created"],
  ["delete", "deleted"],
]);

/** Any JSON value, with every field allowed. A missing one is another `Any` that holds nothing. */
export class Any {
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
  // One line at a time, because the text of a whole log can take up more than a gigabyte.
  for (let line = 1, at = 0; at <= bytes.length; line += 1) {
    const found = bytes.indexOf(10, at);
    const end = found < 0 ? bytes.length : found;
    const text = new TextDecoder("utf-8", { ignoreBOM: line > 1 });
    try {
      out.push({
        line,
        json: new Any(JSON.parse(text.decode(bytes.subarray(at, end)))),
      });
    } catch {
      // Cut off, or not JSON.
    }
    at = end + 1;
  }
  return out;
}

/** The texts that aren't empty, with `between` between them. */
const joined = (between: string, texts: ReadonlyArray<string>) =>
  texts.filter((text) => text !== "").join(between);

/** What a tool says about a command that never ran. */
const REFUSED =
  /^(The user doesn't want to (proceed with this tool use|take this action right now)|PreToolUse:|Permission to use |Permission for this (action|tool use was denied)|<tool_use_error>)/;
/** What a tool says about a command that goes on. */
const GOES_ON =
  /^(Command running in background with ID: |Command was manually backgrounded|Command did not complete within its |Monitor started \()/;

const byApp = (kind: string) => kind !== "" && kind !== "human";

/**
 * A message in the log of an app, with who said it, or the entry of T3 Code that has it. `you` can still be an agent, and
 * `T3 Code` the person.
 */
type Heard =
  { readonly role: string; readonly text: string } | { readonly item: string };

/** A message that can be the person's goes to `ask`, because T3 Code can know better, and every other one to `say`. */
const sort = (
  all: ReadonlyArray<Heard>,
  say: (role: string, text: string) => void,
  ask: (about: Pick<Pointer, "item" | "text" | "isT3s">) => void,
) => {
  for (const said of all)
    if ("item" in said) ask(said);
    else if (said.role === "you") ask({ text: said.text });
    else if (said.role === "T3 Code") ask({ text: said.text, isT3s: true });
    else say(said.role, said.text);
};

/** What can stand above a message, up to its end. */
const ABOVE = [
  // Paragraphs.
  /^(?:Note: (?:the T3 server restarted, and |the agent runtime process exited, and |Stop on this thread also stopped |T3 Code stopped your previous turn )|The preceding assistant response in this thread came from a separate scheduled run\.\n)[^]*?(?:\n\n|$)/,
  /^You are in a side chat beside the main thread\. [^]*? to see the main thread's live state\./,
];
/** What T3 Code writes above the person's own words, when there is anything else above them. */
const BY_PERSON = /^User message:\n/;
const NOTED =
  /^\[T3 Code: [^\n]*?( sent this message, not the user\.\]| sent this prompt, not the user typing in this chat\.\]|, not from the user typing in this chat\.\])[^\S\n]*(?:\n|$)/;
/** T3 Code's own text for "go on", which the person's button sends as well. */
const GO_ON = "Continue where you left off.";
/** Messages that are always the same, with those that an app gets from T3 Code beside the thread. */
const ALWAYS =
  /^\s*(?:Continue where you left off\.|Continue from where you left off\.|Background task completed\.)\s*$/;
/** In place of the words of a message that only has files. */
const NO_WORDS = "[User attached one or more files without additional text.";
const COMPACT = "/compact";
/** The title of a copy that T3 Code makes of a long session of Claude Code, to shorten it in the background. */
const COPY = "T3 Code (background compaction)";
/** Above a message for which the person chose the deepest thinking. */
const DEEPEST = /^Ultrathink:\n/;
const T3_OWN = [
  /^Delegated tasks? finished\. (?:Read the result with task_status|Call task_status once) /,
  /^Delegated task[^\n]*(?: \[(?:completed|failed|cancelled|interrupted)\]| reached (?:a terminal state|terminal states)| asked a question and is still working| is blocked on a question)/,
  /^Continue where you left off\. Your last turn was cut short/,
  /^Handoff succeeded\. You're in the new worktree\./,
  /^The thread you launched, [^\n]*, ended: /,
  /^The user accepted moving this thread to [^\n]*, but the move failed: /,
  /^Your steer to thread [^\n]* may not have been delivered: /,
  // About a pull request that the thread watches.
  /^Update on pull request #[^\n]*, which T3 Code is watching for you:/,
  /^Pull request #[^\n]*, so T3 Code stopped watching it\./,
  /^T3 Code stopped watching pull request #[^\n]* because /,
  // The person's answer when an agent asks for a link to another computer.
  /^The user linked [^\n]* access\. Pass environmentId /,
  /^Linking [^\n]*\. Call t3_environment_link again if the user still wants it\./,
  /^The user declined to link (?:a machine\.|[^ \n]*[-/][^ \n]*\.\s*$)/,
  // What Codex had in the background.
  /^Background command completed(?:: | \(exit [^\n]*\): )/,
  /^Subagent (?:completed|failed): /,
];

/** Where an app runs, below the message, with the paragraphs that can follow. */
const RUNS_IN =
  /^<runtime_info>In case you're asked: you are running in T3 Code[^\n]*?<\/runtime_info>\s*(?:(?:<(pull_request_linking|workspace_folders)>[^]*?<\/\1>|(?:Use `t3_feedback` only |`t3_feedback` reports are )[^\n]*)\s*)*$/;
/** Paragraphs that T3 Code puts below a message. */
const BELOW = [
  /^A program reads the result of this turn, not a person\.\n/,
  /^\[Attached [^]*" (?:is saved at: |is unavailable: could not resolve )[^]*\]$/,
  /^Untrusted captured-window data follows as JSON\. [^]*\nEnd untrusted captured-window data\.$/,
  /^\[Optional captured-window context was truncated /,
];

function withoutBelow(text: string): string {
  const info = text.lastIndexOf("<runtime_info>");
  if (info >= 0 && RUNS_IN.test(text.slice(info)))
    return withoutBelow(text.slice(0, info).trimEnd());
  // A sound for an app that hears it, when there are several files.
  const sound =
    /(?:^|\n)\[Audio from [^\n\]]*[/\\][^\n\]]*\.(?:[Ww][Aa][Vv]|[Mm]4[Aa])\]\s*$/.exec(
      text,
    );
  if (sound !== null) return withoutBelow(text.slice(0, sound.index).trimEnd());
  const last = text.lastIndexOf("\n\n");
  const paragraph = text.slice(last < 0 ? 0 : last + 2).trimEnd();
  return BELOW.some((one) => one.test(paragraph))
    ? withoutBelow(text.slice(0, Math.max(last, 0)).trimEnd())
    : text;
}

interface Quote {
  readonly words: string;
  readonly comment: string;
}

/** `text` with what the person quoted from the agent in place of each `mark`, and what they wrote about it below. */
function withQuotes(
  text: string,
  mark: RegExp,
  quoteOf: (name: string) => Quote | undefined,
): string {
  const parts: Array<string> = [];
  let from = 0;
  for (const found of text.matchAll(mark)) {
    const quote = quoteOf(found[1] ?? "");
    if (quote === undefined) continue;
    parts.push(
      text.slice(from, found.index).trim(),
      joined("\n", [quote.words, quote.comment]),
    );
    from = found.index + found[0].length;
  }
  return from === 0
    ? text
    : joined("\n\n", [...parts, text.slice(from).trim()]);
}

/** An app gets the quotes in a list below the message. */
export function quotesInLog(text: string): string {
  const list =
    /^([^]*?)\n\n<assistant_citations>\n[^]*?\n(\[[^]*?)\n<\/assistant_citations>([^]*)$/.exec(
      text,
    );
  if (list === null) return text;
  const quotes = new Map(
    parsed(list[2] ?? "").list.map((one) => {
      const citation = one.get("citation");
      return [
        one.get("id").text,
        {
          words: citation.get("text").text,
          comment: citation.get("comment").text,
        },
      ] as const;
    }),
  );
  if (quotes.size === 0) return text;
  const [, above = "", , below = ""] = list;
  const own = withQuotes(above, /\[(assistant-quote-[^\]]*)\]/g, (name) =>
    quotes.get(name),
  );
  // The words of the agent stay as they are.
  return joined("\n\n", [
    own === above ? own.trim() : own,
    quotesInLog(below.trimStart()),
  ]);
}

/** T3 Code itself has each in the address of a link. */
export const quotesInThread = (text: string) =>
  withQuotes(
    text,
    /\[Assistant quote\]\(t3-citation:\/\/v1\/([^)]*)\)/g,
    (address) => {
      const query = new URLSearchParams(
        address.slice(address.indexOf("?") + 1),
      );
      return {
        words: query.get("text") ?? "",
        comment: query.get("comment") ?? "",
      };
    },
  );

/** The words of the person that `text` has below the history of another app's session. */
function belowHistory(text: string): string {
  const [head = "", count = "0"] = /^[^]*?\nSelected (\d+)/.exec(text) ?? [];
  // Each old message can have any line, so as many of them as there are come first.
  const old = text.slice(head.length).split("\n\n[Historical ");
  const last = Math.min(Number(count), old.length - 1);
  const rest = old.slice(last).join("\n\n[Historical ");
  const end = rest.indexOf("\n\nUser message:\n");
  return end < 0 ? text : rest.slice(end + 2);
}

/** The messages to the agent that one in the log of an app has, as someone wrote them. */
function heard(written: string, person: string): ReadonlyArray<Heard> {
  // Apps of MCP servers can say something first. Then comes the line for the deepest thinking.
  let text = written;
  for (let before = ""; before !== text;) {
    before = text;
    text = text.replace(/^<(external_mcp_app_[^ >]*)[^]*?<\/\1>\s*/, "");
  }
  text = text.replace(DEEPEST, "");
  const wrapped =
    /^<(t3_code(?:_orchestration)?_instructions)>[^]*?<\/\1>([^]*)$/.exec(text);
  if (wrapped !== null) {
    text = wrapped[2] ?? "";
    const from = text.indexOf("<user_request>\n");
    const to = text.lastIndexOf("\n</user_request>");
    if (from >= 0)
      text = text.slice(
        from + 15,
        to < 0 ? undefined : Math.max(to, from + 15),
      );
  }
  text = withoutBelow(text).replace(
    /^This thread's goal is already set\. Do not call create_goal\. Start working on it now: /,
    "",
  );
  if (text.endsWith("\n\nUser message:")) text += "\n";
  const whole = text;
  for (let before = ""; before !== text;) {
    before = text;
    if (text.startsWith("Context handoff (")) text = belowHistory(text);
    for (const above of ABOVE)
      if (above.test(text)) text = text.replace(above, "").trimStart();
  }
  if (text !== whole) text = text.replace(BY_PERSON, "");
  return messagesIn(text, person);
}

function messagesIn(text: string, person: string): ReadonlyArray<Heard> {
  if (text.trim() === "") return [];
  const note = NOTED.exec(text);
  const isAgents =
    note !== null && note[1]?.startsWith(" sent this prompt") === false;
  const own = note === null ? text : text.slice(note[0].length).trimStart();
  const pointer = /^Read the message with t3_thread_read (.*)/.exec(own);
  const isT3s =
    ALWAYS.test(own) ||
    own.startsWith(NO_WORDS) ||
    T3_OWN.some((one) => one.test(own));
  if (!isAgents && !isT3s && pointer === null)
    return [{ role: person, text: quotesInLog(own) }];
  // What someone else says in the same message is marked.
  const next = [...own.matchAll(/\n\n(?=User message:\n|\[T3 Code: )/g)].find(
    ({ index }) => {
      const rest = own.slice(index + 2);
      return BY_PERSON.test(rest) || NOTED.test(rest);
    },
  );
  const one = next === undefined ? own : own.slice(0, next.index).trimEnd();
  const first: Heard | undefined =
    pointer !== null
      ? { item: parsed(pointer[1] ?? "").get("itemId").text }
      : isAgents || (person === "lead agent" && ALWAYS.test(one))
        ? { role: "lead agent", text: one }
        : person === "you"
          ? { role: "T3 Code", text: quotesInLog(one) }
          : undefined;
  const rest = next === undefined ? "" : own.slice(next.index + 2);
  return [
    ...(first === undefined ? [] : [first]),
    ...messagesIn(rest.replace(BY_PERSON, ""), person),
  ];
}

/**
 * A message with a command in the middle, or empty. Claude Code writes the command alone first, and then a line of its own
 * that has the message and what the command stands for. It says how many of the texts are the message.
 */
const wholeIn = (row: Any): string => {
  const count = row.get("commandTextBlocks").get("own").number ?? 0;
  return row
    .get("message")
    .get("content")
    .list.filter((part) => part.get("type").text === "text")
    .slice(0, count)
    .map((part) => part.get("text").text)
    .filter((text) => text !== "")
    .join("\n");
};
const isCommand = (text: string) => /^\s*<command-(?:name|message)>/.test(text);

function claude(
  id: string,
  isSubagent: boolean,
  all: ReadonlyArray<Row>,
  countsHere: (row: Row) => boolean = () => true,
): Session {
  const folder =
    all.map((r) => r.json.get("cwd").text).find((cwd) => cwd !== "") ?? "";
  const own = all.filter(countsHere);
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
      return joined(" ", [command?.[1]?.trim() ?? "", args?.[1]?.trim() ?? ""]);
    }
    return /^(<local-command-|<task-notification|<bash-|\[Request interrupted by user)/.test(
      start,
    )
      ? ""
      : text;
  };
  /** A command that the person ran, whose output is still to come. */
  let byHand: { readonly row: Row; readonly command: string } | undefined;
  const pointers: Array<Pointer> = [];
  /** The last title so far. T3 Code gives its own to a copy that it shortens, and sends that `/compact` once. */
  let title = "";
  let isShortened = false;
  const hear = (row: Row, person: string, text: string) => {
    const { line, json } = row;
    // Which program ran the app. `cli` is a terminal, where nobody but the person writes.
    if (json.get("entrypoint").text === "cli") say(row, person, text);
    else
      sort(
        heard(text, person).filter((one) => {
          const isForCopy =
            title === COPY &&
            !isShortened &&
            "text" in one &&
            one.role === "you" &&
            one.text.trim() === COMPACT;
          isShortened ||= isForCopy;
          return !isForCopy;
        }),
        (role, own) => {
          say(row, role, own);
        },
        (about) =>
          pointers.push({
            line,
            time: json.get("timestamp").text,
            origin: json.get("forkedFrom").get("sessionId").text,
            ...about,
          }),
      );
  };
  /** The lines of commands whose message had words before the command, too. The next line has all of it. */
  const parts = new Set(
    own.flatMap(({ line, json }) => (wholeIn(json) === "" ? [] : [line - 1])),
  );
  const handOver = (printed: string | undefined) => {
    if (byHand === undefined) return;
    const { row, command } = byHand;
    byHand = undefined;
    if (command === "") return;
    commands.push({
      line: row.line,
      time: row.json.get("timestamp").text,
      command,
      result: printed === undefined ? "unknown" : "ended",
      output: printed ?? "",
    });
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
  /** The IDs of the messages that end with thinking, by the number of the line. */
  const thought = new Map<number, string>();
  for (const { line, json } of all)
    if (
      json.get("type").text === "assistant" &&
      json.get("message").get("content").list.at(-1)?.get("type").text ===
        "thinking"
    )
      thought.set(line, json.get("message").get("id").text);
  for (const row of own) {
    const { json } = row;
    const time = json.get("timestamp").text;
    const type = json.get("type").text;
    if (type === "custom-title") {
      const next = json.get("customTitle").text;
      if (next !== title) isShortened = false;
      title = next;
    }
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
        hear(row, "you", typed(a.get("prompt").message));
      continue;
    }
    const content = json.get("message").get("content");
    if (type === "user") {
      const text = content.message.trimStart();
      const tag = (name: string) =>
        text.split(`<${name}>`)[1]?.split(`</${name}>`)[0]?.trim() ?? "";
      if (text.startsWith("<bash-input>")) {
        handOver(undefined);
        byHand = { row, command: tag("bash-input") };
      }
      const printed = text.replace(/^<bash-input>[^]*?<\/bash-input>/, "");
      const inOutput = (name: string) =>
        printed.split(`<${name}>`)[1]?.split(`</${name}>`)[0]?.trim() ?? "";
      if (text.startsWith("<bash-") && /<bash-std(out|err)>/.test(printed))
        handOver(
          joined("\n", [inOutput("bash-stdout"), inOutput("bash-stderr")]),
        );
      const person = isSubagent ? "lead agent" : "you";
      const whole = wholeIn(json);
      if (whole !== "") hear(row, person, whole);
      else if (!written && !(parts.has(row.line) && isCommand(content.message)))
        hear(row, person, typed(content.message));
      if (!content.list.some((b) => b.get("type").text === "tool_result"))
        continue;
      const result = json.get("toolUseResult");
      for (const [question, answer] of result.get("answers").fields)
        if (answer.message !== "")
          say(row, "you", joined("\n", [question, answer.message]));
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
    const id = json.get("message").get("id").text;
    const isClaude = json.get("message").get("model").text.startsWith("claude");
    for (const [n, block] of content.list.entries()) {
      const isAgain =
        n === 0
          ? thought.get(row.line - 1) === id
          : content.list[n - 1]?.get("type").text === "thinking";
      if (
        block.get("type").text === "thinking" &&
        isAgain &&
        isClaude &&
        id !== ""
      )
        say(row, "agent", block.get("thinking").text);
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
            joined("\n- ", [
              q.get("question").text,
              ...q
                .get("options")
                .list.map((o) =>
                  joined(": ", [
                    o.get("label").text,
                    o.get("description").text,
                  ]),
                ),
            ]),
          );
      const command = input.get("command").text;
      if (["Bash", "PowerShell", "Monitor"].includes(name) && command !== "") {
        const printed = end?.block.get("content").message ?? "";
        const streams = [result.get("stdout").text, result.get("stderr").text]
          .filter((s) => s !== "")
          .join("\n");
        const status = /^Exit code (-?\d+)/.exec(printed)?.[1];
        const state =
          end === undefined
            ? "unknown"
            : failed
              ? REFUSED.test(printed)
                ? "refused"
                : "failed"
              : result.get("backgroundTaskId").text !== "" ||
                  result.get("taskId").text !== "" ||
                  GOES_ON.test(printed)
                ? "background"
                : "ok";
        // The app calls some exit statuses fine, and leaves out the number.
        const isExplained = result.get("returnCodeInterpretation").text !== "";
        const exit =
          state === "failed" && status !== undefined
            ? Number(status)
            : state === "ok" && !isExplained
              ? 0
              : undefined;
        commands.push({
          line: row.line,
          time,
          command,
          result: state,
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
  handOver(undefined);
  return { app: "claude", id, folder, messages, commands, touches, pointers };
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

/**
 * The files of a patch, by the grammar in Codex's `apply-patch/src/parser.rs`, which has these headers in all versions
 * from 0.62 on. A header may have spaces around it, but not where an update's own lines start with a space.
 */
function patched(
  patch: string,
): Array<{ readonly file: string; readonly how: string }> {
  const out: Array<{ readonly file: string; readonly how: string }> = [];
  let last = "";
  for (const line of patch.split("\n")) {
    const header =
      /^( *)\*\*\* (Add|Delete|Update|Move) (?:File|to):(.*)$/.exec(line);
    if (header === null || (last === "Update" && header[1] !== "")) continue;
    const [, , kind = "", file = ""] = header;
    if (kind !== "Move") last = kind;
    // It can be moved to where it is.
    else if (isSame(file.trim(), out.at(-1)?.file ?? "")) continue;
    out.push({
      file: file.trim(),
      how: { Delete: "deleted", Update: "changed" }[kind] ?? "created",
    });
  }
  return out;
}

/** Codex's `PathUri` is a URL of a file. */
function pathOf(url: string): string {
  try {
    return url.startsWith("file:///") ? fileURLToPath(url) : url;
  } catch {
    return url;
  }
}

/** The tools of Codex that run one command, and where their input has it. */
const SHELLS = new Set([
  "shell",
  "shell_command",
  "exec_command",
  "container.exec",
]);

function codex(id: string, all: ReadonlyArray<Row>): Session {
  const meta =
    all.find((r) => r.line === 1)?.json.get("payload") ?? new Any(undefined);
  const items = meta.get("history_mode").text === "paginated";
  const startedBy = meta.get("source").get("subagent");
  const isSubagent =
    startedBy.value !== undefined || meta.get("parent_thread_id").text !== "";
  const person = isSubagent ? "lead agent" : "you";
  const from = meta.get("subagent_history_start_ordinal").number ?? 0;
  const messages: Array<Message> = [];
  const commands: Array<Command> = [];
  const touches: Array<Touch> = [];
  const pointers: Array<Pointer> = [];
  const ends = new Map<string, string>();
  /** Patches with an event of their own. */
  const applied = new Set<string>();
  for (const { json } of all) {
    const p = json.get("payload");
    if (
      /^(function|custom_tool)_call_output$/.test(p.get("type").text) &&
      !ends.has(p.get("call_id").text)
    )
      ends.set(p.get("call_id").text, p.get("output").message);
    if (p.get("type").text === "patch_apply_end")
      applied.add(p.get("call_id").text);
  }
  let here = meta.get("cwd").text;
  for (const { line, json } of all) {
    if (line === 1 || (json.get("ordinal").number ?? Infinity) < from) continue;
    const time = json.get("timestamp").text;
    const p = json.get("payload");
    const type = p.get("type").text;
    const say = (role: string, text: string) => {
      if (text.trim() !== "") messages.push({ line, time, role, text });
    };
    const hear = (text: string) => {
      sort(heard(text, person), say, (about) =>
        pointers.push({ line, time, ...about }),
      );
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
      if (kind === "UserMessage") hear(item.get("content").message);
      if (kind === "AgentMessage") say("agent", item.get("content").message);
      if (kind === "Plan") say("agent", item.get("text").text);
      if (kind === "ImageView")
        touches.push({
          line,
          time,
          file: pathOf(item.get("path").text),
          how: "read",
        });
      if (kind === "FileChange" && status !== "failed" && status !== "declined")
        patch(item.get("changes"));
      if (kind === "CommandExecution") {
        // Codex gives a refused command the exit status -1, although it never ran.
        const status = exitOf(item);
        commands.push({
          line,
          time,
          command: typedOut(item.get("command").list.map((w) => w.text)),
          ...status,
          output: item.get("aggregated_output").text,
        });
      }
    }
    if (items) continue;
    if (json.get("type").text === "event_msg") {
      if (type === "user_message") hear(p.get("message").text);
      if (type === "agent_message") say("agent", p.get("message").text);
      if (type === "patch_apply_end" && p.get("success").value === true)
        patch(p.get("changes"));
    }
    if (json.get("type").text === "turn_context" && p.get("cwd").text !== "")
      here = p.get("cwd").text;
    if (json.get("type").text !== "response_item") continue;
    const call = p.get("call_id").text;
    const printed = ends.get(call);
    const run = (command: string) => {
      if (command !== "")
        commands.push({ line, time, command, ...oldEnd(printed) });
    };
    const apply = (input: string) => {
      const isDone = printed === undefined || oldEnd(printed).result === "ok";
      if (!applied.has(call) && isDone)
        for (const { file, how } of patched(input))
          touches.push({ line, time, file: path.resolve(here, file), how });
    };
    const name = p.get("name").text;
    if (type === "message") {
      // `core/src/user_shell_command.rs`: what the person ran with `!`.
      const own =
        /^<user_shell_command>\n<command>\n([^]*?)\n<\/command>\n<result>\n([^]*)\n<\/result>/.exec(
          p.get("content").message,
        );
      if (own !== null)
        commands.push({
          line,
          time,
          command: own[1] ?? "",
          ...oldEnd(own[2] ?? ""),
        });
    }
    if (type === "local_shell_call")
      run(
        typedOut(
          p
            .get("action")
            .get("command")
            .list.map((w) => w.text),
        ),
      );
    if (type === "custom_tool_call") {
      const input = p.get("input").text;
      if (name === "apply_patch") apply(input);
      if (name === "exec" && /(exec|shell)_command/.test(input)) run(input);
    }
    if (type !== "function_call") continue;
    const input = parsed(p.get("arguments").text);
    if (SHELLS.has(name))
      run(
        [
          typedOut(input.get("command").list.map((w) => w.text)),
          input.get("command").text,
          input.get("cmd").text,
        ].find((c) => c !== "") ?? "",
      );
    if (name === "apply_patch") apply(input.get("input").text);
    // The end is the picture, or one of two texts: that it worked, in the first versions, or why it didn't.
    if (
      name === "view_image" &&
      /^(attached local image path)?$/.test(printed ?? "")
    )
      touches.push({
        line,
        time,
        file: path.resolve(here, input.get("path").text),
        how: "read",
      });
  }
  return {
    app: "codex",
    id,
    folder: meta.get("cwd").text,
    messages,
    commands,
    touches,
    pointers,
  };
}

/** The text of the last of these tags, which stands on lines of its own, without the tags. */
function tagged(text: string, name: string): string | undefined {
  const lines = text.split("\n");
  const from = lines.indexOf(`<${name}>`);
  if (from < 0) return undefined;
  const to = lines.findLastIndex((line) => line.startsWith(`</${name}>`));
  return lines.slice(from + 1, to > from ? to : undefined).join("\n");
}

/** Antigravity starts each result with when it began and ended, and does so twice in some versions. */
const untimed = (text: string) =>
  text.replace(/^(?:(?:Created|Completed) At: .*(?:\n|$))+/, "");

/** What the app's words about a command that has ended say. */
function reported(
  text: string,
  known?: number,
): Pick<Command, "result" | "exit" | "output"> {
  const after = (mark: string, from: string) => {
    const at = from.indexOf(mark);
    return at < 0 ? "" : from.slice(at + mark.length);
  };
  const whole = (
    text.startsWith("The tool's output was truncated ")
      ? untimed(after("with the middle of the output truncated:\n", text))
      : text
  ).replace(/^Duration: .*(?:\n|$)/, "");
  const code = /^Command exited with code (-?\d+)/.exec(whole)?.[1];
  const exit = code === undefined ? known : Number(code);
  return {
    result: exit === undefined ? "ended" : exit === 0 ? "ok" : "failed",
    ...(exit === undefined ? {} : { exit }),
    output: code === undefined ? whole : after("\nCommand output:\n", whole),
  };
}

/** Who sent a message that the app passes on, and its text. */
const passedOn = (content: string) => {
  const [, head = "", rest = ""] =
    /\n\[Message\] ((?:(?! content=)[^])*) content=([^]*)$/.exec(content) ?? [];
  const end = rest.lastIndexOf("\n</SYSTEM_MESSAGE>");
  return {
    sender: / sender=(\S*)/.exec(` ${head}`)?.[1] ?? "",
    text: end < 0 ? rest : rest.slice(0, end),
  };
};

function antigravityEnd(
  step: Any | undefined,
  later: ReadonlyArray<Row>,
): Pick<Command, "result" | "exit" | "output"> {
  if (step === undefined) return { result: "unknown", output: "" };
  const status = step.get("status").text;
  const body = untimed(step.get("content").text);
  if (status === "INVALID") return { result: "refused", output: body };
  if (status === "ERROR") {
    const isRefusal =
      /^(tool call denied by |permission check failed for |JSON hook )/.test(
        step.get("error").text,
      );
    return { result: isRefusal ? "refused" : "failed", output: body };
  }
  if (body.startsWith("Tool is running as a background task")) {
    const task = /with task id: (.*)/.exec(body)?.[1];
    for (const { json } of later) {
      if (json.get("type").text !== "SYSTEM_MESSAGE") continue;
      const { sender, text } = passedOn(json.get("content").text);
      if (sender !== task || !text.startsWith("Task id ")) continue;
      const end = text.lastIndexOf("\nLog: file:");
      const words = end < 0 ? text : text.slice(0, end);
      return reported(words.split("\n").slice(1).join("\n"));
    }
    const mark = "\nLog output:\n";
    const at = body.indexOf(mark);
    return {
      result: "background",
      output: at < 0 ? "" : body.slice(at + mark.length),
    };
  }
  if (status !== "DONE")
    return { result: status === "CANCELED" ? "ended" : "unknown", output: "" };
  return reported(body, step.get("exit_code").number);
}

function antigravity(
  id: string,
  parent: string | undefined,
  folder: string,
  all: ReadonlyArray<Row>,
): Session {
  const messages: Array<Message> = [];
  const commands: Array<Command> = [];
  const touches: Array<Touch> = [];
  const pointers: Array<Pointer> = [];
  const HOWS = new Map([
    ["read_file", "read"],
    ["edit_file", "changed"],
    ["write_file", "created"],
  ]);
  for (const [i, { line, json }] of all.entries()) {
    const type = json.get("type").text;
    const time = json.get("created_at").text;
    const content = json.get("content").text;
    const say = (role: string, text: string) => {
      if (text.trim() !== "") messages.push({ line, time, role, text });
    };
    if (type === "USER_INPUT")
      sort(
        heard(tagged(content, "USER_REQUEST") ?? content, "you"),
        say,
        (about) => pointers.push({ line, time, ...about }),
      );
    if (type === "SYSTEM_MESSAGE" && parent !== undefined) {
      const { sender, text } = passedOn(content);
      if (sender === parent) say("lead agent", text);
    }
    if (type === "GENERIC") {
      const lines = untimed(content).replace(/^Duration: .*\n/, "");
      let rest = lines;
      for (let k = 1; rest.startsWith(`A${String(k)}: `); k++) {
        const end = rest.indexOf(`\nA${String(k + 1)}: `);
        const answer = rest.slice(
          `A${String(k)}: `.length,
          end < 0 ? undefined : end,
        );
        if (answer !== "User Skipped") say("you", answer);
        rest = end < 0 ? "" : rest.slice(end + 1);
      }
    }
    if (type !== "PLANNER_RESPONSE") continue;
    say("agent", content);
    const step = json.get("step_index").number;
    if (step === undefined || step < 0) continue;
    for (const [k, call] of json.get("tool_calls").list.entries()) {
      const number = step + 1 + k;
      const later = all.slice(i + 1);
      // A later call that has the number takes the results from there on.
      const again = later.findIndex((r) => {
        const from = r.json.get("step_index").number ?? -1;
        return (
          r.json.get("type").text === "PLANNER_RESPONSE" &&
          from >= 0 &&
          from < number &&
          number <= from + r.json.get("tool_calls").list.length
        );
      });
      const name = call.get("name").text;
      const input = call.get("args");
      const end = later.slice(0, again < 0 ? undefined : again).find(
        (r) =>
          r.json.get("type").text === "GENERIC" &&
          r.json.get("step_index").number === number &&
          // Only a state, and the result comes later.
          !(
            /^(RUNNING|WAITING)$/.test(r.json.get("status").text) &&
            !untimed(r.json.get("content").text).startsWith(
              "Tool is running as a background task",
            )
          ),
      );
      if (name === "send_message") say("agent", input.get("Message").text);
      if (name === "ask_question")
        for (const q of input.get("questions").list)
          say(
            "agent",
            joined("\n- ", [
              q.get("question").text,
              ...q.get("options").list.map((o) => o.text),
            ]),
          );
      const command = input.get("CommandLine").text;
      if (name === "run_command" && command !== "")
        commands.push({
          line,
          time,
          command,
          ...antigravityEnd(
            end?.json,
            all.filter((r) => r.line > (end?.line ?? 0)),
          ),
        });
      const how = HOWS.get(name);
      if (
        how !== undefined &&
        !/^(ERROR|INVALID|CANCELED)$/.test(end?.json.get("status").text ?? "")
      )
        touches.push({
          line,
          time,
          file: input.get("Path").text,
          how:
            name === "write_file" && input.get("Append").value === true
              ? "changed"
              : how,
        });
    }
  }
  return {
    app: "antigravity",
    id,
    folder,
    messages,
    commands,
    touches,
    pointers,
  };
}

/** Calls `f` with a copy of the database, which has what the app has put into its log, too. */
function copied<A>(file: string, f: (db: Database) => A): A {
  const work = fs.mkdtempSync(path.join(tmpdir(), "past-copy-"));
  const copy = path.join(work, "a.db");
  try {
    for (const end of ["", "-wal"])
      if (fs.existsSync(file + end)) fs.copyFileSync(file + end, copy + end);
    const db = new Database(copy);
    try {
      return f(db);
    } finally {
      db.close();
    }
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

const select = (db: Database, sql: string, ...values: Array<string | number>) =>
  db
    .query(sql)
    .all(...values)
    .map((row) => new Any(row));

const hasTable = (db: Database, name: string) =>
  select(db, "SELECT 1 FROM sqlite_schema WHERE name = ?", name).length > 0;

/** The folder of each session of Antigravity, by the session's ID. */
function foldersOf(list: string): Map<string, string> {
  if (!fs.existsSync(list)) return new Map();
  return copied(
    list,
    (db) =>
      new Map(
        select(db, "SELECT * FROM conversation_summaries").map((row) => {
          const [first] = parsed(row.get("workspace_uris").text).list;
          return [
            row.get("conversation_id").text,
            pathOf(first?.text ?? ""),
          ] as const;
        }),
      ),
  );
}

/** What a command printed, without what OpenCode says in its place or below it. */
function printedBy(text: string): string {
  const own = text.replace(
    /\n\n<((?:shell_|bash_)?metadata)>\n(?:(?!\n\n<\1>\n)[^])*\n<\/\1>$/,
    "",
  );
  return /^\(no output(, exit code 0)?\)$/.test(own) ? "" : own;
}

/** What a command printed that a release of 2025 ran, without the words that the app put below it then. */
function printedBefore(about: Any, text: string): string {
  if (about.get("truncated").value !== undefined) return text;
  return text
    .replace(/\n\n\(Command was aborted\)$/, "")
    .replace(/\n\n\(Command timed out after [^\n]*\)$/, "")
    .replace(/\n\n\(Output was truncated due to length limit\)$/, "");
}

/** What the app noted about a call. Before version 2.0 this had another name. */
const notesOf = (state: Any) =>
  state.get("metadata").value === undefined
    ? state.get("structured")
    : state.get("metadata");

/** What a person wrote when they refused a call. */
function wordsOf(error: Any): string {
  const why = error.text || error.get("message").text;
  const [, words] =
    /^(?:Error: )?The user rejected permission to use this specific tool call with the following feedback: ([^]*)$/.exec(
      why,
    ) ?? [];
  if (words !== undefined) return words;
  const isApps =
    /^Permission denied: | needs approval, and nobody is present to give it$/.test(
      why,
    );
  return error.get("type").text === "permission.rejected" && !isApps ? why : "";
}

/** What version 2 says that a program did to a file. */
const HOWS: Readonly<Record<string, string>> = {
  added: "created",
  deleted: "deleted",
};

/** Two names for one place, seen from the same folder. */
const isSame = (one: string, other: string) =>
  path.posix.normalize(one) === path.posix.normalize(other);

/** The old name for each part of a patch that renames a file, and an empty text for each other part. */
const renamed = (patch: string) =>
  patch
    .split(/^(?=\*\*\* (?:Add|Delete|Update) File:)/m)
    .slice(1)
    .map((part) => {
      const [, from = "", to] =
        /^\*\*\* Update File:(.*)\n\*\*\* Move to:(.*)/.exec(part) ?? [];
      return to === undefined || isSame(from.trim(), to.trim())
        ? ""
        : from.trim();
    });

/** How a command ended that started. */
function endedAs(
  about: Any,
  text: string,
): Pick<Command, "result" | "exit"> & { readonly shell?: string } {
  if (about.get("status").text === "running")
    return { result: "background", shell: about.get("shellID").text };
  const exit = about.get("exit").number;
  if (exit !== undefined) return { result: exit === 0 ? "ok" : "failed", exit };
  const isStopped =
    about.get("timeout").value === true ||
    about.get("killed").value === true ||
    about.get("signal").text !== "" ||
    /\n(shell|bash) tool terminated com{2,3}and after exceeding timeout|\n\n\(Command timed out after /.test(
      text,
    );
  return { result: isStopped ? "failed" : "ended" };
}

function toolEnd(state: Any): ReturnType<typeof endedAs> & {
  readonly output: string;
} {
  const about = notesOf(state);
  const texts = state.get("content").list.map((c) => c.get("text").text);
  const own = [state.get("output").text, ...texts].find((t) => t !== "") ?? "";
  // The app's notes still have what it cleared, and what a command has printed that has no end.
  const text = /^(\[Old tool result content cleared\])?$/.test(own)
    ? about.get("output").text
    : own;
  const error = state.get("error");
  switch (state.get("status").text) {
    case "completed": {
      const end = endedAs(about, text);
      return {
        ...end,
        output:
          end.shell === undefined ? printedBy(printedBefore(about, text)) : "",
      };
    }
    case "interrupted":
      return { result: "ended", output: printedBy(text) };
    case "error": {
      if (error.value === undefined)
        return { result: "failed", output: printedBy(text) };
      // Version 1 was still at it when version 2 took the session over.
      if (error.get("type").text === "tool.interrupted")
        return { result: "unknown", output: printedBy(text) };
      const why = error.text === "" ? error.get("message").text : error.text;
      if (about.get("interrupted").value === true) {
        const said = text === "" ? why : text;
        const notice = about.get("notice").text;
        const isThere = notice !== "" && said.endsWith(notice);
        return {
          result: "ended",
          output: isThere ? said.slice(0, -notice.length).trimEnd() : said,
        };
      }
      const isStopped =
        why !== "The user declined this tool call" &&
        (error.get("type").text === "aborted" ||
          why === "Tool execution aborted" ||
          why === "Command cancelled");
      return {
        result: isStopped ? "ended" : "refused",
        output: printedBy(text === "" ? why : text),
      };
    }
    default:
      return { result: "unknown", output: printedBy(text) };
  }
}

/** The end of a command that went on in the background, from the app's message about it. */
function laterEnd(
  data: Any,
  command: string,
): Pick<Command, "result" | "exit" | "output"> {
  const about = data.get("metadata");
  const state = about.get("state").text;
  const text = data.get("text").text;
  const head = ` command="${command}">\n`;
  const from = text.indexOf(head);
  const inside =
    from < 0
      ? ""
      : text.slice(from + head.length).replace(/(^|\n)<\/[^\n]*$/, "");
  // The app says where the output ends, and older versions don't.
  const length = about.get("outputLength").number;
  // The last paragraph can be the app's.
  const gap = inside.lastIndexOf("\n\n");
  const [before, rest] =
    gap < 0 ? ["", inside] : [inside.slice(0, gap), inside.slice(gap + 2)];
  const isApps =
    /^(Exit code: |Command (timed out |exited with code |cancelled|was killed))/.test(
      rest,
    );
  const output = printedBy(
    length !== undefined
      ? inside.slice(0, length)
      : isApps && (gap >= 0 || !rest.includes("\n"))
        ? before
        : inside,
  );
  if (state === "error" || state === "cancelled")
    return { result: state === "error" ? "failed" : "ended", output };
  const { result, exit } = endedAs(about, "");
  return { result, ...(exit === undefined ? {} : { exit }), output };
}

/**
 * The rows of a session's messages in their order: those of version 2, and those that only version 1 has. When version 2
 * has a message from version 1, its old row says what it was, unless someone has emptied that. A message is new when it was
 * written there after the takeover, also when someone brought it from another computer. Then its first part is new, too,
 * unlike that of an answer that was still going on. Of the older ones that it lacks, those without an `agent` were never in
 * it, and neither was any that comes before one that it has. From the first other one on, someone took them back. When
 * someone deleted the session, only the new ones are left of it.
 */
function messagesOf(
  db: Database,
  id: string,
  since: number,
  isDeleted: boolean,
): Array<{ readonly row: Any; readonly isFirst: boolean }> {
  const [hasSeq] = select(
    db,
    "SELECT 1 FROM pragma_table_info('session_message') WHERE name = 'seq'",
  );
  const out = !hasTable(db, "session_message")
    ? []
    : select(
        db,
        `SELECT * FROM session_message WHERE session_id = ? ORDER BY ${hasSeq === undefined ? "time_created, id" : "seq"}`,
        id,
      ).map((row) => ({ row, isFirst: false }));
  if (!hasTable(db, "message")) return out;
  const known = new Set(out.map(({ row }) => row.get("id").text));
  const time = (row: Any) => row.get("time_created").number ?? 0;
  const isNew = (row: Any) => {
    if (time(row) >= since) return true;
    if ((row.get("time_updated").number ?? 0) < since) return false;
    const [first] = !hasTable(db, "part")
      ? []
      : select(
          db,
          "SELECT * FROM part WHERE message_id = ? ORDER BY id LIMIT 1",
          row.get("id").text,
        );
    return first !== undefined && time(first) >= since;
  };
  const olds = select(
    db,
    "SELECT * FROM message WHERE session_id = ? ORDER BY time_created, id",
    id,
  );
  const isKnown = (row: Any) => known.has(row.get("id").text);
  const lastKnown = olds.findLastIndex(isKnown);
  const taken = olds.findIndex(
    (row, i) =>
      i > lastKnown &&
      !isNew(row) &&
      parsed(row.get("data").text).get("agent").text !== "",
  );
  for (const [i, row] of olds.entries()) {
    const isGone = isDeleted || (taken >= 0 && i >= taken);
    if (isKnown(row) || (!isNew(row) && isGone)) continue;
    // It comes before the first one of version 2 that is newer.
    const next = out.findIndex((m) => !m.isFirst && time(m.row) > time(row));
    out.splice(next < 0 ? out.length : next, 0, { row, isFirst: true });
  }
  const originals = new Map(olds.map((row) => [row.get("id").text, row]));
  return out.map((m) => {
    const row = originals.get(m.row.get("id").text);
    return row === undefined || isEmptied(db, row) ? m : { row, isFirst: true };
  });
}

/** Whether someone has deleted the parts of this message of version 1, or what a finished tool in it printed and noted. */
function isEmptied(db: Database, row: Any): boolean {
  const parts = partsOf(db, row.get("id").text).map((text) => parsed(text));
  return (
    parts.length === 0 ||
    parts.some((part) => {
      const state = part.get("state");
      return (
        (state.get("output").value === "" ||
          (state.get("output").value === undefined &&
            state.get("status").text === "completed")) &&
        Object.keys(state.get("metadata").value ?? {}).length === 0
      );
    })
  );
}

/** The parts of a message of version 1. */
const partsOf = (db: Database, message: string): ReadonlyArray<string> =>
  !hasTable(db, "part") && hasTable(db, "session_v2")
    ? []
    : select(
        db,
        "SELECT data FROM part WHERE message_id = ? ORDER BY id",
        message,
      ).map((row) => row.get("data").text);

/** A session of OpenCode. The number of a message is its place in the session. Messages of version 1 count from `since` on. */
function opencode(
  db: Database,
  about: Any,
  since: number,
  isDeleted: boolean,
  others: ReadonlySet<string>,
): Session & { readonly changed: number } {
  const id = about.get("id").text;
  const origin = about.get("fork_session_id").text;
  const messages: Array<Message> = [];
  const commands: Array<Command> = [];
  const touches: Array<Touch> = [];
  const pointers: Array<Pointer> = [];
  const isApart = hasTable(db, "session_part");
  const own = messagesOf(db, id, since, isDeleted);
  const all = own
    .map(({ row, isFirst }, i) => {
      const message = row.get("id").text;
      const parts = isFirst
        ? partsOf(db, message)
        : isApart
          ? select(
              db,
              "SELECT data FROM session_part WHERE session_id = ? AND message_id = ? ORDER BY ordinal",
              id,
              message,
            ).map((p) => p.get("data").text)
          : [];
      return {
        row,
        isFirst,
        line: i + 1,
        parts,
      };
    })
    // The copies are the first session's, as long as it has the message itself.
    .filter(
      ({ row, isFirst }) =>
        isFirst ||
        !others.has(origin) ||
        !row.get("id").text.endsWith(`_${String(row.get("seq").number)}`) ||
        select(
          db,
          "SELECT 1 FROM session_message WHERE session_id = ? AND seq = ? AND time_created = ?",
          origin,
          row.get("seq").number ?? 0,
          row.get("time_created").number ?? 0,
        ).length === 0,
    )
    .flatMap(({ row, isFirst, line, parts }) => {
      try {
        const data = new Any(JSON.parse(row.get("data").text || "null"));
        const kind = isFirst ? data.get("role").text : row.get("type").text;
        const inside =
          isFirst || kind === "assistant"
            ? parts.map((p) => new Any(JSON.parse(p)))
            : [];
        const time = new Date(
          row.get("time_created").number ?? 0,
        ).toISOString();
        // A summary of what came before, by version 1.
        if (isFirst && data.get("summary").value === true) return [];
        return [{ line, isFirst, kind, data, parts: inside, time }];
      } catch {
        // Damaged.
        return [];
      }
    });
  for (const { line, isFirst, kind, data, parts, time } of all) {
    const person =
      about.get("parent_id").text !== "" ||
      data.get("metadata").get("sessionOrigin").value !== undefined
        ? "lead agent"
        : "you";
    const say = (role: string, text: string, at = time) => {
      if (text.trim() !== "") messages.push({ line, time: at, role, text });
    };
    const hear = (text: string) => {
      sort(heard(text, person), say, (about) =>
        pointers.push({ line, time, ...about }),
      );
    };
    const run = (command: string, state: Any, at: string) => {
      const { shell = "", ...end } = toolEnd(state);
      const later =
        shell === ""
          ? undefined
          : all.find(
              (m) =>
                m.line > line &&
                m.kind === "synthetic" &&
                m.data.get("metadata").get("shellID").text === shell,
            );
      commands.push({
        line,
        time: at,
        command,
        ...(later === undefined ? end : laterEnd(later.data, command)),
      });
    };
    /** `inside` has what the program did to files, when the call comes from one: only its own list says so. */
    const tool = (
      name: string,
      state: Any,
      at: string,
      inside?: Array<{ readonly file: string; readonly how: string }>,
    ): void => {
      const input = state.get("input");
      const notes = notesOf(state);
      const refusal = wordsOf(state.get("error"));
      if (refusal !== "") say("you", refusal, at);
      const touch = (file: string, how: string) => {
        if (file !== "") touches.push({ line, time: at, file, how });
      };
      const command = input.get("command").text;
      if ((name === "shell" || name === "bash") && command !== "")
        run(command, state, at);
      if (name === "question") {
        for (const q of input.get("questions").list)
          say(
            "agent",
            joined("\n- ", [
              q.get("question").text,
              ...q
                .get("options")
                .list.map((o) =>
                  joined(": ", [
                    o.get("label").text,
                    o.get("description").text,
                  ]),
                ),
            ]),
            at,
          );
        for (const answer of notes.get("answers").list)
          say(
            "you",
            joined(
              "\n",
              answer.list.map((a) => a.text),
            ),
            at,
          );
      }
      if (name === "execute") {
        const rest = notes.get("files").list.map((f) => ({
          file: f.get("file").text,
          how: HOWS[f.get("status").text] ?? "changed",
        }));
        for (const call of notes.get("toolCalls").list)
          if (call.get("tool").text !== "execute")
            tool(call.get("tool").text, call, at, rest);
        for (const { file, how } of rest) touch(file, how);
      }
      if (state.get("status").text !== "completed") return;
      const renames = renamed(input.get("patchText").text);
      const files = notes.get("files").list.flatMap((f, i, { length }) => {
        const [file = ""] = [f.get("file").text, f.get("filePath").text].filter(
          (t) => t !== "",
        );
        const what = f.get("status").text || f.get("type").text;
        const how = what.startsWith("add")
          ? "created"
          : what.startsWith("delete")
            ? "deleted"
            : "changed";
        const before =
          length === renames.length && f.get("movePath").text === ""
            ? (renames[i] ?? "")
            : "";
        // Version 2 has the new name only. The old one is in the patch.
        return [
          { file: before, how: "changed" },
          { file, how: before === "" ? how : "created" },
          {
            file: isSame(file, f.get("movePath").text)
              ? ""
              : f.get("movePath").text,
            how: "created",
          },
        ].filter((c) => c.file !== "");
      });
      const file = input.get("path").text || input.get("filePath").text;
      const [only] = files.length === 1 ? files : [];
      /** What the program did to this file next, taken off its list. */
      const next = (one: string) => {
        const i = (inside ?? []).findIndex(
          (c) =>
            one.replace(/^\.\//, "") === c.file ||
            (path.isAbsolute(one) && one.endsWith(`/${c.file}`)),
        );
        return i === -1 ? undefined : inside?.splice(i, 1)[0]?.how;
      };
      if (name === "read") touch(file, "read");
      else if (inside !== undefined && (name === "edit" || name === "write"))
        touch(file, next(file) ?? "changed");
      else if (name === "edit") touch(file, only?.how ?? "changed");
      else if (name === "write") {
        const said = state
          .get("content")
          .list.map((c) => c.get("text").text)
          .find((t) => t !== "");
        const isThere = notes.get("exists").value ?? said?.startsWith("Wrote ");
        touch(file, only?.how ?? (isThere === true ? "changed" : "created"));
      }
      if (name === "patch" || name === "apply_patch")
        for (const c of files.length > 0
          ? files
          : patched(input.get("patchText").text)) {
          next(c.file);
          touch(c.file, c.how);
        }
    };
    if (kind === "user" && isFirst)
      hear(
        joined(
          "\n\n",
          parts
            .filter(
              (p) =>
                p.get("type").text === "text" &&
                p.get("synthetic").value !== true &&
                p.get("ignored").value !== true,
            )
            .map((p) => p.get("text").text),
        ),
      );
    else if (kind === "user")
      hear(
        data
          .get("text")
          .text.split("\n\n")
          // This stands in place of a file that version 1 had with the message.
          .filter(
            (p) =>
              !/^\[Attachment unavailable after migration: .*\)\]$/s.test(p),
          )
          .join("\n\n"),
      );
    if (kind === "shell" && data.get("command").text !== "") {
      const exit = data.get("exit").number;
      const status = data.get("status").text;
      commands.push({
        line,
        time,
        command: data.get("command").text,
        ...(exit === undefined
          ? {
              result:
                { running: "unknown", timeout: "failed" }[status] ?? "ended",
            }
          : { result: exit === 0 ? "ok" : "failed", exit }),
        output:
          data.get("output").text || data.get("output").get("output").text,
      });
    }
    if (kind !== "assistant") continue;
    for (const part of [
      ...parts,
      ...(isFirst ? [] : data.get("content").list),
    ]) {
      if (
        part.get("type").text === "text" &&
        part.get("synthetic").value !== true &&
        part.get("ignored").value !== true
      )
        say("agent", part.get("text").text);
      if (part.get("type").text !== "tool") continue;
      const state = part.get("state");
      const ms =
        state.get("time").get("start").number ??
        part.get("time").get("ran").number ??
        part.get("time").get("created").number;
      if (state.get("input").fields.length > 0)
        tool(
          part.get("name").text || part.get("tool").text,
          state,
          ms === undefined ? time : new Date(ms).toISOString(),
        );
    }
  }
  return {
    app: "opencode",
    id,
    folder: about.get("directory").text,
    messages,
    commands,
    touches,
    pointers,
    changed: Math.max(
      ...[about, ...own.map(({ row }) => row)].map(
        (row) => row.get("time_updated").number ?? 0,
      ),
    ),
  };
}

type Kept = ReturnType<typeof opencode> & {
  readonly since: number;
  /** The IDs of the sessions above this one, the nearest first. */
  readonly above: ReadonlyArray<string>;
};

/** The sessions of a database of OpenCode. One that is in the tables of both versions counts once. */
function opencodeIn(db: Database): Array<Kept> {
  // When version 2 began to take the sessions of version 1 over.
  const [start] = hasTable(db, "kv")
    ? select(db, "SELECT * FROM kv WHERE key = 'migration.v1-v2'")
    : [];
  const since = start?.get("time_created").number ?? 0;
  const state = parsed(start?.get("value").text ?? "");
  /** Whether version 2 has taken this session over. It begins with the last ID. */
  const isTaken = (id: string) =>
    state.get("phase").text === "completed" ||
    (state.get("cursor").text !== "" && id >= state.get("cursor").text);
  const news = hasTable(db, "session_v2")
    ? select(db, "SELECT * FROM session_v2")
    : [];
  const ids = new Set(news.map((row) => row.get("id").text));
  const olds = (
    hasTable(db, "session") ? select(db, "SELECT * FROM session") : []
  )
    .filter((row) => !ids.has(row.get("id").text))
    .map((row) => ({
      row,
      // Someone deleted it in version 2, and version 1 can have gone on with it.
      isDeleted:
        (row.get("time_created").number ?? 0) < since &&
        isTaken(row.get("id").text),
    }))
    .filter(
      ({ row, isDeleted }) =>
        !isDeleted ||
        messagesOf(db, row.get("id").text, since, true).length > 0,
    );
  for (const { row } of olds) ids.add(row.get("id").text);
  const parents = new Map(
    [...olds.map(({ row }) => row), ...news].map((row) => [
      row.get("id").text,
      row.get("parent_id").text,
    ]),
  );
  const kept = (row: Any, from: number, isDeleted: boolean): Kept => ({
    ...opencode(db, row, from, isDeleted, ids),
    since: from,
    above: linesOf(row.get("id").text, parents),
  });
  return [
    ...news.map((row) => kept(row, since, false)),
    ...olds.map(({ row, isDeleted }) =>
      kept(row, isDeleted ? since : 0, isDeleted),
    ),
  ];
}

/** What the sessions are given to, each with the IDs of those above it, the nearest first. */
type Each = (session: Session, above: ReadonlyArray<string>) => void;

/** The sessions above `id`. Damaged data can lead round in a circle. */
function linesOf(id: string, parents: ReadonlyMap<string, string>) {
  const out: Array<string> = [];
  for (let up = parents.get(id) ?? ""; up !== "" && out.length < 16;) {
    out.push(up);
    up = parents.get(up) ?? "";
  }
  return out;
}

/** The sessions of all databases. Version 2 took those of its beta over from another database, which is still there. */
function opencodes(folder: string): Array<Kept> {
  if (!fs.existsSync(folder)) return [];
  const all = fs
    .readdirSync(folder)
    .filter((name) => /^opencode(-.*)?\.db$/.test(name))
    .toSorted()
    .toReversed()
    .flatMap((name) => copied(path.join(folder, name), opencodeIn));
  return all.filter((session, i) => {
    const same = all.filter((other) => other.id === session.id);
    const newest = Math.max(...same.map((other) => other.changed));
    const first = same.find((other) => other.changed === newest);
    if (first === undefined || all.indexOf(first) === i) return true;
    // An older one only counts when it went on after that.
    return (
      session.changed !== newest &&
      session.changed > Math.max(session.since, first.since)
    );
  });
}

const STATUS = new Map([
  ["declined", "refused"],
  ["failed", "failed"],
  ["completed", "ok"],
]);

function exitOf(item: Any): Pick<Command, "result" | "exit"> {
  const result = STATUS.get(item.get("status").text) ?? "unknown";
  const exit = item.get("exit_code").number;
  if (exit === undefined || result === "refused") return { result };
  return { result: exit === 0 ? "ok" : "failed", exit };
}

/** The input of a tool. A model wrote it, so it can be broken. */
function parsed(text: string): Any {
  try {
    return new Any(JSON.parse(text));
  } catch {
    return new Any(undefined);
  }
}

/** The end of a tool, in the words of `format_exec_output_for_model` and of the tools in `core/src/tools`. */
function oldEnd(
  printed: string | undefined,
): Pick<Command, "result" | "exit" | "output"> {
  if (printed === undefined) return { result: "unknown", output: "" };
  const ended = (exit: number) => ({
    result: exit === 0 ? "ok" : "failed",
    exit,
  });
  const both = parsed(printed);
  const exit = both.get("metadata").get("exit_code").number;
  if (exit !== undefined)
    return { ...ended(exit), output: both.get("output").text };
  const cut = printed.indexOf("\nOutput:\n");
  const head = cut < 0 ? printed : printed.slice(0, cut);
  const output = cut < 0 ? printed : printed.slice(cut + 9);
  const status = /(?:Exit code: |Process exited with code )(-?\d+)/.exec(
    head,
  )?.[1];
  if (status !== undefined) return { ...ended(Number(status)), output };
  const states = [
    [
      /Process running with session ID|^Script running with cell ID/,
      "background",
    ],
    [/^Script failed/, "failed"],
    [/^(?!exec_command failed)[^]*rejected by user/, "refused"],
    [/^`[^]*` rejected: /, "refused"],
    [
      /^exec_command failed[^]*: Create(?:Process|Session) \{ message: "Rejected\(/,
      "refused",
    ],
    [
      /^(?:approval required by policy|approval policy disallowed|execpolicy (?:forbids|requires approval)|This action was rejected|The automatic permission approval review did not finish|Command blocked by PreToolUse hook: |approval policy is |PermissionRequest hook denied approval)/,
      "refused",
    ],
  ] as const;
  return {
    result: states.find(([pattern]) => pattern.test(head))?.[1] ?? "ended",
    output,
  };
}

/** The tables of T3 Code. */
const T3 = "orchestration_v2_projection_";

/** A thread of T3 Code, with the app's own ID of each session that ran in it. */
export interface Thread {
  readonly id: string;
  /** When it last changed. */
  readonly changed: string;
  readonly folder: string;
  /** The app made it for a subagent of its own, and this one is above it. */
  readonly above?: string | undefined;
  /** Someone went on from that thread in this one, with a copy of its session. */
  readonly forked?: string | undefined;
  /** The subagent that it is, and the app that made it. */
  readonly agent?: { readonly id: string; readonly app: string } | undefined;
  readonly sessions: ReadonlyArray<{
    readonly part: string;
    readonly id: string;
    readonly app: string;
  }>;
  /** For each run the sessions that it was in, and what the entries call each. None when the app never started. */
  readonly runs: ReadonlyMap<
    string,
    ReadonlyArray<{ readonly part: string; readonly id: string }>
  >;
  /** The session that T3 Code made the thread for, or an empty text when its first messages come from another place. */
  readonly source?: string | undefined;
}

const appOf = (driver: string) =>
  driver === "claudeAgent" ? "claude" : driver;

function threadsIn(db: Database): Map<string, Thread> {
  const json = (row: Any) => parsed(row.get("payload_json").text);
  const roots = new Map(
    select(db, "SELECT * FROM projection_projects").map((row) => [
      row.get("project_id").text,
      row.get("workspace_root").text,
    ]),
  );
  const sessions = Map.groupBy(
    select(
      db,
      `SELECT thread_id, provider_thread_id, payload_json FROM ${T3}provider_threads ORDER BY rowid`,
    ),
    (row) => row.get("thread_id").text,
  );
  /** Each start of an app for a run. The ID of the session has been in the data since November 2026. */
  const attempts = Map.groupBy(
    select(
      db,
      `SELECT thread_id, run_id, provider_thread_id, payload_json FROM ${T3}run_attempts ORDER BY rowid`,
    ),
    (row) => row.get("thread_id").text,
  );
  const agents = new Map(
    select(
      db,
      `SELECT child_thread_id, payload_json FROM ${T3}subagents WHERE origin = 'provider_native'`,
    ).map((row) => {
      const about = json(row);
      return [
        row.get("child_thread_id").text,
        {
          id: about.get("nativeTaskRef").get("nativeId").text,
          app: about.get("driver").text,
        },
      ];
    }),
  );
  return new Map(
    select(
      db,
      `SELECT thread_id, project_id, updated_at, payload_json FROM ${T3}threads WHERE deleted_at IS NULL`,
    ).map((row) => {
      const id = row.get("thread_id").text;
      const about = json(row);
      const from = about.get("lineage");
      const isNative =
        from.get("relationshipToParent").text === "subagent" &&
        about.get("creationSource").text === "provider";
      const own = (sessions.get(id) ?? []).map((s) => ({
        part: s.get("provider_thread_id").text,
        id: json(s).get("nativeThreadRef").get("nativeId").text,
        app: json(s).get("driver").text,
      }));
      const runs = new Map<string, Array<{ part: string; id: string }>>();
      for (const attempt of attempts.get(id) ?? []) {
        const data = json(attempt);
        const part = attempt.get("provider_thread_id").text;
        const session =
          data.get("nativeThreadId").text ||
          (data.get("startedAt").text === ""
            ? ""
            : (own.find((s) => s.part === part)?.id ?? ""));
        const run = attempt.get("run_id").text;
        const before = runs.get(run) ?? [];
        runs.set(
          run,
          session === "" ? before : [...before, { part, id: session }],
        );
      }
      return [
        id,
        {
          id,
          runs,
          changed: row.get("updated_at").text,
          folder:
            about.get("worktreePath").text ||
            (roots.get(row.get("project_id").text) ?? ""),
          above: isNative ? from.get("parentThreadId").text : undefined,
          forked:
            from.get("relationshipToParent").text === "fork"
              ? from.get("parentThreadId").text
              : undefined,
          agent: agents.get(id),
          sessions: own,
          source:
            about.get("historyOrigin").text === "v1_import"
              ? (/^import:[^:]*:([^]*)$/.exec(id)?.[1] ?? own[0]?.id ?? "")
              : undefined,
        },
      ];
    }),
  );
}

/** How the IDs start of messages that are in the log of a session, too. */
const OF_SESSION = "agent-session-import:";

/** Who wrote a message to the agent that T3 Code has, and what. */
function writtenIn(item: Any): { role: string; text: string } | undefined {
  const by = item.get("createdBy").text;
  const text = item.get("text").text.replace(DEEPEST, "");
  if (item.get("idleCompaction").value !== undefined) return undefined;
  /** What someone wrote about lines of a change, and about a part of a page. */
  const comments = item
    .get("context")
    .get("records")
    .list.map((one) => {
      const kind = one.get("kind").text;
      if (kind === "review-comment") return one.get("text").text;
      return kind === "preview-annotation" ? one.get("comment").text : "";
    });
  const all = (own: string) => joined("\n", [quotesInThread(own), ...comments]);
  if (by === "user" || item.get("scheduledTaskId").value !== undefined)
    return text.trim() === GO_ON
      ? undefined
      : { role: "you", text: all(text.startsWith(NO_WORDS) ? "" : text) };
  return by === "agent" && item.get("creationSource").text === "server"
    ? undefined
    : { role: "lead agent", text: all(text) };
}

/** Without spaces, and with a skill as Claude Code has it, because its log has some messages in another way. */
const core = (text: string) =>
  text.replaceAll(/[\0- ]+/g, "").replaceAll("$", "/");

/**
 * What T3 Code has of a message that a log only points to, or who wrote one that looks like the person's there. A copied one
 * can be in any of `its` threads.
 */
function entryIn(
  db: Database,
  { item, text = "", time, isT3s = false }: Pointer,
  its: ReadonlyArray<string>,
): ReturnType<typeof writtenIn> {
  if (item !== undefined)
    return select(
      db,
      `SELECT payload_json FROM ${T3}turn_items WHERE turn_item_id = ?`,
      item,
    )
      .map((row) => writtenIn(parsed(row.get("payload_json").text)))
      .at(0);
  const own = isT3s ? undefined : { role: "you", text };
  if (its.length === 0) return own;
  const isCompact = text.trim() === COMPACT;
  const all = its
    .flatMap((thread) =>
      select(
        db,
        `SELECT payload_json FROM ${T3}turn_items WHERE thread_id = ? AND type = 'user_message' ORDER BY ordinal`,
        thread,
      ),
    )
    .map((row) => parsed(row.get("payload_json").text))
    .filter(
      (one) =>
        core(quotesInThread(one.get("text").text.replace(DEEPEST, ""))) ===
        core(text),
    )
    .map((one) => ({ at: timeOf(one), role: writtenIn(one)?.role }))
    .toSorted((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  const nearest =
    all.findLast(({ at }) => at <= time) ?? (isCompact ? undefined : all[0]);
  // T3 Code doesn't note each `/compact` of its own.
  if (nearest === undefined) return isCompact ? undefined : own;
  // With several at the same time, it is the person's when one of them is.
  const roles = new Set(
    all.filter(({ at }) => at === nearest.at).map((one) => one.role),
  );
  const role = ["you", "lead agent"].find((one) => roles.has(one));
  return role === undefined ? undefined : { role, text };
}

/** The answers in an entry about questions. */
const answersOf = (item: Any) =>
  item.get("questionAnswer").get("answers").fields;

const timeOf = (item: Any) =>
  ["startedAt", "completedAt", "updatedAt"]
    .map((key) => item.get(key).text)
    .find((at) => at !== "") ?? "";

/** What someone said, ran or touched in a thread, as T3 Code has it. The number of an entry is its place in the thread. */
function threadIn(
  db: Database,
  thread: Thread,
  app: string,
  isLogged: (part: string, run: string, item: string) => boolean,
  isAsked: (item: string) => boolean,
): Session {
  const messages: Array<Message> = [];
  const commands: Array<Command> = [];
  const touches: Array<Touch> = [];
  const all = select(
    db,
    `SELECT turn_item_id, provider_thread_id, run_id, ordinal, payload_json FROM ${T3}turn_items WHERE thread_id = ? AND type NOT IN ('reasoning', 'checkpoint') ORDER BY ordinal`,
    thread.id,
  );
  /** The answers in entries about questions. T3 Code can have made a message of them, too. */
  const answered = new Set(
    all
      .map((row) => parsed(row.get("payload_json").text))
      .filter((item) => item.get("type").text === "user_input_request")
      .filter((item) => answersOf(item).length > 0)
      .map((item) => `async-answer:${item.get("requestId").text}`),
  );
  for (const row of all) {
    const id = row.get("turn_item_id").text;
    if (
      isLogged(row.get("provider_thread_id").text, row.get("run_id").text, id)
    )
      continue;
    const line = Math.max(1, row.get("ordinal").number ?? 0);
    const item = parsed(row.get("payload_json").text);
    if (answered.has(item.get("messageId").text)) continue;
    const time = timeOf(item);
    const status = item.get("status").text;
    const say = (role: string, text: string) => {
      if (text.trim() !== "") messages.push({ line, time, role, text });
    };
    const touch = (file: string, how: string) => {
      if (file !== "" && status === "completed")
        touches.push({ line, time, file, how });
    };
    switch (item.get("type").text) {
      case "user_message":
        for (const said of id.startsWith(OF_SESSION)
          ? heard(item.get("text").text, "you").map((one) =>
              "item" in one
                ? entryIn(db, { line, time, item: one.item }, [])
                : one.role === "T3 Code"
                  ? undefined
                  : one,
            )
          : [writtenIn(item)])
          if (said !== undefined) say(said.role, said.text);
        break;
      case "assistant_message":
        say("agent", item.get("text").text);
        break;
      case "proposed_plan":
        say("agent", item.get("markdown").text);
        break;
      case "subagent":
        if (item.get("childThreadId").text !== "") break;
        say("agent", item.get("prompt").text);
        say("agent", item.get("result").text);
        break;
      case "user_input_request":
        for (const q of isAsked(id) ? [] : item.get("questions").list)
          say(
            "agent",
            joined("\n- ", [
              q.get("question").text,
              ...q
                .get("options")
                .list.map((o) =>
                  joined(": ", [
                    o.get("label").text,
                    o.get("description").text,
                  ]),
                ),
            ]),
          );
        for (const [, words] of answersOf(item)) {
          const text =
            words.text ||
            joined(
              "\n",
              words.list.map((w) => w.text),
            );
          const isYou = item.get("answeredBy").value === undefined;
          if (text.trim() !== "")
            messages.push({
              line,
              // The entry begins with the question and ends with the answer.
              time: item.get("completedAt").text || time,
              role: isYou ? "you" : "lead agent",
              text,
            });
        }
        break;
      case "command_execution": {
        const command = scriptIn(item.get("input").text);
        if (command === "" || command === "Preparing workspace") break;
        const exit = item.get("exitCode").number;
        const isRefused =
          status === "failed" &&
          item.get("toolNonExecutionKind").value !== undefined;
        const result =
          { cancelled: "ended", interrupted: "ended" }[status] ??
          (status === "failed"
            ? isRefused
              ? "refused"
              : "failed"
            : status !== "completed"
              ? "unknown"
              : (exit ?? 0) !== 0 ||
                  (exit === undefined &&
                    item.get("outputIndicatesFailure").value === true)
                ? "failed"
                : "ok");
        const isKnown =
          (status === "completed" && exit !== undefined) ||
          (result === "failed" && exit !== undefined && exit !== 0);
        commands.push({
          line,
          time,
          command,
          result,
          ...(isKnown ? { exit } : {}),
          output: item.get("output").text,
        });
        break;
      }
      case "file_change": {
        const changes = item.get("changes").list;
        for (const c of changes.length > 0 ? changes : [item]) {
          const what = c.get("operation").text;
          const file = c.get(changes.length > 0 ? "path" : "fileName").text;
          const old = changes.length > 0 ? c.get("oldPath").text : "";
          if (old !== file) touch(old, what === "copy" ? "read" : "changed");
          const isNew =
            /^(create|add|added)$/.test(what) || (old !== "" && old !== file);
          touch(
            file,
            /^deleted?$/.test(what) ? "deleted" : isNew ? "created" : "changed",
          );
        }
        break;
      }
      case "dynamic_tool": {
        const isReader = /^(read|read_file|view|view_image)$/i.test(
          item.get("toolName").text,
        );
        const input = item.get("input");
        const [file = item.get("viewedImagePath").text] = isReader
          ? ["file_path", "filePath", "path", "Path", "target_file"]
              .map((key) => input.get(key).text)
              .filter((name) => name !== "")
          : [];
        touch(file, "read");
        break;
      }
    }
  }
  return {
    app,
    thread: thread.id,
    id: thread.id,
    folder: thread.folder,
    messages,
    commands,
    touches,
  };
}

/** The command that a shell was started for, as in `/bin/bash -lc 'bun test'`, or all of the line. */
function scriptIn(line: string): string {
  const rest = /^(?:[^ ]*\/)?(?:bash|zsh|sh) -l?c ([^]*)$/.exec(line)?.[1];
  if (rest === undefined) return line;
  const part =
    /'([^']*)'|"((?:[^"\\]|\\[^])*)"|\\([^])|([^'"\\ \t\n\v\f\r;|&<>()$`]+)/gy;
  let out = "";
  while (part.lastIndex < rest.length) {
    const found = part.exec(rest);
    if (found === null) return line;
    const [, single, double, escaped, bare] = found;
    out +=
      single ??
      double?.replaceAll(/\\(["\\$`])/g, "$1") ??
      escaped ??
      bare ??
      "";
  }
  return out;
}

/** What T3 Code has of a message that the log of a session in this thread points to. The log can be a copy. */
type EntryOf = (
  pointer: Pointer,
  thread: string | undefined,
  copy?: Copy,
) => ReturnType<typeof writtenIn>;

/** The threads of a database, kept for the next time, because a real one takes long to list. The copies take long, too. */
export interface Listed {
  threads?: Map<string, Thread>;
  copies?: ReadonlyArray<Copy>;
}

/** What a log has from a session whose own log is gone. */
interface Copy {
  readonly id: string;
  /** The session that its first line comes from. */
  readonly source: string;
  /** A session of T3 Code, and its folder. */
  readonly isInT3: boolean;
  readonly folder: string;
  /** The app's IDs in these lines, and those that the lines themselves had before. */
  readonly ids: ReadonlySet<string>;
  readonly said: ReadonlyArray<{
    readonly time: string;
    readonly isAgent: boolean;
    readonly words: string;
  }>;
}

/** Whether what a copy has counts there, and not in T3 Code's database. */
type StandsIn = (copy: Copy) => boolean;

/** Only a copy that is in the answer can stand for anything. All of Claude Code's are, unless the question leaves them out. */
export const standsInFor =
  ({ app = "claude", project = "" }: Question): StandsIn =>
  ({ isInT3, folder }) =>
    (app === "claude" || (app === "t3" && isInT3)) &&
    hasFolder(folder, project);

/** The entries of T3 Code that count here, by their type. */
const COUNTED =
  /^(user_message|assistant_message|proposed_plan|user_input_request|subagent|command_execution|file_change|dynamic_tool)$/;
const isNear = (a: string, b: string, most: number) =>
  Math.abs(Date.parse(a) - Date.parse(b)) <= most;

/** The threads that can have what is in a copy. All that have one of its IDs, and all that lead to the copy. */
function threadsBehind(
  db: Database,
  threads: ReadonlyMap<string, Thread>,
  byId: ReadonlyMap<string, string>,
  { id, source, ids }: Copy,
): ReadonlyArray<string> {
  const find = db.query(
    `SELECT thread_id id FROM ${T3}turn_items WHERE turn_item_id = ?`,
  );
  const out = new Set<string>();
  const add = (thread: string | undefined) => {
    if (thread === undefined || !threads.has(thread) || out.has(thread)) return;
    out.add(thread);
    add(threads.get(thread)?.forked);
  };
  add(byId.get(source));
  add(byId.get(id));
  for (const one of ids)
    for (const end of one.endsWith(":thinking")
      ? [":1"]
      : one.startsWith("msg_")
        ? [0, 1, 2, 3].map((n) => `:text:${String(n)}`)
        : [""])
      for (const [thread] of find.values(
        `turn-item:provider:claudeAgent:native-item:${`${one}${end}`.replaceAll(":", "%3A")}`,
      ))
        add(String(thread));
  return [...out];
}

/** The threads whose first messages T3 Code took over from elsewhere. Any copy can have these, too. */
const takenOver = (threads: ReadonlyMap<string, Thread>) =>
  [...threads.values()].flatMap(({ id, source }) =>
    source === undefined ? [] : [id],
  );

/**
 * The entries of T3 Code that a copy has, too, so that they don't count. One with an ID of the app is in the copies with that
 * ID. A message has none, or one that no log has. It is in a copy when a message there has its words and belongs to it. Of
 * several entries with these words that is the last one before the message, or else the first one after it, and one entry has
 * one message. A copy ends at the end of a run, so an entry isn't in it when the app went on after that entry and the copy has
 * none of what it did. T3 Code takes a message over from a log with its time, so that has to be the same, and one of the agent
 * is at most a minute off. The answer has the copies for each entry, and for each thread those with something of it.
 */
function copiedIn(
  db: Database,
  copies: ReadonlyArray<Copy>,
  behind: (copy: Copy) => ReadonlyArray<string>,
  fromElsewhere: ReadonlyArray<string>,
): ReadonlyMap<string, ReadonlySet<Copy>> {
  const out = new Map<string, Set<Copy>>();
  const entries = new Map<string, ReturnType<typeof entriesOf>>();
  const all = (thread: string) => {
    const own = entries.get(thread) ?? entriesOf(db, thread);
    entries.set(thread, own);
    return own;
  };
  for (const copy of copies) {
    const add = (thread: string, entry: string) => {
      for (const key of [entry, `something of ${thread}`])
        out.set(key, (out.get(key) ?? new Set()).add(copy));
    };
    const its = behind(copy);
    const pool = [
      ...its.flatMap(all),
      ...fromElsewhere
        .filter((thread) => !its.includes(thread))
        .flatMap(all)
        .filter((entry) => entry.isTakenOver),
    ];
    for (const { id, thread, native, isAnswered } of pool) {
      if (native === "" || !copy.ids.has(native)) continue;
      // A copy can end between a question and its answer.
      if (!isAnswered || copy.ids.has(`answer to ${native}`)) add(thread, id);
      else add(thread, `question in ${id}`);
    }
    const free = new Set(
      pool.filter(({ after, words }) => {
        const known = after.filter((one) => /^(toolu|msg)_/.test(one));
        return (
          words !== undefined &&
          (known.length === 0 || known.some((one) => copy.ids.has(one)))
        );
      }),
    );
    for (const m of copy.said.toSorted((a, b) =>
      a.time < b.time ? 1 : a.time > b.time ? -1 : 0,
    )) {
      const fits = [...free]
        .filter(
          (e) =>
            e.words === m.words &&
            e.isAgent === m.isAgent &&
            (e.isTakenOver
              ? isNear(e.time, m.time, 1000)
              : !e.isAgent || isNear(e.time, m.time, 60_000)),
        )
        .toSorted((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
      const one =
        fits.findLast((e) => e.time <= m.time) ??
        fits.find((e) => isNear(e.time, m.time, 60_000));
      if (one === undefined) continue;
      for (const same of fits)
        if (
          same === one ||
          (same.time === one.time && same.thread !== one.thread)
        ) {
          free.delete(same);
          add(same.thread, same.id);
        }
    }
  }
  return out;
}

/** Whether an entry of Claude Code has an ID that isn't of the kind that its logs have. */
function isStrange(item: Any): boolean {
  const from = item.get("nativeItemRef");
  return (
    from.get("driver").text === "claudeAgent" &&
    !/^(toolu|msg)_/.test(from.get("nativeId").text)
  );
}

/** The entries of a thread that count, with what the app did after each in the same run. */
function entriesOf(db: Database, thread: string) {
  const all = select(
    db,
    `SELECT turn_item_id, run_id, provider_thread_id, type, payload_json FROM ${T3}turn_items WHERE thread_id = ? ORDER BY ordinal`,
    thread,
  )
    .filter((row) => COUNTED.test(row.get("type").text))
    .map((row) => {
      const item = parsed(row.get("payload_json").text);
      const run = row.get("run_id").text;
      const type = row.get("type").text;
      const native = item.get("nativeItemRef").get("nativeId").text;
      const text = item.get("text").text;
      // One that was taken over from a log has the form that it has there.
      const [first] =
        run === "" && type === "user_message" ? heard(text, "you") : [];
      const plain =
        first !== undefined && "text" in first
          ? first.text
          : quotesInThread(text.replace(DEEPEST, ""));
      return {
        id: row.get("turn_item_id").text,
        thread,
        run,
        of: `${run}\n${row.get("provider_thread_id").text}`,
        native: native.replace(/^([^:]*)(:thinking)?:.*$/, "$1$2"),
        time: timeOf(item),
        isTakenOver: run === "",
        isAgent: type === "assistant_message",
        isAnswered: answersOf(item).length > 0,
        words:
          type.endsWith("_message") && (native === "" || isStrange(item))
            ? core(plain)
            : undefined,
      };
    });
  return all.map((one, i) => ({
    ...one,
    after:
      one.run === ""
        ? []
        : all
            .slice(i + 1)
            .filter((other) => other.of === one.of && other.native !== "")
            .map((other) => other.native),
  }));
}

/**
 * The database of T3 Code, and which threads of it no log has. The test homes have a small one, which is copied like the
 * others. A real one can have many gigabytes and is never copied: `isThere` lets SQLite read it where it is, as one more
 * reader beside T3 Code, and `wanted` says which threads to read.
 */
function threadsOf(
  home: string,
  isThere: boolean,
  read: (
    thread: (id: string, above: ReadonlyArray<string>) => string | undefined,
    entry: EntryOf,
  ) => ReadonlyArray<Copy>,
  f: (session: Session) => void,
  wanted: (thread: Thread) => boolean = () => true,
  listed: Listed = {},
  standsIn: StandsIn = () => true,
): void {
  const file = path.join(home, ".t3/userdata/statev2.sqlite");
  if (!fs.existsSync(file)) {
    read(
      () => undefined,
      ({ text, isT3s }) =>
        text === undefined || isT3s === true
          ? undefined
          : { role: "you", text },
    );
    return;
  }
  const work = (db: Database) => {
    const threads = (listed.threads ??= threadsIn(db));
    const byId = new Map<string, string>();
    for (const { id, agent, sessions } of threads.values()) {
      for (const s of sessions)
        if (s.id !== "" && !byId.has(s.id)) byId.set(s.id, id);
      if (agent?.app === "claudeAgent" && sessions.length === 0)
        byId.set(`agent-${agent.id}`, id);
    }
    // The app can have gone on under another ID, and only the runs have the old one, or the ID of the thread.
    for (const { id, runs, source = "" } of threads.values())
      for (const session of [
        ...[...runs.values()].flat().map((one) => one.id),
        source,
      ])
        if (session !== "" && !byId.has(session)) byId.set(session, id);
    const known = new Set<string>();
    const found = new Map<Copy, ReadonlyArray<string>>();
    const behind = (copy: Copy) => {
      const its = found.get(copy) ?? threadsBehind(db, threads, byId, copy);
      found.set(copy, its);
      return its;
    };
    const copies = read(
      (id, above) => {
        known.add(id);
        return [id, ...above]
          .map((one) => byId.get(one))
          .find((t) => t !== undefined);
      },
      (pointer, thread, copy) => {
        const { origin = "" } = pointer;
        const none: Copy = {
          id: "",
          source: origin,
          isInT3: false,
          folder: "",
          ids: new Set(),
          said: [],
        };
        const its = origin === "" ? [] : behind(copy ?? none);
        const own = thread === undefined ? [] : [thread];
        return entryIn(
          db,
          pointer,
          origin === "" ? own : [...new Set([...its, ...ups(own)])],
        );
      },
    );
    /** These threads and those that they were forked from. */
    function ups(all: ReadonlyArray<string>): ReadonlyArray<string> {
      return all.flatMap((id) => {
        const from = threads.get(id)?.forked;
        const isThere = from !== undefined && threads.has(from);
        return [id, ...(isThere ? ups([from]) : [])];
      });
    }
    type Run = ReadonlyArray<{ readonly part: string; readonly id: string }>;
    const own: Array<{
      readonly thread: Thread;
      readonly app: string;
      readonly isLogged: boolean;
      readonly isFromLog: (item: string) => boolean;
      readonly hasLog: (run: Run, part?: string) => boolean;
    }> = [];
    for (const thread of threads.values()) {
      let top = thread;
      for (let i = 0; i < 16; i++) {
        const above = threads.get(top.above ?? "");
        if (above === undefined || top.sessions.length > 0) break;
        top = above;
      }
      const missing = top.sessions.filter((s) => !known.has(s.id));
      const isInner = thread.sessions.length === 0;
      const app =
        (isInner ? thread.agent?.app : undefined) ??
        missing.at(-1)?.app ??
        top.sessions.at(-1)?.app ??
        "";
      // Messages from elsewhere are in no log, unless they come from one.
      const isFromLog = (item: string) =>
        item.startsWith(OF_SESSION) && known.has(thread.source ?? "");
      const [first] =
        thread.source === undefined
          ? []
          : select(
              db,
              `SELECT turn_item_id id, run_id run FROM ${T3}turn_items WHERE thread_id = ? ORDER BY ordinal LIMIT 1`,
              thread.id,
            );
      const isAlone =
        first?.get("run").text === "" && !isFromLog(first.get("id").text);
      // Only Claude Code tells which log a subagent has.
      const isLogged =
        isInner && thread.above !== undefined && app === "claudeAgent"
          ? known.has(`agent-${thread.agent?.id ?? ""}`)
          : top.sessions.length > 0 && missing.length === 0 && !isAlone;
      // An entry of a run is in the session that it names, when the run was there. Another app can go on with a run.
      const hasLog = (run: Run, part = "") => {
        const ownPart = run.filter(
          (one) =>
            one.part === part && thread.sessions.some((s) => s.part === part),
        );
        return (ownPart.length === 0 ? run : ownPart).some(({ id }) =>
          known.has(id),
        );
      };
      const all = [...thread.runs.values()];
      const isInLogs =
        thread.sessions.some((s) => known.has(s.id)) ||
        all.some((run) => hasLog(run));
      // In a thread that has logs, some runs can still be in none, or a part of one.
      const isOpen =
        isInLogs &&
        all.some(
          (run) => !hasLog(run) || run.some(({ part }) => !hasLog(run, part)),
        );
      if (isLogged && !isOpen) continue;
      own.push({ thread, app, isLogged, isFromLog, hasLog });
    }
    const ownIds = new Set(own.map(({ thread }) => thread.id));
    const copied = copiedIn(
      db,
      copies,
      (copy) => behind(copy).filter((id) => ownIds.has(id)),
      takenOver(threads).filter((id) => ownIds.has(id)),
    );
    const isCopied = (entry: string) =>
      [...(copied.get(entry) ?? [])].some(standsIn);
    for (const { thread, app, isLogged, isFromLog, hasLog } of own) {
      if (!wanted(thread)) continue;
      f({
        copies: [...(copied.get(`something of ${thread.id}`) ?? [])].map(
          (copy) => copy.id,
        ),
        ...threadIn(
          db,
          thread,
          app === "" ? "t3" : appOf(app),
          (part, id, item) => {
            const run = thread.runs.get(id);
            if (isCopied(item)) return true;
            if (thread.source !== undefined && part === "" && id === "")
              return isFromLog(item);
            return run === undefined
              ? isLogged ||
                  thread.sessions.some(
                    (s) => s.part === part && known.has(s.id),
                  )
              : hasLog(run, part);
          },
          (item) => isCopied(`question in ${item}`),
        ),
      });
    }
  };
  if (!isThere) {
    copied(file, work);
    return;
  }
  const db = new Database(file, { readonly: true });
  try {
    db.run("PRAGMA query_only = 1");
    work(db);
  } finally {
    db.close();
  }
}

/** Calls `f` with each session in the logs of `home`, one at a time. `standsIn` says which copies count for the question. */
export function readEach(
  home: string,
  f: (session: Session) => void,
  standsIn?: StandsIn,
): void {
  threadsOf(
    home,
    false,
    (threadOf, entryOf) => {
      const { copies, countsIn } = copiesIn(home, threadOf);
      readLogs(home, countsIn, (session, above) => {
        const thread = threadOf(ownId(session.id), above);
        const copy = copies.find(({ id }) => id === session.id);
        const messages = [
          ...session.messages,
          ...textsOf(session, thread, entryOf, copy),
        ];
        f({ ...session, messages, thread });
      });
      return copies;
    },
    f,
    undefined,
    undefined,
    standsIn,
  );
}

/**
 * Calls `f` with what T3 Code alone has of the `wanted` threads in a real home folder, and answers with the thread of each
 * log. It knows the logs by their names, and reads only the copies of sessions without a log.
 */
export function readThreads(
  home: string,
  wanted: (thread: Thread) => boolean,
  f: (session: Session) => void,
  listed: Listed = {},
): Map<string, string> {
  const out = new Map<string, string>();
  const read = (
    threadOf: (id: string, above: ReadonlyArray<string>) => string | undefined,
  ) => {
    const add = (id: string, above: ReadonlyArray<string>) => {
      const thread = threadOf(ownId(id), above);
      if (thread !== undefined) out.set(id, thread);
    };
    for (const file of logsIn(home, ".claude/projects"))
      if (file.endsWith(".jsonl"))
        add(path.basename(file, ".jsonl"), aboveIn(file));
    for (const file of [
      ...logsIn(home, ".codex/sessions"),
      ...logsIn(home, ".codex/archived_sessions"),
    ]) {
      const id = /rollout-.{19}-(.+?)\.jsonl(\.zst)?$/.exec(file)?.[1];
      if (id !== undefined) add(id, []);
    }
    for (const folder of antigravityFolders(home)) {
      const brain = path.join(folder, "brain");
      const parents = subagentsIn(brain);
      // The folder of a session can have hundreds of other files.
      for (const id of fs.existsSync(brain) ? fs.readdirSync(brain) : [])
        if (
          logsIn(brain, path.join(id, ".system_generated/logs")).some((file) =>
            path.basename(file).startsWith("transcript_full"),
          )
        )
          add(id, linesOf(id, parents));
    }
    for (const file of filesIn(home, OPENCODE))
      if (/\/opencode(-[^/]*)?\.db$/.test(file))
        copied(file, (db) => {
          for (const { id, above } of opencodeIn(db)) add(id, above);
        });
    return (listed.copies ??= copiesIn(home, threadOf).copies);
  };
  threadsOf(home, true, read, f, wanted, listed);
  return out;
}

/** Every file below a folder. */
function filesIn(home: string, folder: string): Array<string> {
  const root = path.join(home, folder);
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root, { recursive: true, encoding: "utf8" })
    .map((name) => path.join(root, name));
}

/** The logs there. An empty one is none. */
const logsIn = (home: string, folder: string) =>
  filesIn(home, folder).filter(
    (file) =>
      file.endsWith(".jsonl.zst") ||
      (file.endsWith(".jsonl") && fs.statSync(file).size > 0),
  );

/** The log of a continued session of Codex has both IDs in its name. */
const ownId = (id: string) =>
  id.startsWith("ses_") ? id : id.replace(/_.*/, "");

/** The session that started each subagent of Antigravity. */
function subagentsIn(brain: string): Map<string, string> {
  const ids = fs.existsSync(brain) ? fs.readdirSync(brain) : [];
  return new Map(
    ids.flatMap((id) => {
      const folder = path.join(brain, id, ".system_generated/subagents");
      return fs.existsSync(folder)
        ? fs
            .readdirSync(folder)
            .map((name) => [path.basename(name, ".json"), id] as const)
        : [];
    }),
  );
}

/** The session whose subagent wrote this log of Claude Code. */
const aboveIn = (file: string) =>
  /([^/]+)\/subagents\//.exec(file)?.slice(1) ?? [];

/** Calls `f` with the ID and the text of each log of Codex. */
function readCodex(home: string, f: (id: string, bytes: Buffer) => void): void {
  const all = [
    ...logsIn(home, ".codex/sessions"),
    ...logsIn(home, ".codex/archived_sessions"),
  ];
  for (const file of all) {
    const name = /rollout-.{19}-(.+?)\.jsonl(\.zst)?$/.exec(file);
    if (
      name === null ||
      (name[2] !== undefined && all.includes(file.slice(0, -4)))
    )
      continue;
    const bytes = fs.readFileSync(file);
    f(name[1] ?? "", name[2] === undefined ? bytes : zstdDecompressSync(bytes));
  }
}

/** The messages that a session only points to, with the texts that T3 Code has. */
const textsOf = (
  { pointers = [] }: Session,
  thread: string | undefined,
  entryOf: EntryOf,
  copy?: Copy,
): Array<Message> =>
  pointers.flatMap((pointer) => {
    const said = entryOf(pointer, thread, copy);
    const { line, time } = pointer;
    return said === undefined || said.text.trim() === ""
      ? []
      : [{ line, time, ...said }];
  });

/**
 * The sessions in a real home folder whose log only points to some of the messages, with those messages and nothing else.
 * They are in the answer only when the database of T3 Code is there, but the program shows them from the log.
 */
export function pointedTo(home: string): Array<Session> {
  const file = path.join(home, ".t3/userdata/statev2.sqlite");
  const out: Array<Session> = [];
  const db = new Database(file, { readonly: true });
  try {
    db.run("PRAGMA query_only = 1");
    readCodex(home, (id, bytes) => {
      if (!bytes.includes("Read the message with t3_thread_read ")) return;
      const session = codex(id, rows(bytes));
      const messages = textsOf(session, undefined, (one) =>
        one.item === undefined ? undefined : entryIn(db, one, []),
      );
      if (messages.length > 0)
        out.push({ ...session, messages, commands: [], touches: [] });
    });
  } finally {
    db.close();
  }
  return out;
}

const claudesIn = (home: string) =>
  logsIn(home, ".claude/projects").filter((f) => f.endsWith(".jsonl"));

/** The app's IDs of the tools and the answer in a line, and the time and content of a line with words that have none. */
function namesOf({ json }: Row): {
  readonly ids: ReadonlyArray<string>;
  readonly line?: string;
} {
  const ids = json
    .get("message")
    .get("content")
    .list.map((block) => {
      const type = block.get("type").text;
      if (type === "tool_use") return block.get("id").text;
      if (type === "tool_result") return block.get("tool_use_id").text;
      return type === "text" ? json.get("message").get("id").text : "";
    })
    .filter((id) => id !== "");
  // A copy can end between a question and its answer.
  if (json.get("toolUseResult").get("answers").fields.length > 0)
    ids.push(...ids.map((id) => `answer to ${id}`));
  const content = json.get("message").value ?? json.get("attachment").value;
  // The person can type something while a tool is at work, and then it is beside the result.
  const isBeside =
    json.get("type").text === "user" &&
    json
      .get("message")
      .get("content")
      .list.some((block) => block.get("type").text === "text");
  return content === undefined || (ids.length > 0 && !isBeside)
    ? { ids }
    : { ids, line: `${json.get("timestamp").text} ${JSON.stringify(content)}` };
}

/** Where each line counts that was copied into a log of Claude Code, and what the copies have from sessions without a log. */
function copiesIn(
  home: string,
  threadOf: (id: string, above: ReadonlyArray<string>) => string | undefined,
): {
  readonly copies: ReadonlyArray<Copy>;
  readonly countsIn: (file: string) => (row: Row) => boolean;
} {
  const claudes = claudesIn(home);
  const known = new Set(claudes.map((file) => path.basename(file, ".jsonl")));
  const originOf = ({ json }: Row) =>
    json.get("forkedFrom").get("sessionId").text;
  /** A line that was copied from a session whose log is gone. */
  const isLast = (row: Row) =>
    originOf(row) !== "" && !known.has(originOf(row));
  const copies = claudes.flatMap((file) => {
    const bytes = fs.readFileSync(file);
    if (!bytes.includes('"forkedFrom"')) return [];
    const all = rows(bytes);
    const lines = all.filter(isLast);
    const [first] = lines;
    if (first === undefined) return [];
    const id = path.basename(file, ".jsonl");
    const { messages, pointers = [] } = claude(id, false, lines);
    const said = new Set(messages.map(({ line }) => line));
    const copy: Copy = {
      id,
      source: originOf(first),
      isInT3: threadOf(id, []) !== undefined,
      folder:
        all.map(({ json }) => json.get("cwd").text).find((one) => one !== "") ??
        "",
      ids: new Set(
        lines.flatMap(({ line, json }) => [
          ...namesOf({ line, json }).ids,
          // Thinking that the person sees.
          ...(said.has(line) &&
          json.get("message").get("content").list.at(-1)?.get("type").text ===
            "thinking"
            ? [`${json.get("message").get("id").text}:thinking`]
            : []),
          json.get("forkedFrom").get("messageUuid").text,
        ]),
      ),
      said: [...messages, ...pointers].map(({ time, text = "", ...one }) => ({
        time,
        isAgent: "role" in one && one.role === "agent",
        words: core(text),
      })),
    };
    const start = first.json.get("timestamp").text;
    return [{ file, copy, start }];
  });
  // Those of a thread come first, then in the order of the folders and of the names in each.
  const place = (file: string) => `${path.dirname(file)}\0${file}`;
  copies.sort((a, b) =>
    a.copy.isInT3 === b.copy.isInT3
      ? Buffer.compare(Buffer.from(place(a.file)), Buffer.from(place(b.file)))
      : a.copy.isInT3
        ? -1
        : 1,
  );
  /** The lines of each log that has the start of one of these copies, too. */
  const others = new Map<
    string,
    { readonly own: ReadonlySet<string>; readonly copied: ReadonlySet<string> }
  >();
  for (const file of claudes) {
    const bytes = fs.readFileSync(file);
    if (!copies.some((c) => c.file !== file && bytes.includes(c.start)))
      continue;
    const all = rows(bytes);
    const names = (lines: ReadonlyArray<Row>) =>
      new Set(
        lines.flatMap((row) => {
          const { ids, line } = namesOf(row);
          return line === undefined ? ids : [...ids, line];
        }),
      );
    others.set(file, {
      own: names(all.filter((row) => originOf(row) === "")),
      copied: names(all.filter(isLast)),
    });
  }
  return {
    copies: copies.map(({ copy }) => copy),
    countsIn: (file) => {
      const at = copies.findIndex((c) => c.file === file);
      const before = new Set(
        copies.slice(0, Math.max(at, 0)).map((c) => c.file),
      );
      return (row) => {
        if (originOf(row) === "") return true;
        if (!isLast(row)) return false;
        const { ids, line } = namesOf(row);
        const all = line === undefined ? ids : [...ids, line];
        const isIn = (names: ReadonlySet<string> | undefined) =>
          all.length > 0 && all.every((name) => names?.has(name) === true);
        return ![...others].some(
          ([other, { own, copied }]) =>
            other !== file &&
            (isIn(own) || (before.has(other) && isIn(copied))),
        );
      };
    },
  };
}

function readLogs(
  home: string,
  countsIn: (file: string) => (row: Row) => boolean,
  f: Each,
): void {
  for (const file of claudesIn(home)) {
    const isSubagent = file.includes("/subagents/");
    f(
      claude(
        path.basename(file, ".jsonl"),
        isSubagent,
        rows(fs.readFileSync(file)),
        countsIn(file),
      ),
      aboveIn(file),
    );
  }
  readCodex(home, (id, bytes) => {
    f(codex(id, rows(bytes)), []);
  });
  for (const folder of antigravityFolders(home)) {
    const brain = path.join(folder, "brain");
    if (!fs.existsSync(brain)) continue;
    const ids = fs.readdirSync(brain);
    const places = foldersOf(path.join(folder, "conversation_summaries.db"));
    const inside = (id: string, name: string) =>
      path.join(brain, id, ".system_generated", name);
    const parents = subagentsIn(brain);
    for (const id of ids) {
      const file = inside(id, "logs/transcript_full.jsonl");
      if (fs.existsSync(file) && fs.statSync(file).size > 0)
        f(
          {
            ...antigravity(
              id,
              parents.get(id),
              places.get(id) ?? "",
              rows(fs.readFileSync(file)),
            ),
            inT3: file.startsWith(path.join(home, ".t3/")),
          },
          linesOf(id, parents),
        );
    }
  }
  for (const session of opencodes(path.join(home, OPENCODE)))
    f(session, session.above);
}

/** Where OpenCode keeps its databases. */
export const OPENCODE = ".local/share/opencode";

/** Where Antigravity keeps its sessions: its own folders, and one for each account in T3 Code. */
export function antigravityFolders(home: string): Array<string> {
  const below = (folder: string) =>
    fs.existsSync(folder)
      ? fs.readdirSync(folder).map((name) => path.join(folder, name))
      : [];
  return [
    path.join(home, ".gemini"),
    ...below(path.join(home, ".t3/userdata/providers/antigravity")),
  ]
    .flatMap(below)
    .filter((folder) => path.basename(folder).startsWith("antigravity"));
}

export function readAll(home: string, standsIn?: StandsIn): Array<Session> {
  const out: Array<Session> = [];
  readEach(home, (session) => out.push(session), standsIn);
  return out;
}

/**
 * Each letter in its small form. A letter from outside ASCII whose small form is in ASCII, such as the Kelvin sign, is a
 * letter of its own. The small sigma has two forms, which count as one.
 */
const lower = (text: string) =>
  text
    .replaceAll(/[A-Z]+/g, (letters) => letters.toLowerCase())
    .replaceAll(/[^\0-\x7f]/gu, (c) => {
      const small = c.toLowerCase();
      return /^[^\0-\x7f]$/u.test(small) ? small : c;
    })
    .replaceAll("ς", "σ");

/** Without regard to case. */
const has = (text: string, word: string) => lower(text).includes(lower(word));

/** Whether `--project word` keeps what is in `folder`. There `İ` and the Kelvin sign count as `i` and `k`, too. */
export function hasFolder(folder: string, word: string): boolean {
  const plain = (s: string) =>
    lower(s.replaceAll("İ", "i").replaceAll("\u212a", "k"));
  return plain(folder).includes(plain(word));
}

const NAME = String.raw`A-Za-z0-9_\-\u0080-\u{10ffff}`;
const quoted = (text: string) =>
  text.replaceAll(/[$()*+./?[\\\]^{|}]/g, String.raw`\$&`);

/** What the person asked for. A path that starts with `./` alone or `../` counts from the folder that they are in. */
function placeOf(typed: string, here: string): string {
  const isFolder = /(^|\/)\.{0,2}$/.test(typed);
  const plain = path.posix.normalize(typed).replace(/(?<=.)\/$/, "");
  const place = /^\.\.?(\/|$)/.test(plain)
    ? path.posix.resolve(here, plain)
    : plain;
  return lower(isFolder && place !== "/" ? `${place}/` : place);
}

function namedIn(command: string, file: string, folder: string): boolean {
  const end = file.endsWith("/") ? "" : `(?![${NAME}]|\\.[${NAME}])`;
  const text = lower(command);
  const match = (before: string, name: string) =>
    new RegExp(`${before}${quoted(name)}${end}`, "u").test(text);
  if (!file.startsWith("/")) return match(`(?<![${NAME}.])`, file);
  if (match(`(?<![${NAME}./])`, file)) return true;
  const root = lower(folder);
  if (root === "" || !file.startsWith(`${root}/`)) return false;
  const rest = file.slice(root.length + 1);
  return (
    rest !== "" &&
    (match(`(?<![${NAME}./])`, rest) || match(`(?<![${NAME}./])\\./`, rest))
  );
}

function isFile(logged: string, asked: string, folder: string): boolean {
  if (logged === "") return false;
  const full = lower(path.resolve(folder, logged));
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
    const from = { app: s.app, thread: s.thread, session: s.id };
    if (
      q.app === "t3"
        ? s.thread === undefined && s.inT3 !== true
        : (q.app ?? s.app).toLowerCase() !== s.app.toLowerCase()
    )
      continue;
    if (q.project !== undefined && !hasFolder(s.folder, q.project)) continue;
    if (q.said !== undefined)
      for (const m of s.messages)
        if (m.time >= since && q.said.every((word) => has(m.text, word)))
          out.push({
            ...from,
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
          out.push({ ...from, ...c });
      }
    if (q.touched === undefined) continue;
    const file = placeOf(q.touched, q.here ?? "/");
    const groups = new Map<string, Array<Found>>();
    const add = (key: string, found: Found) => {
      groups.set(key, [...(groups.get(key) ?? []), found]);
    };
    for (const t of s.touches)
      if (t.time >= since && isFile(t.file, file, s.folder))
        add(`${t.how} ${t.file}`, { ...from, ...t });
    for (const c of s.commands)
      if (c.time >= since && namedIn(c.command, file, s.folder))
        add("", {
          ...from,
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
    f.app ?? "",
    f.thread ?? "",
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
