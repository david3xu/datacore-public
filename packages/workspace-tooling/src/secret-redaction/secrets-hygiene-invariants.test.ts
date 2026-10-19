import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "bun:test";

const REPO_ROOT = join(import.meta.dir, "..", "..", "..", "..");

const SIDECAR_SOURCES = [
  "packages/worker-runtime/src/handoff-orchestrator.ts",
  "deploy/host-worker-bridge/src/bridge.ts",
  "packages/observability/src/litellm-cost-middleware.ts",
];

const JSONL_WRITERS = [
  "packages/observability/src/litellm-cost-middleware.ts",
  "packages/worker-runtime/src/handoff-orchestrator.ts",
];

describe("P3-2 secrets hygiene invariants", () => {
  test("sidecar structured logs do not reference raw request bodies", () => {
    const pattern = /\b(log|bridgeLog)\.(info|warn|error|debug)\([^)]*\brawBody\b/;
    const offenders: string[] = [];
    for (const rel of SIDECAR_SOURCES) {
      const source = readFileSync(join(REPO_ROOT, rel), "utf8");
      for (const line of source.split("\n")) {
        if (pattern.test(line)) offenders.push(`${rel}: ${line.trim()}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  test("structured-log redacts secrets before serialization", () => {
    const source = readFileSync(
      join(REPO_ROOT, "packages/workspace-tooling/src/structured-log/index.ts"),
      "utf8",
    );
    expect(source).toContain("redactLiteralSecrets");
    expect(source).toContain("redactLogValue");
  });

  test("cost JSONL usage records omit credential fields", () => {
    const source = readFileSync(join(REPO_ROOT, JSONL_WRITERS[0]!), "utf8");
    const start = source.indexOf("interface UsageRecord");
    const end = source.indexOf("export function rotatedPathFor", start);
    const recordBlock = source.slice(start, end);
    expect(recordBlock).toContain("worker_session_id");
    expect(recordBlock).not.toMatch(/\bapi_key\b|\bauthorization\b|\bupstreamApiKey\b/);
    expect(source).toContain("JSON.stringify(record)");
    expect(source).not.toMatch(/log\.(info|warn|error)\([^)]*rawBody/);
  });
});
