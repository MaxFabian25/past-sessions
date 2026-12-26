/**
 * Lets OpenCode itself write a database, and saves its rows for the tests:
 * `bun scripts/record-opencode.ts VERSION-1 VERSION-2 > tests/opencode-rows.json`, with the paths of two programs of
 * OpenCode. Both run in an empty home folder, and a stand-in for the model answers from the script below, so that
 * everything in the rows is made up. The tests say what has to be found in them, so they can't share a mistake with
 * `tests/made-up-databases.ts`, which was written from a description.
 */
import { constants, Database } from "bun:sqlite";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { Console, Effect, Schedule, Schema, Stream } from "effect";
import type { Scope } from "effect";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
  HttpEffect,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import { Any } from "../tests/oracle.ts";

/** What a program of the agent does to files with the tools of OpenCode. */
const TOOLS = `await tools.write({ path: "inner.ts", content: "one\\n" });
await tools.write({ path: "made.ts", content: "four\\n" });
await tools.edit({ path: "inner.ts", oldString: "one", newString: "two" });`;
/** The same with Bun's own functions. */
const BUN = `await Bun.write("bun.ts", "one\\n");
await Bun.write("made.ts", "five\\n");
await Bun.write("copy.ts", Bun.file("bun.ts"));
await Bun.file("bun.ts").text();
await Bun.file("bun.ts").unlink();`;

/** What the stand-in says next: a text, or calls of tools. */
export type Turn =
  string | ReadonlyArray<readonly [name: string, input: object]>;
type Json = Readonly<Record<string, unknown>>;
export type Call = (
  method: "GET" | "POST" | "DELETE" | "PATCH",
  where: string,
  body?: Json,
) => Effect.Effect<Any, RecordError>;

export class RecordError extends Schema.TaggedError<
  RecordError,
  { readonly brand: unique symbol }
>()("RecordError", {
  message: Schema.String,
}) {}

export const problem = (cause: unknown) =>
  new RecordError({ message: String(cause) });
const Json = Schema.fromJsonString(Schema.Unknown);
const jsonOf = Schema.decodeEffect(Json, { onExcessProperty: "error" });
const textOf = Schema.encodeEffect(Json);

export const MODEL = "m";
/** Models with such a name change files with patches. */
export const PATCHES = "gpt-5.2";

export const turns: Array<Turn> = [];

const chunk = (delta: object, finish: string | null = null) =>
  Effect.map(
    textOf({
      id: "c",
      object: "chat.completion.chunk",
      created: 1,
      model: MODEL,
      choices: [{ index: 0, delta, finish_reason: finish }],
    }),
    (text) => `data: ${text}\n\n`,
  );

let calls = 0;
const answer = (turn: Turn) =>
  Effect.gen(function* () {
    const chunks =
      typeof turn === "string"
        ? [yield* chunk({ role: "assistant", content: turn })]
        : [
            yield* chunk({ role: "assistant", content: "" }),
            ...(yield* Effect.forEach(
              turn,
              ([name, input], index) =>
                Effect.flatMap(textOf(input), (text) =>
                  chunk({
                    tool_calls: [
                      {
                        index,
                        id: `call_${String((calls += 1))}`,
                        type: "function",
                        function: { name, arguments: text },
                      },
                    ],
                  }),
                ),
              { concurrency: 1 },
            )),
          ];
    const end = yield* chunk(
      {},
      typeof turn === "string" ? "stop" : "tool_calls",
    );
    return [...chunks, end, "data: [DONE]\n\n"].join("");
  });

const reply = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const body = new Any(
    yield* Effect.orElseSucceed(request.json, () => undefined),
  );
  // A request without tools is for a title or a summary.
  const turn =
    body.get("tools").list.length > 0
      ? (turns.shift() ?? "Done")
      : "What came before";
  return HttpServerResponse.text(yield* answer(turn), {
    contentType: "text/event-stream",
  });
});

const handler = HttpEffect.toWebHandler(reply);
const model = Effect.acquireRelease(
  Effect.sync(() =>
    Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      idleTimeout: 60,
      fetch: (request) => handler(request),
    }),
  ),
  (server) => Effect.promise(() => server.stop(true)),
);

const configOf = (port: number, isFirst: boolean, more: Json) => {
  const baseURL = `http://127.0.0.1:${String(port)}/v1`;
  const names = { [MODEL]: { name: "M" }, [PATCHES]: { name: "P" } };
  return isFirst
    ? {
        model: `acme/${MODEL}`,
        // Without these, 1.0.150 asks a public server of OpenCode for the title of a session.
        small_model: `acme/${MODEL}`,
        disabled_providers: ["opencode"],
        autoupdate: false,
        share: "disabled",
        permission: { bash: { "*": "allow", "rm *": "ask", "dd *": "deny" } },
        provider: {
          acme: {
            npm: "@ai-sdk/openai-compatible",
            name: "Acme",
            options: { baseURL, apiKey: "x" },
            models: Object.fromEntries(
              Object.entries(names).map(([id, about]) => [
                id,
                {
                  ...about,
                  tool_call: true,
                  limit: { context: 1_000_000, output: 8000 },
                },
              ]),
            ),
          },
        },
        ...more,
      }
    : {
        model: `acme/${MODEL}`,
        autoupdate: false,
        providers: {
          acme: {
            name: "Acme",
            env: ["ACME_KEY"],
            package: "@opencode/ai/providers/openai-compatible",
            settings: { baseURL },
            models: names,
          },
        },
        permissions: [
          { action: "*", resource: "*", effect: "allow" },
          { action: "shell", resource: "rm *", effect: "ask" },
          { action: "shell", resource: "dd *", effect: "deny" },
        ],
      };
};

/** Asks the program, or ends it at once, as when a computer loses its power. */
export interface App {
  readonly call: Call;
  readonly kill: Effect.Effect<void>;
}

/** A program of OpenCode as a server, until the scope ends. */
export const app = (
  program: string,
  home: string,
  isFirst: boolean,
  { flags = "", config: more = {} }: { flags?: string; config?: Json } = {},
): Effect.Effect<App, RecordError, Scope.Scope | HttpClient.HttpClient> =>
  Effect.gen(function* () {
    const server = yield* model;
    const client = yield* HttpClient.HttpClient;
    const work = path.join(home, "web");
    const config = path.join(home, ".config/opencode/opencode.json");
    fs.mkdirSync(work, { recursive: true });
    fs.mkdirSync(path.dirname(config), { recursive: true });
    fs.writeFileSync(
      config,
      JSON.stringify(configOf(server.port ?? 0, isFirst, more)),
    );
    const child = yield* Effect.acquireRelease(
      Effect.sync(() =>
        Bun.spawn(
          [program, "serve", "--port", "0", "--hostname", "127.0.0.1"],
          {
            cwd: work,
            env: {
              HOME: home,
              PATH: "/usr/bin:/bin",
              SHELL: "/bin/bash",
              ACME_KEY: "x",
              ...(isFirst
                ? {
                    OPENCODE_DISABLE_DEFAULT_PLUGINS: "1",
                    OPENCODE_DISABLE_LSP_DOWNLOAD: "1",
                    // A server has this tool only when someone asks for it.
                    OPENCODE_ENABLE_QUESTION_TOOL: "1",
                  }
                : { OPENCODE_PASSWORD: "pw", OPENCODE_FLAGS: flags }),
            },
            stdout: "pipe",
            stderr: "ignore",
          },
        ),
      ),
      (running) =>
        Effect.gen(function* () {
          const ended = Effect.promise(() => running.exited);
          running.kill("SIGTERM");
          yield* Effect.race(ended, Effect.sleep("5 seconds"));
          running.kill("SIGKILL");
          yield* ended;
        }),
    );
    let said = "";
    const url = yield* Stream.fromReadableStream({
      evaluate: () => child.stdout,
      onError: problem,
    }).pipe(
      Stream.decodeText,
      Stream.map((more) => {
        said += more;
        return /listening on (http\S+?)\/?\s/.exec(said)?.[1] ?? "";
      }),
      Stream.filter((found) => found !== ""),
      Stream.runHead,
      Effect.flatMap(Effect.fromOption),
      Effect.timeout("90 seconds"),
      Effect.mapError(() => problem(`${program} didn't start: ${said}`)),
    );
    const call: Call = (method, where, body) =>
      Effect.gen(function* () {
        const request = HttpClientRequest.make(method)(url + where).pipe(
          HttpClientRequest.basicAuth("opencode", "pw"),
          // With a connection that was used before, version 1 left some requests without an answer.
          HttpClientRequest.setHeader("connection", "close"),
        );
        const response = yield* client.execute(
          body === undefined
            ? request
            : HttpClientRequest.bodyJsonUnsafe(request, body),
        );
        const text = yield* response.text;
        if (response.status >= 300)
          return yield* problem(`${String(response.status)} ${text}`);
        return new Any(text === "" ? undefined : yield* jsonOf(text));
      }).pipe(
        Effect.timeout("40 seconds"),
        Effect.mapError((cause) =>
          problem(`${method} ${where}: ${String(cause)}`),
        ),
      );
    const kill = Effect.promise(() => {
      child.kill("SIGKILL");
      return child.exited;
    });
    return { call, kill };
  });

/** Asks again and again until there is something. */
export const until = (ask: Effect.Effect<Any, RecordError>) =>
  ask.pipe(
    Effect.filterOrFail(
      (found) => found.value !== undefined,
      () => problem("nothing came"),
    ),
    Effect.retry({ schedule: Schedule.spaced("200 millis"), times: 100 }),
  );
export const firstOf = (all: Any) => all.list[0] ?? new Any(undefined);

/** A session of version 1 with everything that it can hold. Its ID is the answer. */
const old = (call: Call, web: string) =>
  Effect.gen(function* () {
    const say = (id: string, text: string, modelID = MODEL): Json => ({
      parts: [{ type: "text", text }],
      model: { providerID: "acme", modelID },
    });
    const made = yield* call("POST", "/session", { title: "From version 1" });
    const id = made.get("id").text;
    turns.push(
      [["bash", { command: "echo beta; exit 3", description: "x" }]],
      [["write", { filePath: `${web}/new.ts`, content: "one\n" }]],
      [["read", { filePath: `${web}/new.ts` }]],
      [
        [
          "edit",
          { filePath: `${web}/new.ts`, oldString: "one", newString: "two" },
        ],
      ],
      [
        [
          "edit",
          { filePath: `${web}/new.ts`, oldString: "none", newString: "two" },
        ],
      ],
      [["bash", { command: "sleep 5", timeout: 300, description: "x" }]],
      [["read", { filePath: `${web}/none.ts` }]],
      "I am done with beta",
    );
    yield* call("POST", `/session/${id}/message`, say(id, "Look at beta"));
    yield* call("POST", `/session/${id}/shell`, {
      agent: "build",
      command: "echo by hand",
      model: { providerID: "acme", modelID: MODEL },
    });
    const patchText = `*** Begin Patch\n*** Update File: new.ts\n*** Move to: beta/moved.ts\n@@\n-two\n+three\n*** End Patch`;
    turns.push([["apply_patch", { patchText }]], "Renamed it");
    yield* call(
      "POST",
      `/session/${id}/message`,
      say(id, "Rename it", PATCHES),
    );
    turns.push([["bash", { command: "rm beta.log", description: "x" }]]);
    yield* call("POST", `/session/${id}/prompt_async`, say(id, "Clean up"));
    const asked = yield* until(Effect.map(call("GET", "/permission"), firstOf));
    yield* call("POST", `/permission/${asked.get("id").text}/reply`, {
      reply: "reject",
      message: "beta-no: keep that log",
    });
    yield* Effect.sleep("2 seconds");
    yield* call("POST", `/session/${id}/summarize`, {
      providerID: "acme",
      modelID: MODEL,
    });
    turns.length = 0;
    const asks = yield* call("POST", "/session", { title: "Asked before" });
    const other = asks.get("id").text;
    const questions = [
      {
        question: "How big?",
        header: "Size",
        options: [
          { label: "Small", description: "one file" },
          { label: "Large", description: "all" },
        ],
      },
    ];
    turns.push([["question", { questions }]]);
    yield* call("POST", `/session/${other}/prompt_async`, say(other, "Ask me"));
    const open = yield* until(Effect.map(call("GET", "/question"), firstOf));
    yield* call("POST", `/question/${open.get("id").text}/reply`, {
      answers: [["Small", "or so"]],
    });
    yield* until(
      Effect.map(
        call("GET", `/session/${other}/message`),
        (all) =>
          all.list.find((message) =>
            message
              .get("parts")
              .list.some((part) => part.get("text").text === "Done"),
          ) ?? new Any(undefined),
      ),
    );
    yield* Effect.sleep("1 second");
    return id;
  });

/** What a person does in version 2. */
export const person = (call: Call, web: string) => {
  const made = (title: string, modelID = MODEL) =>
    Effect.map(
      call("POST", "/api/session", {
        title,
        location: { directory: web },
        model: { providerID: "acme", id: modelID },
      }),
      (session) => session.get("data").get("id").text,
    );
  const wait = (id: string) =>
    call("POST", `/api/experimental/session/${id}/wait`);
  const say = (id: string, text: string) =>
    call("POST", `/api/session/${id}/prompt`, { text });
  const done = (id: string, text: string) =>
    Effect.andThen(say(id, text), wait(id));
  return { made, wait, say, done };
};

/** Programs with all that they can do once someone turns `full_codemode` on. */
const programs = (call: Call, web: string) =>
  Effect.gen(function* () {
    const { made, wait, done } = person(call, web);
    const id = yield* made("Programs");
    turns.push(
      [["execute", { code: `${TOOLS}\n${BUN}` }]],
      [
        [
          "execute",
          {
            code: 'await tools.shell({ command: "echo behind; exit 3" }); await tools.write({ path: "behind.ts", content: "one" }); return "behind"',
            background: true,
          },
        ],
      ],
      "Started",
    );
    yield* done(id, "Run programs");
    yield* Effect.sleep("3 seconds");
    yield* wait(id);
    turns.length = 0;
  });

const second = (call: Call, web: string) =>
  Effect.gen(function* () {
    const { made, wait, say, done } = person(call, web);

    // Files, with a model that writes patches and with one that has a tool for each change.
    for (const name of ["old.ts", "same.ts", "gone.ts"])
      fs.writeFileSync(path.join(web, name), "one\ntwo\nthree\n");
    const patches = yield* made("Patches", PATCHES);
    turns.push(
      [
        [
          "patch",
          {
            patchText:
              "*** Begin Patch\n*** Update File: old.ts\n*** Move to: moved/new.ts\n@@\n one\n-two\n+2\n three\n*** Delete File: gone.ts\n*** Add File: fresh.ts\n+hello\n*** Update File: same.ts\n@@\n one\n-two\n+2\n three\n*** End Patch",
          },
        ],
      ],
      [
        [
          "execute",
          {
            code: `await tools.patch({ patchText: ${JSON.stringify("*** Begin Patch\n*** Update File: same.ts\n*** Move to: moved/same.ts\n@@\n one\n-2\n+two\n three\n*** Delete File: fresh.ts\n*** Add File: inside.ts\n+hello\n*** End Patch")} }); return "patched"`,
          },
        ],
      ],
      "Patched",
    );
    yield* done(patches, "Rename old.ts");
    const edits = yield* made("Edits");
    turns.push(
      [["write", { path: "made.ts", content: "one\n" }]],
      [["read", { path: "made.ts" }]],
      [["edit", { path: "made.ts", oldString: "one", newString: "two" }]],
      [["write", { path: "made.ts", content: "three\n" }]],
      [["edit", { path: "made.ts", oldString: "none", newString: "two" }]],
      [["read", { path: "none.ts" }]],
      [
        [
          "execute",
          {
            code: 'await tools.shell({ command: "echo inside; exit 2" }); await tools.read({ path: "made.ts" }); return "ran"',
          },
        ],
      ],
      [["execute", { code: TOOLS }]],
      "Edited",
    );
    yield* done(edits, "Make made.ts");

    // Commands: how they end, now and later, and what a person says to one.
    const runs = yield* made("Commands");
    const shell = (command: string, more: object = {}): Turn => [
      ["shell", { command, ...more }],
    ];
    turns.push(
      shell("echo gamma; exit 4"),
      shell("kill -9 $$"),
      shell("echo gamma-slow; sleep 2", { timeout: 1000 }),
      shell("true"),
      shell("printf 'gamma\\n\\nExit code: 0 is what I print'"),
      shell("printf 'late 🚀\\n\\nExit code: gamma-tail'; exit 5", {
        background: true,
      }),
      shell("dd if=gamma"),
      "Ran them",
    );
    yield* done(runs, "Run gamma");
    yield* Effect.sleep("3 seconds");
    yield* wait(runs);
    for (const message of ["gamma-no: keep that file", undefined]) {
      turns.push(shell("rm gamma.txt"), "I leave it");
      yield* say(runs, "Clean up");
      const asked = yield* until(
        Effect.map(call("GET", `/api/session/${runs}/permission`), (all) =>
          firstOf(all.get("data")),
        ),
      );
      yield* call(
        "POST",
        `/api/session/${runs}/permission/${asked.get("id").text}/reply`,
        {
          decision: "reject",
          reply: "reject",
          ...(message === undefined ? {} : { message }),
        },
      );
      yield* wait(runs);
      turns.length = 0;
    }
    turns.push([
      [
        "question",
        {
          questions: [
            {
              question: "How big?",
              header: "Size",
              options: [
                { label: "Small", description: "one file" },
                { label: "Large", description: "all" },
              ],
            },
          ],
        },
      ],
    ]);
    yield* say(runs, "Ask me");
    const form = yield* until(
      Effect.map(call("GET", `/api/session/${runs}/form`), (all) =>
        firstOf(all.get("data")),
      ),
    );
    yield* call(
      "POST",
      `/api/session/${runs}/form/${form.get("id").text}/reply`,
      {
        answer: { q0: "Small, or so" },
      },
    );
    yield* wait(runs);
    yield* call("POST", `/api/session/${runs}/shell`, {
      command: "echo by hand; exit 1",
    });
    yield* Effect.sleep("1 second");
    turns.push(shell("echo gamma-stop; sleep 30"));
    yield* say(runs, "Wait for it");
    yield* Effect.sleep("4 seconds");
    yield* call("POST", `/api/session/${runs}/interrupt`);
    yield* wait(runs);
    turns.length = 0;

    // A session that goes on from another one, which then takes messages back.
    const first = yield* made("First");
    yield* done(first, "alpha one");
    yield* done(first, "alpha two");
    yield* call("POST", `/api/session/${first}/shell`, {
      command: "echo alpha-shell",
    });
    yield* Effect.sleep("1 second");
    const fork = yield* call("POST", `/api/session/${first}/fork`, {});
    yield* done(fork.get("data").get("id").text, "alpha three");
    const messages = yield* call(
      "GET",
      `/api/session/${first}/message?limit=100`,
    );
    const two = messages
      .get("data")
      .list.find((message) => message.get("text").text === "alpha two");
    yield* call("POST", `/api/session/${first}/revert/stage`, {
      messageID: two?.get("id").text,
      files: false,
    });
    yield* call("POST", `/api/session/${first}/revert/commit`);
    yield* Effect.sleep("1 second");
  });

/** The columns that the program reads. The others say nothing about it. */
const COLUMNS = {
  session_v2: "id, parent_id, fork_session_id, directory, title, time_updated",
  session_message:
    "id, session_id, type, seq, time_created, time_updated, data",
  session_part: "message_id, session_id, ordinal, data",
  session: "id, parent_id, directory, title, time_updated",
  message: "id, session_id, time_created, time_updated, data",
  part: "id, message_id, session_id, data",
  kv: "key, value, time_created, time_updated",
};

/** The statements for those tables, and all of their rows. */
export const rowsIn = (file: string) =>
  Effect.try({
    try: () => {
      const db = new Database(file, constants.SQLITE_OPEN_READONLY);
      try {
        const names = Object.keys(COLUMNS).map((name) => `'${name}'`);
        const there = new Set(
          db
            .query("SELECT name FROM sqlite_schema WHERE type = 'table'")
            .values()
            .flat(),
        );
        return {
          tables: db
            .query(
              `SELECT sql FROM sqlite_master WHERE tbl_name IN (${names.join(",")}) AND type IN ('table', 'index') AND sql IS NOT NULL ORDER BY type DESC, name`,
            )
            .values()
            .map(([sql]) => String(sql)),
          rows: Object.fromEntries(
            Object.entries(COLUMNS)
              .filter(([name]) => there.has(name))
              .map(([name, columns]) => [
                name,
                db
                  .query<Readonly<Record<string, string | number | null>>, []>(
                    `SELECT ${columns} FROM ${name} ${name === "kv" ? "WHERE key LIKE 'migration.%'" : ""} ORDER BY rowid`,
                  )
                  .all(),
              ]),
          ),
        };
      } finally {
        db.close();
      }
    },
    catch: problem,
  });

/** `all` as JSON, with the usual home folder in place of the one that the programs ran in. */
export const written = (all: unknown, home: string) =>
  Effect.try({
    try: () =>
      JSON.stringify(all, null, 2)
        .replaceAll(home, "/home/ada")
        // One tool has the path from the root on.
        .replaceAll(home.slice(1), "home/ada"),
    catch: problem,
  });

const record = (paths: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const [one = "", two = ""] = paths;
    const home = yield* Effect.acquireRelease(
      Effect.sync(() => fs.mkdtempSync(path.join(tmpdir(), "past-record-"))),
      (folder) =>
        Effect.sync(() => {
          fs.rmSync(folder, { recursive: true, force: true });
        }),
    );
    const web = path.join(home, "web");
    const during = <A>(
      program: string,
      isFirst: boolean,
      body: (call: Call) => Effect.Effect<A, RecordError>,
      flags = "",
    ) =>
      Effect.scoped(
        Effect.flatMap(app(program, home, isFirst, { flags }), ({ call }) =>
          body(call),
        ),
      );
    const id = yield* during(one, true, (call) => old(call, web));
    yield* Console.error("version 1 wrote its session");
    yield* during(two, false, (call) => second(call, web));
    yield* Console.error("version 2 took it over and wrote its own");
    yield* during(two, false, (call) => programs(call, web), "full_codemode");
    yield* Console.error("version 2 ran the programs that need a flag");
    yield* during(one, true, (call) =>
      call("POST", `/session/${id}/message`, {
        parts: [{ type: "text", text: "delta in version 1 again" }],
        model: { providerID: "acme", modelID: MODEL },
      }),
    );
    const file = path.join(home, ".local/share/opencode/opencode.db");
    yield* Console.log(yield* written(yield* rowsIn(file), home));
  });

if (import.meta.main)
  await Effect.gen(function* () {
    const paths = yield* Effect.try({
      try: () => process.argv.slice(2),
      catch: problem,
    });
    if (paths.length !== 2)
      return yield* problem(
        "usage: bun scripts/record-opencode.ts VERSION-1 VERSION-2",
      );
    return yield* record(paths);
  }).pipe(
    Effect.scoped,
    Effect.provide(FetchHttpClient.layer),
    Effect.runPromise,
  );
