/** Builds the program into `dist/`. */
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { Effect } from "effect";
import { main, toolchain } from "./blood.ts";

const DIST = path.resolve(import.meta.dirname, "../dist");

/** Blood orders a rebuild by what its store holds, so only an empty store gives the same bytes again. */
const build = Effect.acquireUseRelease(
  Effect.sync(() => fs.mkdtempSync(path.join(tmpdir(), "blood-build-"))),
  (work) =>
    Effect.gen(function* () {
      const blood = yield* toolchain;
      const built = path.join(work, "past");
      const store = path.join(work, "store");
      const build = ["build", "past.main.main", "--db", store, "-o", built];
      yield* blood(build, true);
      fs.mkdirSync(DIST, { recursive: true });
      const draft = path.join(DIST, `past.${String(process.pid)}`);
      fs.copyFileSync(built, draft);
      fs.renameSync(draft, path.join(DIST, "past"));
    }),
  (work) =>
    Effect.sync(() => {
      fs.rmSync(work, { recursive: true, force: true });
    }),
);

await main(build);
