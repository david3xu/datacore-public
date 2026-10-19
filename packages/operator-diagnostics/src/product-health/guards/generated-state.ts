import { existsSync } from "node:fs";

import { pathParts } from "../../files.ts";
import { spawnCapturedCommand } from "../../process.ts";

const deniedGeneratedNames = new Set([".env", "gateway.env", "coordinator.env", "client-tokens.env", "azure-worker-registry.json"]);
const deniedGeneratedFragments = [
  "raw-transcript",
  "raw_transcript",
  "transcript",
  "tool-payload",
  "tool_payload",
  "model-payload",
  "model_payload",
  "memory-capture-output",
  "memory_capture_output",
  "memory-observation-output",
  "memory_observation_output",
];

function trackedFiles(): string[] {
  const completed = spawnCapturedCommand(["git", "ls-files"]);
  if (completed.status !== 0) throw new Error(completed.stderr || "git ls-files failed");
  return completed.stdout.split(/\r?\n/).filter(Boolean);
}

/**
 * The fragment list is a substring heuristic, so it also matches documents that
 * merely name one of these artifacts. `docs/phd-research/` is hand-written research
 * material where that is common -- "06-transcripts-checklist.md" describes
 * transcripts rather than containing one.
 *
 * Only the fuzzy match is waived. The exact-name and runtime-data checks still
 * apply, so a real .env or runtime-data file committed under this tree is still
 * blocked.
 */
function isFragmentExemptPath(parts: readonly string[]): boolean {
  const docsIndex = parts.indexOf("docs");
  return docsIndex >= 0 && parts[docsIndex + 1] === "phd-research";
}

export function findTrackedGeneratedState(files = trackedFiles()): string[] {
  const blocked: string[] = [];
  for (const filePath of files) {
    if (!existsSync(filePath)) continue;
    const lowered = filePath.toLowerCase();
    const parts = pathParts(filePath);
    const name = parts[parts.length - 1] ?? filePath;
    if (
      deniedGeneratedNames.has(name)
      || parts.includes("runtime-data")
      || (!isFragmentExemptPath(parts) && deniedGeneratedFragments.some((fragment) => lowered.includes(fragment)))
    ) {
      blocked.push(filePath);
    }
  }
  return blocked.sort();
}
