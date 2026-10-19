import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { JsonObject } from "../../json.ts";
import { readJsonValue, writeJson } from "../../json.ts";
import { timestamp, utcNow } from "../../time.ts";
import { collectGitMetadata } from "../git-metadata.ts";
import { summarizeCurrentCutover } from "../cutover-summary.ts";
import { observationMarkdown } from "./markdown";
import type { ObservationOptions, ObservationResult } from "./types";
import { readyUrlForBaseUrl } from "../../http/urls.ts";
import { probeHttpEndpointWithRetries } from "../../http/probes.ts";

function gitState(path: string): JsonObject {
  const metadata = collectGitMetadata(path);
  if (metadata.is_git_repo !== true) return metadata;
  const status = typeof metadata.status_short === "string" ? metadata.status_short : "";
  return { ...metadata, status_hash: createHash("sha256").update(status, "utf8").digest("hex") };
}

export async function createObservation(options: ObservationOptions): Promise<ObservationResult> {
  const probeReady = options.probeReady ?? ((url: string) => probeHttpEndpointWithRetries(url, {
    attempts: 3,
    retryDelayMs: 25,
    strictJson: true,
    timeoutMs: 5000,
  }));
  const observation: JsonObject = {
    captured_at: utcNow(),
    task_id: "DCP-READY1-2",
    candidate_runtime: await probeReady(readyUrlForBaseUrl(options.runtimeUrl)),
    cutover_audit_summary: summarizeCurrentCutover(options.platformRoot),
    old_live_git_state: gitState(join(options.workspaceRoot, "datacore")),
    candidate_platform_git_state: gitState(options.platformRoot),
    datacore_probe_events: [],
  };
  if (options.probeEvents && existsSync(options.probeEvents)) {
    const events = readJsonValue(options.probeEvents);
    observation.datacore_probe_events = events ?? [];
  }
  mkdirSync(options.outDir, { recursive: true });
  const outPath = join(options.outDir, `observation-${timestamp(options.now)}.json`);
  writeJson(outPath, observation);
  writeFileSync(join(options.outDir, "LATEST"), `${outPath}\n`, "utf8");
  mkdirSync(dirname(options.docOut), { recursive: true });
  writeFileSync(options.docOut, observationMarkdown(observation), "utf8");
  return { outPath, docOut: options.docOut, observation };
}
