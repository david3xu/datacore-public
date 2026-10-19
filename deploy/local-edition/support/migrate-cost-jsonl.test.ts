import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { migrateCostJsonlFile } from "./migrate-cost-jsonl";

describe("migrate-cost-jsonl", () => {
  test("adds schema_version 1 to legacy rows idempotently", () => {
    const dir = mkdtempSync(join(tmpdir(), "datacore-migrate-jsonl-"));
    const path = join(dir, "usage.jsonl");
    writeFileSync(
      path,
      [
        JSON.stringify({ ts: "t", request_id: "r1", worker_session_id: "ws", input_tokens: 1, output_tokens: 2 }),
        JSON.stringify({ schema_version: 1, ts: "t", request_id: "r2", worker_session_id: "ws", input_tokens: 1, output_tokens: 2 }),
      ].join("\n") + "\n",
      "utf8",
    );
    try {
      const result = migrateCostJsonlFile(path);
      expect(result.migrated).toBe(1);
      expect(result.unchanged).toBe(1);
      const lines = readFileSync(path, "utf8").trim().split("\n");
      expect(JSON.parse(lines[0]!).schema_version).toBe(1);
      expect(JSON.parse(lines[1]!).schema_version).toBe(1);
      const secondPass = migrateCostJsonlFile(path);
      expect(secondPass.migrated).toBe(0);
      expect(secondPass.unchanged).toBe(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
