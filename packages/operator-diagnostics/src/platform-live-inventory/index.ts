import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { prettyJson } from "@datacore/workspace-tooling/json";
import { writeJson } from "../json.ts";

import { createInventory } from "./inventory.ts";
import { defaultOptions, loadEnvFile, usage } from "./options.ts";
import { renderText } from "./render.ts";

export async function platformLiveInventoryMain(
  argv: readonly string[] = process.argv.slice(2),
  rootDir = process.cwd(),
): Promise<number> {
  loadEnvFile(rootDir);
  const options = defaultOptions(argv, rootDir);
  if (options === "help") {
    console.log(usage());
    return 0;
  }
  const summaryPath = join(options.artifactDir, "summary.json");
  mkdirSync(options.artifactDir, { recursive: true });
  const summary = await createInventory(options);
  writeJson(summaryPath, summary);
  console.log(options.jsonOnly ? prettyJson(summary) : renderText(summary, summaryPath));
  return options.requireCore && summary.missing_required?.length ? 1 : 0;
}
