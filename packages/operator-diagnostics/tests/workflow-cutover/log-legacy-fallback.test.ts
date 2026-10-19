import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { main } from "../../src/workflow-cutover/legacy-fallback/log-main";
import { appendFallbackRecord } from "../../src/workflow-cutover/legacy-fallback/write-record";

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = join(tmpdir(), `datacore-legacy-fallback-${crypto.randomUUID()}`);
  mkdirSync(dir, { recursive: true });
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("legacy fallback logger", () => {
  test("appends NDJSON record from supplied options", () => {
    const logPath = join(tempDir(), "nested", "legacy-fallback.ndjson");
    const resolved = appendFallbackRecord({
      fallbackLog: logPath,
      occurredAt: "2026-04-24T09:30:00Z",
      source: "operator-test",
      detail: "temporary legacy rollback",
    });

    expect(resolved).toBe(resolve(logPath));
    const firstLine = '{"detail":"temporary legacy rollback","occurred_at":"2026-04-24T09:30:00.000Z","source":"operator-test"}\n';
    expect(readFileSync(logPath, "utf8")).toBe(firstLine);

    appendFallbackRecord({
      fallbackLog: logPath,
      occurredAt: "2026-04-24T09:31:00Z",
      source: "operator-test",
      detail: "second rollback check",
    });
    expect(readFileSync(logPath, "utf8")).toBe(
      firstLine + '{"detail":"second rollback check","occurred_at":"2026-04-24T09:31:00.000Z","source":"operator-test"}\n',
    );
  });

  test("CLI options override environment defaults", () => {
    const dir = tempDir();
    const envPath = join(dir, "ignored.ndjson");
    const cliPath = join(dir, "selected.ndjson");
    const code = main([
      "--fallback-log",
      cliPath,
      "--occurred-at",
      "2026-04-25T10:00:00+00:00",
      "--source",
      "rollback-runbook",
      "client repointed to legacy",
    ], { DATACORE_CUTOVER_FALLBACK_LOG: envPath });

    expect(code).toBe(0);
    expect(existsSync(envPath)).toBe(false);
    const record = JSON.parse(readFileSync(cliPath, "utf8"));
    expect(record.detail).toBe("client repointed to legacy");
    expect(record.occurred_at).toBe("2026-04-25T10:00:00.000Z");
    expect(record.source).toBe("rollback-runbook");
  });

  test("rejects extra positional source when source option is used", () => {
    const code = main(["--fallback-log", join(tempDir(), "legacy-fallback.ndjson"), "--source", "rollback-runbook", "fallback detail", "extra-source"]);
    expect(code).toBe(1);
  });

  test("requires fallback log path", () => {
    expect(main(["fallback detail"], {})).toBe(1);
  });

  test("rejects invalid timestamp", () => {
    expect(main(["--fallback-log", join(tempDir(), "legacy-fallback.ndjson"), "--occurred-at", "not-a-date", "fallback detail"])).toBe(1);
  });
});
