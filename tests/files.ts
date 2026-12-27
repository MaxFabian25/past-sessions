/** The files that all apps together would have for some made-up sessions. */
import { databasesOf } from "./made-up-databases.ts";
import type { Kept } from "./made-up-databases.ts";
import { besides, render } from "./made-up-logs.ts";
import type { LogFile, Story } from "./made-up-logs.ts";
import { threadsOf } from "./made-up-threads.ts";

/** Every file that the apps would have for these sessions, below the home folder. */
export function filesOf(
  stories: ReadonlyArray<Story>,
  kept: Kept = {},
): Array<LogFile> {
  const there = stories.filter((story) => story.t3?.gone !== true);
  const logs = there.filter((story) => story.app !== "opencode");
  return [
    ...logs.flatMap((story) => [render(story), ...besides(story)]),
    ...databasesOf(there, kept),
    ...threadsOf(stories, kept),
  ];
}
