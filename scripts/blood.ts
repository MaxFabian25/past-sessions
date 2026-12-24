/**
 * Runs the pinned Blood compiler, such as `bun run blood guide`.
 *
 * The first run downloads two archives into a cache folder outside the checkout: Blood, and Zig for the Clang and
 * wasm-ld that Blood calls. So neither a computer nor a CI runner has to install LLVM.
 */
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { homedir } from "node:os";
import * as path from "node:path";
import { Console, Effect, Schema } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";

const BLOOD = "0.0.20";
const ZIG = "0.17.1";

interface Archive {
  readonly folder: string;
  /** Tried in this order. The checksum says whether what came is right. */
  readonly urls: ReadonlyArray<string>;
  readonly sha256: string;
  readonly stripComponents: 0 | 1;
}

const blood = (target: string, sha256: string): Archive => ({
  folder: `blood-${BLOOD}`,
  urls: [
    `https://github.com/anomalyco/blood/releases/download/v${BLOOD}/blood-${BLOOD}-${target}.tar.gz`,
  ],
  sha256,
  stripComponents: 0,
});
const zig = (target: string, sha256: string): Archive => ({
  folder: `zig-${ZIG}`,
  // Zig's own server can take ten minutes. The first one is on the project's list of mirrors.
  urls: [
    `https://pkg.hexops.org/zig/zig-${target}-${ZIG}.tar.xz`,
    `https://ziglang.org/download/${ZIG}/zig-${target}-${ZIG}.tar.xz`,
  ],
  sha256,
  stripComponents: 1,
});

interface Machine {
  readonly blood: Archive;
  readonly zig: Archive;
  /**
   * For Linux. Zig can take a glibc system for musl, and then the program asks for a loader that the system lacks. The
   * system's GNU ld refuses the library that Blood adds to tests and `--dev` builds (anomalyco/blood#59), so with a
   * target the wrapper names Zig's LLD too.
   */
  readonly target?: string;
}

/** The checksums are the ones that each project publishes beside its archives. */
const MACHINES: Readonly<Record<string, Machine>> = {
  "linux-x64": {
    blood: blood(
      "linux-x86_64",
      "84c56ebaf9043debfb346ecb1e1463bfe58f95ad533884f2b26b890d7d7d91c7",
    ),
    zig: zig(
      "x86_64-linux",
      "3581863e3cbcfd0fce0efc682ce7e9e93da96668a977791d356a26d2a7e9b17a",
    ),
    target: "x86_64-linux-gnu",
  },
  "linux-arm64": {
    blood: blood(
      "linux-arm64",
      "0a743a752bc9577bb88f3b4a73ca159025f5397d893754c868adaec1799b280c",
    ),
    zig: zig(
      "aarch64-linux",
      "a1546d5646eb184437918d6635ca6b762a0e889eac09cef720ee7a1ed3fe7795",
    ),
    target: "aarch64-linux-gnu",
  },
  "darwin-arm64": {
    blood: blood(
      "macos-arm64",
      "37dc883a2d77a5331526331da3afc10ed796ebaae739c5d676e05614f3cd4d92",
    ),
    zig: zig(
      "aarch64-macos",
      "75f1bc7a1e9852f17ec9a0c1895f767c4ec56d46bc8a834920eece1d0359dd8d",
    ),
  },
};

export class ToolchainError extends Schema.TaggedError<
  ToolchainError,
  { readonly brand: unique symbol }
>()("ToolchainError", {
  message: Schema.String,
}) {}

const problem = (cause: unknown) =>
  new ToolchainError({
    message: cause instanceof Error ? cause.message : String(cause),
  });

const ROOT = path.resolve(import.meta.dirname, "..");
const CACHE = path.join(
  [process.env["RUNNER_TOOL_CACHE"], process.env["XDG_CACHE_HOME"]].find(
    Boolean,
  ) ?? path.join(homedir(), ".cache"),
  "blood-toolchain",
);

/** Runs a command with this process's own output and fails unless it exits with 0. */
const run = (
  command: ReadonlyArray<string>,
  env: Readonly<Record<string, string>> = {},
) =>
  Effect.tryPromise({
    try: async (signal) => {
      const code = await Bun.spawn([...command], {
        cwd: ROOT,
        env: { ...process.env, ...env },
        signal,
        stdio: ["inherit", "inherit", "inherit"],
      }).exited;
      if (code !== 0)
        throw new Error(
          `${path.basename(command[0] ?? "")} exited with ${String(code)}`,
        );
    },
    catch: problem,
  });

const download = Effect.fn("download")(function* (url: string, sha256: string) {
  yield* Console.error(`Downloading ${url}`);
  const client = HttpClient.filterStatusOk(yield* HttpClient.HttpClient);
  const bytes = new Uint8Array(
    yield* client.get(url).pipe(
      Effect.flatMap((answer) => answer.arrayBuffer),
      Effect.mapError(problem),
    ),
  );
  const found = createHash("sha256").update(bytes).digest("hex");
  if (found !== sha256)
    return yield* new ToolchainError({
      message: `${url} has the SHA-256 ${found}, not the pinned one`,
    });
  return bytes;
});

/** Downloads, checks and unpacks an archive once. An interrupted try leaves no folder that looks complete. */
const install = Effect.fn("install")(function* (archive: Archive) {
  const folder = path.join(CACHE, archive.folder);
  if (fs.existsSync(folder)) return folder;
  fs.mkdirSync(CACHE, { recursive: true });
  const work = fs.mkdtempSync(`${folder}-`);
  yield* Effect.gen(function* () {
    const bytes = yield* Effect.firstSuccessOf(
      archive.urls.map((url) => download(url, archive.sha256)),
    );
    const file = path.join(work, "archive");
    yield* Effect.try({
      try: () => {
        fs.writeFileSync(file, bytes);
      },
      catch: problem,
    });
    const unpacked = path.join(work, "unpacked");
    fs.mkdirSync(unpacked);
    yield* run([
      "tar",
      "-xf",
      file,
      "-C",
      unpacked,
      `--strip-components=${String(archive.stripComponents)}`,
    ]);
    yield* Effect.try({
      try: () => {
        fs.renameSync(unpacked, folder);
      },
      catch: problem,
    }).pipe(
      // Another run may have put the same archive there first.
      Effect.catch((error) =>
        fs.existsSync(folder) ? Effect.void : Effect.fail(error),
      ),
    );
  }).pipe(
    Effect.ensuring(
      Effect.sync(() => {
        fs.rmSync(work, { recursive: true, force: true });
      }),
    ),
  );
  return folder;
});

/** Blood takes a path without arguments for each tool, so each one is a small program that calls Zig. */
const zigTool = (folder: string, tool: string, ...args: Array<string>) =>
  smallProgram(
    path.join(folder, `blood-${tool}`),
    `exec "${path.join(folder, "zig")}" ${[tool, ...args].join(" ")} "$@"`,
  );

/**
 * A compiler for programs that other computers run. It links with Zig's own files for glibc 2.17, where Clang would
 * take the ones of this computer and make a program that needs a glibc as new. Zig doesn't know all of Blood's
 * options for the linker, and one of them needs glibc 2.36.
 */
const portableCc = (folder: string, clang: string, target: string) =>
  smallProgram(
    path.join(folder, "blood-portable-cc"),
    `for a; do [ "$a" = "-c" ] && exec "${clang}" "$@"; done
for a; do
  shift
  case "$a" in
    -Wl,--push-state|-Wl,--pop-state|-Wl,--as-needed|-Wl,-z,*pack-relative-relocs) ;;
    *) set -- "$@" "$a" ;;
  esac
done
exec "${path.join(folder, "zig")}" cc -target ${target}.2.17 "$@"`,
  );

function smallProgram(file: string, body: string): string {
  const script = `#!/bin/sh\n${body}\n`;
  if (!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== script) {
    const draft = `${file}.${String(process.pid)}`;
    fs.writeFileSync(draft, script, { mode: 0o755 });
    fs.renameSync(draft, file);
  }
  return file;
}

/** Zig links a native program for a Mac with Apple's SDK and has to be told where that is. */
const macSdk = Effect.gen(function* () {
  if (process.platform !== "darwin") return {};
  const found = Bun.spawnSync(["xcrun", "--show-sdk-path"]);
  if (found.exitCode !== 0)
    return yield* new ToolchainError({
      message:
        "Apple's SDK is missing. Install the command line tools with `xcode-select --install`.",
    });
  return { SDKROOT: found.stdout.toString().trim() };
});

/** Installs the compiler. The result runs it in the project's folder and fails unless it exits with 0. */
export const toolchain = Effect.gen(function* () {
  const machine = MACHINES[`${process.platform}-${process.arch}`];
  if (machine === undefined)
    return yield* new ToolchainError({
      message: `Blood ${BLOOD} has no compiler for ${process.platform} on ${process.arch}. It runs on Linux and on Macs with Apple silicon.`,
    });
  const [compiler, linker] = yield* Effect.all(
    [install(machine.blood), install(machine.zig)],
    { concurrency: 2 },
  ).pipe(Effect.provide(FetchHttpClient.layer));
  const forLinux =
    machine.target === undefined
      ? []
      : [
          `--target=${machine.target}`,
          `"--ld-path=${zigTool(linker, "ld.lld")}"`,
        ];
  const clang = zigTool(linker, "clang", ...forLinux);
  const env = {
    ...(yield* macSdk),
    BLOOD_CC: clang,
    BLOOD_WASM_LD: zigTool(linker, "wasm-ld"),
  };
  const portable =
    machine.target === undefined
      ? {}
      : {
          BLOOD_CC: portableCc(linker, clang, machine.target),
          // Also for processors without AVX2.
          BLOOD_CPU: "generic",
        };
  return (args: ReadonlyArray<string>, isPortable = false) =>
    run([path.join(compiler, "blood"), ...args], {
      ...env,
      ...(isPortable ? portable : {}),
    });
});

/** Ends the process with 1 and the reason when a step fails. */
export const main = (steps: Effect.Effect<void, ToolchainError>) =>
  Effect.runPromise(
    steps.pipe(
      Effect.catch((error) =>
        Console.error(error.message).pipe(
          Effect.andThen(
            Effect.sync(() => {
              process.exitCode = 1;
            }),
          ),
        ),
      ),
    ),
  );

if (import.meta.main)
  await main(
    toolchain.pipe(Effect.flatMap((blood) => blood(process.argv.slice(2)))),
  );
