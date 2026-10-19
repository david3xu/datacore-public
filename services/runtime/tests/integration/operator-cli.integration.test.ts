import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { startRuntimeServer, type RunningServer } from "../../src/app/server.ts";
import { loadConfig } from "../../src/platform/config/index.ts";
import { runCli } from "../../src/transport/cli/index.ts";

const databaseUrl = process.env.DATACORE_TEST_DATABASE_URL ?? "";

interface CapturedIo {
  readonly stderr: string[];
  readonly stdout: string[];
}

async function run(
  cmd: string[],
): Promise<{ code: number; stderr: string; stdout: string }> {
  const proc = Bun.spawn(cmd, {
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { code, stderr, stdout };
}

function createIo(): {
  readonly captured: CapturedIo;
  readonly io: { stderr(text: string): void; stdout(text: string): void };
} {
  const captured: CapturedIo = {
    stderr: [],
    stdout: [],
  };
  return {
    captured,
    io: {
      stderr: (text: string): void => {
        captured.stderr.push(text);
      },
      stdout: (text: string): void => {
        captured.stdout.push(text);
      },
    },
  };
}

describe("operator CLI surface (requires DATACORE_TEST_DATABASE_URL)", () => {
  let runtime: RunningServer | undefined;
  const workspace = mkdtempSync(join(tmpdir(), "datacore-cli-"));
  const env = {
    ANTHROPIC_API_KEY: "cli-anthropic-secret",
    AZURE_OPENAI_API_VERSION: "2024-02-01",
    AZURE_OPENAI_ENDPOINT: "https://example.openai.azure.com",
    AZURE_OPENAI_KEY: "cli-azure-openai-secret",
    DATACORE_DATABASE_URL: databaseUrl,
    DATACORE_HTTP_API_KEY: "cli-http-key",
    DATACORE_LOG_FILE: join(workspace, "runtime.log"),
    DATACORE_HTTP_PORT: "43123",
    DATACORE_SEARCH_BACKEND: "postgres",
    DATACORE_STORAGE_BACKEND: "postgres",
    DATACORE_ENCRYPTION_KEY: "cli-encryption-secret",
    OPENAI_API_KEY: "cli-openai-secret",
    POSTGRES_PASSWORD: "cli-postgres-secret",
  } satisfies NodeJS.ProcessEnv;

  beforeAll(async () => {
    if (!databaseUrl) {
      throw new Error(
        "DATACORE_TEST_DATABASE_URL is required for operator CLI integration coverage.",
      );
    }

    runtime = await startRuntimeServer(loadConfig(env));
  });

  afterAll(async () => {
    await runtime?.shutdown();
    rmSync(workspace, { force: true, recursive: true });
  });

  test("status reports readiness through the CLI transport", async () => {
    const { captured, io } = createIo();
    const exitCode = await runCli(["status"], {
      env,
      io,
      startedAtMs: Date.now() - 1000,
    });

    expect(exitCode).toBe(0);
    const payload = JSON.parse(captured.stdout.join("")) as Record<string, unknown>;
    expect(payload.status).toBe("ok");
    expect(payload.storage_backend).toBe("postgres");
    expect(payload.search_backend).toBe("postgres");
    expect(payload.schema_version).toBe(1);
  });

  test("migrate exits cleanly against the same runtime config", async () => {
    const { captured, io } = createIo();
    const exitCode = await runCli(["migrate"], { env, io });

    expect(exitCode).toBe(0);
    const payload = JSON.parse(captured.stdout.join("")) as Record<string, unknown>;
    expect(payload.status).toBe("ok");
    expect(payload.storage_backend).toBe("postgres");
  });

  test("export-events reads the shared event log through MemoryService", async () => {
    const marker = `cli export marker ${Date.now()}`;
    const created = await fetch("http://localhost:43123/api/v1/events", {
      method: "POST",
      headers: {
        authorization: `Bearer ${env.DATACORE_HTTP_API_KEY}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        content: marker,
        project: "cli-test",
        source: "cli-proof",
        type: "note",
      }),
    });
    expect(created.status).toBe(201);

    const { captured, io } = createIo();
    const exitCode = await runCli(
      ["export-events", "--project=cli-test", "--source=cli-proof", "--limit=10"],
      { env, io },
    );

    expect(exitCode).toBe(0);
    const payload = JSON.parse(captured.stdout.join("")) as {
      readonly count: number;
      readonly events: Array<{ readonly content?: string }>;
    };
    expect(payload.count).toBeGreaterThan(0);
    expect(payload.events.some((event) => event.content === marker)).toBe(true);
  });

  test("relevance projection CLI rebuilds and drift-checks the optional manifest", async () => {
    const marker = `cli projection marker ${Date.now()}`;
    const created = await fetch("http://localhost:43123/api/v1/events", {
      method: "POST",
      headers: {
        authorization: `Bearer ${env.DATACORE_HTTP_API_KEY}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        content: marker,
        context: { memory_kind: "observation" },
        project: "cli-test",
        source: "cli-projection-proof",
        type: "note",
      }),
    });
    expect(created.status).toBe(201);

    const output = join(workspace, "relevance-projection.json");
    const statusBefore = createIo();
    const statusBeforeCode = await runCli(
      ["relevance-projection-status", "--project=cli-test", `--output=${output}`],
      { env, io: statusBefore.io },
    );
    expect(statusBeforeCode).toBe(0);
    expect(JSON.parse(statusBefore.captured.stdout.join(""))).toMatchObject({
      status: "rebuild_required",
    });

    const rebuild = createIo();
    const rebuildCode = await runCli(
      ["relevance-projection-rebuild", "--project=cli-test", `--output=${output}`],
      { env, io: rebuild.io },
    );
    expect(rebuildCode).toBe(0);
    expect(existsSync(output)).toBe(true);
    expect(JSON.parse(rebuild.captured.stdout.join(""))).toMatchObject({
      status: "ready",
    });

    const statusAfter = createIo();
    const statusAfterCode = await runCli(
      ["relevance-projection-status", "--project=cli-test", `--output=${output}`],
      { env, io: statusAfter.io },
    );
    expect(statusAfterCode).toBe(0);
    expect(JSON.parse(statusAfter.captured.stdout.join(""))).toMatchObject({
      status: "ready",
    });

    const drift = await fetch("http://localhost:43123/api/v1/events", {
      method: "POST",
      headers: {
        authorization: `Bearer ${env.DATACORE_HTTP_API_KEY}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        content: `${marker} drift`,
        context: { memory_kind: "observation" },
        project: "cli-test",
        source: "cli-projection-proof",
        type: "note",
      }),
    });
    expect(drift.status).toBe(201);

    const statusDrifted = createIo();
    const statusDriftedCode = await runCli(
      ["relevance-projection-status", "--project=cli-test", `--output=${output}`],
      { env, io: statusDrifted.io },
    );
    expect(statusDriftedCode).toBe(0);
    expect(JSON.parse(statusDrifted.captured.stdout.join(""))).toMatchObject({
      status: "rebuild_required",
    });
  });

  test("rotate-key rewrites the target env file and keeps database URL aligned", async () => {
    const envFile = join(workspace, "rotate.env");
    writeFileSync(
      envFile,
      [
        "DATACORE_HTTP_API_KEY=old-http",
        "DATACORE_ENCRYPTION_KEY=old-enc",
        "POSTGRES_PASSWORD=old-postgres",
        "DATACORE_DATABASE_URL=postgres://datacore:old-postgres@postgres:5432/datacore",
        "",
      ].join("\n"),
      "utf8",
    );

    const { captured, io } = createIo();
    const exitCode = await runCli(
      ["rotate-key", "--key=POSTGRES_PASSWORD", `--env-file=${envFile}`],
      { env, io },
    );

    expect(exitCode).toBe(0);
    const payload = JSON.parse(captured.stdout.join("")) as Record<string, unknown>;
    expect(payload.status).toBe("ok");
    expect(payload.database_url_updated).toBe(true);

    const rotated = readFileSync(envFile, "utf8");
    expect(rotated).not.toContain("POSTGRES_PASSWORD=old-postgres");
    expect(rotated).not.toContain("postgres://datacore:old-postgres@postgres:5432/datacore");
  });

  test("rotate-key rewrites HTTP and reserved encryption keys without touching the database URL", async () => {
    const envFile = join(workspace, "rotate-non-db.env");
    writeFileSync(
      envFile,
      [
        "DATACORE_HTTP_API_KEY=old-http",
        "DATACORE_ENCRYPTION_KEY=old-enc",
        "POSTGRES_PASSWORD=old-postgres",
        "DATACORE_DATABASE_URL=postgres://datacore:old-postgres@postgres:5432/datacore",
        "",
      ].join("\n"),
      "utf8",
    );

    for (const key of ["DATACORE_HTTP_API_KEY", "DATACORE_ENCRYPTION_KEY"] as const) {
      const { captured, io } = createIo();
      const exitCode = await runCli(
        ["rotate-key", `--key=${key}`, `--env-file=${envFile}`],
        { env, io },
      );

      expect(exitCode).toBe(0);
      const payload = JSON.parse(captured.stdout.join("")) as Record<string, unknown>;
      expect(payload.status).toBe("ok");
      expect(payload.database_url_updated).toBe(false);

      const rotated = readFileSync(envFile, "utf8");
      if (key === "DATACORE_HTTP_API_KEY") {
        expect(rotated).not.toContain("DATACORE_HTTP_API_KEY=old-http");
      } else {
        expect(rotated).not.toContain("DATACORE_ENCRYPTION_KEY=old-enc");
      }
      expect(rotated).toContain("DATACORE_DATABASE_URL=postgres://datacore:old-postgres@postgres:5432/datacore");
    }
  });

  test("diagnose emits a redacted support bundle with no raw secrets or event content", async () => {
    const marker = `cli diagnose marker ${Date.now()}`;
    const created = await fetch("http://localhost:43123/api/v1/events", {
      method: "POST",
      headers: {
        authorization: `Bearer ${env.DATACORE_HTTP_API_KEY}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        content: marker,
        context: {
          detail: marker,
          tags: ["diagnose", "proof"],
        },
        project: "cli-test",
        source: "cli-diagnose-proof",
        type: "note",
      }),
    });
    expect(created.status).toBe(201);

    const rawTranscript = `raw transcript ${marker}`;
    const toolPayload = `tool payload ${marker}`;
    const modelPayload = `model payload ${marker}`;

    writeFileSync(
      env.DATACORE_LOG_FILE,
      [
        JSON.stringify({
          msg: "support_bundle_test",
          authorization: `Bearer ${env.DATACORE_HTTP_API_KEY}`,
          content: marker,
          OPENAI_API_KEY: env.OPENAI_API_KEY,
          detail: `postgres password=${env.POSTGRES_PASSWORD}`,
          raw_transcript: rawTranscript,
          tool_payload: toolPayload,
          model_payload: modelPayload,
          nested: {
            messages: [rawTranscript],
            request_payload: { prompt: marker },
            response_payload: { completion: marker },
          },
        }),
        "",
      ].join("\n"),
      "utf8",
    );

    const bundleWorkspace = mkdtempSync(join(workspace, "diagnose-"));
    const { captured, io } = createIo();
    const exitCode = await runCli(["diagnose", "--event-limit=10", "--log-lines=20"], {
      cwd: bundleWorkspace,
      env,
      io,
      startedAtMs: Date.now() - 1000,
    });

    expect(exitCode).toBe(0);
    const payload = JSON.parse(captured.stdout.join("")) as Record<string, unknown>;
    expect(payload.status).toBe("ok");

    const tarballs = readdirSync(bundleWorkspace).filter((entry) => entry.endsWith(".tar.gz"));
    expect(tarballs).toHaveLength(1);

    const archivePath = join(bundleWorkspace, tarballs[0] ?? "");
    expect(existsSync(archivePath)).toBe(true);

    const extractDir = join(bundleWorkspace, "extracted");
    mkdirSync(extractDir, { recursive: true });
    const extracted = await run(["tar", "-xzf", archivePath, "-C", extractDir]);
    expect(extracted.code).toBe(0);

    const extractedRoot = readdirSync(extractDir)
      .map((entry) => join(extractDir, entry))
      .find((entry) => existsSync(entry));
    expect(extractedRoot).toBeDefined();

    const root = extractedRoot ?? extractDir;
    const manifest = readFileSync(join(root, "manifest.json"), "utf8");
    const envMasked = readFileSync(join(root, "env.masked.json"), "utf8");
    const eventSample = readFileSync(join(root, "events.sample.redacted.json"), "utf8");
    const logTail = readFileSync(join(root, "log-tail.redacted.json"), "utf8");
    const bundleText = [manifest, envMasked, eventSample, logTail].join("\n");

    expect(bundleText).toContain("<masked len=");
    expect(bundleText).toContain("\"sha256\"");
    expect(bundleText).not.toContain(env.DATACORE_HTTP_API_KEY);
    expect(bundleText).not.toContain(env.DATACORE_ENCRYPTION_KEY);
    expect(bundleText).not.toContain(env.POSTGRES_PASSWORD);
    expect(bundleText).not.toContain(env.ANTHROPIC_API_KEY);
    expect(bundleText).not.toContain(env.OPENAI_API_KEY);
    expect(bundleText).not.toContain(rawTranscript);
    expect(bundleText).not.toContain(toolPayload);
    expect(bundleText).not.toContain(modelPayload);
    expect(bundleText).not.toContain(marker);
  });
});
