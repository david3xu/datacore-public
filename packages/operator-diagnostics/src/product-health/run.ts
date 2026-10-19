import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { prettyJson } from "@datacore/workspace-tooling/json";
import { writeJson } from "../json.ts";
import { resetDirectory } from "../files.ts";
import {
  PRODUCT_HEALTH_ARTIFACT_DIRECTORY,
  PRODUCT_READINESS_ARTIFACT_FILES,
} from "../product-readiness/artifacts.ts";
import { summarizeReadinessEvents } from "../product-readiness/events.ts";
import { gatesForLane, laneTitles, selectProductHealthLanes } from "./lanes.ts";
import { runGate } from "./runner.ts";
import { defaultProductHealthDependencies } from "./shell.ts";
import {
  type GateEvent,
  type ProductHealthDependencies,
  type ProductHealthPaths,
  type ProductHealthRunOptions,
} from "./types.ts";

export function resolveProductHealthPaths(rootDir: string): ProductHealthPaths {
  const artifactDir = join(rootDir, PRODUCT_HEALTH_ARTIFACT_DIRECTORY);
  return {
    artifactDir,
    eventsPath: join(artifactDir, PRODUCT_READINESS_ARTIFACT_FILES.events),
    exitCodePath: join(artifactDir, "exit-code"),
    summaryPath: join(artifactDir, PRODUCT_READINESS_ARTIFACT_FILES.summary),
    taskDraftJsonPath: join(artifactDir, PRODUCT_READINESS_ARTIFACT_FILES.taskDraftJson),
    taskDraftMarkdownPath: join(artifactDir, PRODUCT_READINESS_ARTIFACT_FILES.taskDraftMarkdown),
  };
}

export async function runProductHealth(
  options: ProductHealthRunOptions,
  deps: ProductHealthDependencies = defaultProductHealthDependencies(),
): Promise<number> {
  const paths = resolveProductHealthPaths(options.rootDir);
  resetDirectory(paths.artifactDir);

  const events: GateEvent[] = [];
  for (const lane of selectProductHealthLanes(options)) {
    deps.log(laneTitles[lane]);
    for (const gate of gatesForLane(lane, options.rootDir)) {
      await runGate(gate, options.rootDir, paths.artifactDir, paths.eventsPath, events, deps);
    }
  }

  const summary = summarizeReadinessEvents(events, options.ciMode);
  writeJson(paths.summaryPath, summary);
  deps.log("== Product health summary ==");
  deps.log(prettyJson(summary));

  const exitCode = summary.verdict === "blocked" ? 1 : 0;
  writeFileSync(paths.exitCodePath, `${exitCode}\n`, "utf8");

  const draftResult = deps.createTaskDrafts({
    events: paths.eventsPath,
    jsonOut: paths.taskDraftJsonPath,
    markdownOut: paths.taskDraftMarkdownPath,
    summary: paths.summaryPath,
  });
  deps.log(`product-health-task-drafts: wrote ${draftResult.draftCount} draft(s)`);
  deps.log(` - ${paths.taskDraftJsonPath}`);
  deps.log(` - ${paths.taskDraftMarkdownPath}`);

  const bundlePath = deps.buildSupportBundle({
    healthDir: paths.artifactDir,
    outDir: paths.artifactDir,
  });
  deps.log(`product-health-support-bundle: wrote ${bundlePath}`);

  return exitCode;
}
