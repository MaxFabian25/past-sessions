/** Made-up logs with random content, to compare the program with the simple reader in `oracle.ts`. */
import { render } from "./made-up-logs.ts";
import type { LogFile, Step, Story } from "./made-up-logs.ts";

/** Numbers from 0 up to 1 that are the same for the same seed. */
export function randomFrom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const WORDS = [
  "deploy",
  "DEPLOY",
  "Deploy",
  "staging",
  "pool",
  "connection pool",
  "queue",
  "a",
  "kærlig",
  "KÆRLIG",
  "Ærø",
  "straße",
  "日本語",
  "🚀",
  '"quoted"',
  "it's",
  String.raw`back\slash`,
  "a/b",
  "<b>",
  "&&",
  "x=1",
  "\n",
  "\t",
  "\u001b[31mred\u001b[0m",
  "Exit code 3",
  "timed out",
  "error",
  "...",
  "…",
  "null",
  "{",
  "}",
  '{"type":"user"}',
  "pool.ts",
  "skål",
  "SKÅL",
];
const FILES = [
  "src/pool.ts",
  "src/Pool.ts",
  "src/carpool.ts",
  "src/pool.tsx",
  "lib/pool.ts",
  "docs/pool.md",
  "src/deep/pool.ts",
  "ærlig.ts",
  "a b/pool.ts",
  "pool.ts",
];
const FOLDERS = [
  "/home/ada/payments-api",
  "/home/ada/website",
  "/srv/Mixed Case",
  "/home/ada/src",
];

/** What the tests ask of the random logs. */
export const TEXTS: ReadonlyArray<ReadonlyArray<string>> = [
  ["deploy"],
  ["DEPLOY", "pool"],
  ["connection pool"],
  ["kærlig"],
  ["ÆRØ"],
  ["skål"],
  ["日本語"],
  ["🚀"],
  ['"quoted"'],
  ["it's"],
  [String.raw`back\slash`],
  ["a/b"],
  ["/"],
  ["\n"],
  ["timed out"],
  ["exit code 3"],
  ["{"],
  ["null", "error"],
  ["pool.ts"],
  ["STRASSE"],
  ["straße"],
  ["zebra"],
  ["rg -n"],
  ["max: 20"],
];
export const PLACES: ReadonlyArray<string> = [
  "pool.ts",
  "src/pool.ts",
  "src/",
  "/home/ada/payments-api/src/pool.ts",
  "/home/ada/payments-api/src/",
  "Ærlig.ts",
  "a b/pool.ts",
  "docs/pool.md",
  "deep/pool.ts",
  "/pool.ts",
  "home/ada/",
  "nothing.rs",
];

const hex = (random: () => number, length: number) =>
  Array.from({ length }, () => Math.floor(random() * 16).toString(16)).join("");

/** Some JSON writers escape what others leave as it is. The meaning is the same. */
function rewritten(line: string, random: () => number): string {
  if (random() < 0.7) return line;
  return line
    .replaceAll(
      /[\u0080-\uffff]/g,
      (c) => String.raw`\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
    )
    .replaceAll("/", random() < 0.5 ? "/" : String.raw`\/`)
    .replaceAll("<", random() < 0.5 ? "<" : String.raw`\u003c`);
}

function steps(random: () => number, folder: string): Array<Step> {
  const pick = <A>(list: ReadonlyArray<A>, fallback: A): A =>
    list[Math.floor(random() * list.length)] ?? fallback;
  const phrase = (most: number) =>
    Array.from({ length: 1 + Math.floor(random() * most) }, () =>
      pick(WORDS, "a"),
    ).join(random() < 0.9 ? " " : "");
  const file = () =>
    `${random() < 0.9 ? folder : "/opt/other"}/${pick(FILES, "pool.ts")}`;
  const command = () => {
    const kind = random();
    if (kind < 0.3) return `bun run ${phrase(3)}`;
    if (kind < 0.5) return `rg -n 'max: 20' ${pick(FILES, "pool.ts")}`;
    if (kind < 0.7) return `cat ${file()} | head`;
    if (kind < 0.8) return `ls ./src/pool.ts ../${pick(FILES, "pool.ts")}`;
    return phrase(6);
  };
  return Array.from({ length: Math.floor(random() * 40) }, (): Step => {
    const kind = random();
    if (kind < 0.15) return { you: phrase(12), queued: random() < 0.2 };
    if (kind < 0.35) return { agent: phrase(30) };
    if (kind < 0.4) return { thinks: phrase(5) };
    if (kind < 0.65) {
      const end = random();
      return {
        run: command(),
        prints: phrase(8),
        ...(end < 0.1 ? {} : { exit: end < 0.6 ? 0 : Math.floor(end * 200) }),
        ...(end > 0.95 ? { background: true } : {}),
      };
    }
    if (kind < 0.75) return { edits: file(), to: phrase(4) };
    if (kind < 0.82) return { writes: file(), to: phrase(4) };
    if (kind < 0.9) return { reads: file(), prints: phrase(4) };
    if (kind < 0.94)
      return {
        raw: JSON.stringify({
          type: "brand-new",
          timestamp: "2026-12-01T00:00:00.000Z",
          text: phrase(4),
        }),
      };
    if (kind < 0.97)
      return {
        raw: `{"type":"user","message":{"role":"user","content":"${pick(["deploy", "pool"], "a")}`,
      };
    return {
      raw: pick(
        [
          "",
          "null",
          "[]",
          "7",
          '"deploy"',
          "deploy pool",
          "{}",
          '{"type":7}',
          '{"type":"user","message":[1,{"text":"deploy"}]}',
        ],
        "",
      ),
    };
  });
}

/** A home folder's worth of sessions. */
export function randomLogs(seed: number): Array<LogFile> {
  const random = randomFrom(seed);
  const out: Array<LogFile> = [];
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let last = "";
  const count = 4 + Math.floor(random() * 10);
  for (let i = 0; i < count; i++) {
    const app =
      (["claude", "claude", "codex", "codex-legacy"] as const)[
        Math.floor(random() * 4)
      ] ?? "claude";
    const folder = FOLDERS[Math.floor(random() * FOLDERS.length)] ?? "/";
    const id = `${hex(random, 8)}-${hex(random, 4)}-4${hex(random, 3)}-8${hex(random, 3)}-${hex(random, 12)}`;
    const isSubagent = last !== "" && random() < 0.2;
    const story: Story = {
      app,
      id: app === "claude" && isSubagent ? hex(random, 17) : id,
      folder,
      ...(random() < 0.5 ? { title: `Title ${String(i)}` } : {}),
      start: new Date(
        Date.UTC(2026, 10, 1) + Math.floor(random() * 50 * 86_400) * 1000,
      ).toISOString(),
      pace: Math.floor(random() * 3) * 30,
      ...(isSubagent ? { parent: last } : {}),
      archived: random() < 0.2,
      steps: steps(random, folder),
    };
    const plain = render(story);
    let lines = decoder
      .decode(plain.bytes)
      .split("\n")
      .slice(0, -1)
      .map((line) => rewritten(line, random));
    // Some logs have no end yet, because the app is still writing.
    let end = "\n";
    if (random() < 0.2) {
      end = "";
      const cut = lines.at(-1) ?? "";
      if (random() < 0.5 && lines.length > 1)
        lines = [
          ...lines.slice(0, -1),
          cut.slice(0, Math.floor(random() * cut.length)),
        ];
    }
    const bytes = encoder.encode(lines.join("\n") + end);
    const isPacked = app !== "claude" && random() < 0.4;
    out.push(
      isPacked
        ? { path: `${plain.path}.zst`, bytes: Bun.zstdCompressSync(bytes) }
        : { path: plain.path, bytes },
    );
    if (app === "claude" && !isSubagent) {
      last = id;
      if (random() < 0.3) out.push(continued(plain, id, random));
    }
  }
  return out;
}

/** What Claude Code writes when someone continues a session as a new one: a copy of its lines, and then new ones. */
function continued(
  from: LogFile,
  original: string,
  random: () => number,
): LogFile {
  const id = `${hex(random, 8)}-aaaa-4aaa-8aaa-${hex(random, 12)}`;
  const own = render({
    app: "claude",
    id,
    folder: "/home/ada/website",
    start: "2026-12-20T10:00:00.000Z",
    steps: steps(random, "/home/ada/website"),
  });
  const copies = new TextDecoder()
    .decode(from.bytes)
    .split("\n")
    .flatMap((line) => {
      try {
        const record: unknown = JSON.parse(line);
        return typeof record === "object" && record !== null && "uuid" in record
          ? [
              JSON.stringify({
                ...record,
                sessionId: id,
                forkedFrom: { sessionId: original, messageUuid: record.uuid },
              }),
            ]
          : [];
      } catch {
        return [];
      }
    });
  const head = new TextEncoder().encode(
    copies.map((line) => `${line}\n`).join(""),
  );
  // Half of the originals are gone, and then the copy is all there is.
  return {
    path: from.path.replace(original, id),
    bytes: Buffer.concat([head, own.bytes]),
  };
}
