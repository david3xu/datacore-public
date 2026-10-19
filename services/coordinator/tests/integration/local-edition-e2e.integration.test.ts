/**
 * Local-edition E2E test scaffolding.
 *
 * Exercises the canonical Datacore workflow against a real running stack:
 *   human (this test) → Runtime (real container)
 *                     → Coordinator (real container)
 *                     → host-worker bridge (real process)
 *                     → codex worker (real CLI)
 *                     → file on disk
 *                     → task_complete event in Runtime
 *
 * This test is a "starter" per DCP-USER-READINESS-8 — it is designed to:
 *   - skip cleanly when the running stack is absent (CI without Docker, dev
 *     machines that don't have the local-edition booted)
 *   - skip cleanly when codex CLI is absent on PATH
 *   - fail loudly when the stack IS up but the canonical loop is broken
 *   - pass when the stack is healthy and the loop closes
 *
 * The test does NOT spin up the stack itself. Bringing the stack up is an
 * operator action (start-datacore-local.sh). This test verifies the
 * already-running stack works.
 *
 * Test plan (when preconditions hold):
 *   1. Read ports + tokens from a known env source (process.env, then a
 *      sibling .env path). Never hardcode.
 *   2. Probe Runtime /health — skip if not 200.
 *   3. Probe `codex --version` on PATH — skip if absent.
 *   4. Construct a RuntimeClient with the operator token.
 *   5. start_task with a unique project + assigned_to that maps to a real
 *      executor profile.
 *   6. Poll Runtime for a task_complete event matching the task_id, with
 *      a hard deadline (default 60s, override via env).
 *   7. Assert the expected file appeared on disk and was removed by cleanup.
 *
 * Per DCP-USER-READINESS-4: the merged executor profile file must be
 * loaded by the running Coordinator for codex-worker@* targets to work. If the
 * running Coordinator is on the older quickstart-only profile, this test
 * will fail-loudly with a RouteNotFoundError from the Coordinator, which
 * is the correct signal — the bundle needs to be rebuilt.
 *
 * Per ADR 0019 (proposed): when that ADR ships, this test must pass an
 * explicit project to start_task. The test already does so (see step 5).
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { unlink } from "node:fs/promises";
import { join, resolve } from "node:path";

// Resolved relative to import.meta.dir so the test works regardless of cwd.
// No hardcoded absolute paths.
const REPO_ROOT = resolve(import.meta.dir, "../../../..");
const ENV_FILE = resolve(REPO_ROOT, ".env");

interface E2EConfig {
  readonly httpPort: number;
  readonly apiKey: string;
}

/**
 * Read a single env-file's KEY=VALUE pairs. Returns undefined values for
 * keys that aren't present, rather than throwing — the caller decides
 * whether to skip.
 */
function readEnvFile(path: string): Record<string, string> {
  if (!existsSync(path)) {
    return {};
  }
  const text = readFileSync(path, "utf8");
  const out: Record<string, string> = {};
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (line === "" || line.startsWith("#")) {
      continue;
    }
    const eq = line.indexOf("=");
    if (eq < 0) {
      continue;
    }
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim();
    if (key !== "" && value !== "") {
      out[key] = value;
    }
  }
  return out;
}

/**
 * Resolve config from process.env first (for CI overrides), falling back
 * to the repo .env file. Returns undefined if either required field is
 * missing — the test skips in that case.
 */
function resolveConfig(): E2EConfig | undefined {
  const fileEnv = readEnvFile(ENV_FILE);

  const portRaw = process.env.DATACORE_HTTP_PORT ?? fileEnv.DATACORE_HTTP_PORT;
  const apiKey = process.env.DATACORE_HTTP_API_KEY ?? fileEnv.DATACORE_HTTP_API_KEY;

  if (!portRaw || !apiKey) {
    return undefined;
  }

  const httpPort = Number.parseInt(portRaw, 10);
  if (!Number.isFinite(httpPort) || httpPort <= 0) {
    return undefined;
  }

  return { httpPort, apiKey };
}

async function probeRuntimeHealth(config: E2EConfig): Promise<boolean> {
  try {
    const response = await fetch(`http://127.0.0.1:${config.httpPort}/health`, {
      headers: { Authorization: `Bearer ${config.apiKey}` },
      signal: AbortSignal.timeout(2000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

async function probeCodexCli(): Promise<boolean> {
  try {
    const result = Bun.spawnSync({
      cmd: ["codex", "--version"],
      stdout: "pipe",
      stderr: "pipe",
      timeout: 2000,
    });
    return result.exitCode === 0;
  } catch {
    return false;
  }
}

interface PreconditionState {
  readonly config: E2EConfig | undefined;
  readonly runtimeHealthy: boolean;
  readonly codexAvailable: boolean;
}

let preconditions: PreconditionState | undefined;

async function loadPreconditions(): Promise<PreconditionState> {
  if (preconditions) {
    return preconditions;
  }
  const config = resolveConfig();
  if (!config) {
    preconditions = { config: undefined, runtimeHealthy: false, codexAvailable: false };
    return preconditions;
  }
  const runtimeHealthy = await probeRuntimeHealth(config);
  const codexAvailable = await probeCodexCli();
  preconditions = { config, runtimeHealthy, codexAvailable };
  return preconditions;
}

// Evaluated once at load so the real-stack test is declared skipped when its
// preconditions are absent. It used to return early from inside the test body,
// which Bun counted as a pass (Stage 0b.6: "passes green when the stack is
// absent"). Set DATACORE_LOCAL_EDITION_E2E_REQUIRED=1 on a lane that is meant
// to have the stack, to turn missing preconditions into a failure.
const initialPreconditions = await loadPreconditions();
const stackReady = Boolean(
  initialPreconditions.config && initialPreconditions.runtimeHealthy && initialPreconditions.codexAvailable,
);
const stackRequired = process.env.DATACORE_LOCAL_EDITION_E2E_REQUIRED === "1";

describe("local-edition E2E (real stack)", () => {
  beforeAll(async () => {
    const state = await loadPreconditions();
    if (!state.config) {
      console.log(
        "[local-edition-e2e] SKIP: no DATACORE_HTTP_PORT + DATACORE_HTTP_API_KEY in env or .env file",
      );
      return;
    }
    if (!state.runtimeHealthy) {
      console.log(
        `[local-edition-e2e] SKIP: Runtime at 127.0.0.1:${state.config.httpPort} did not respond to /health`,
      );
      return;
    }
    if (!state.codexAvailable) {
      console.log(
        "[local-edition-e2e] SKIP: codex CLI not on PATH; canonical loop requires real codex",
      );
      return;
    }
    console.log("[local-edition-e2e] preconditions met; running real-stack test");
  });

  test("preconditions report cleanly", async () => {
    const state = await loadPreconditions();
    expect(state).toBeDefined();
    expect(typeof state.runtimeHealthy).toBe("boolean");
    expect(typeof state.codexAvailable).toBe("boolean");
    if (stackRequired) {
      // On a lane that is meant to have the stack, absence is a failure, not a skip.
      expect({
        codexAvailable: state.codexAvailable,
        configured: Boolean(state.config),
        runtimeHealthy: state.runtimeHealthy,
      }).toEqual({ codexAvailable: true, configured: true, runtimeHealthy: true });
    }
  });

  test.skipIf(!stackReady)("canonical workflow closes end-to-end", async () => {
    const state = await loadPreconditions();
    if (!state.config) {
      throw new Error("local-edition E2E ran without a resolved Runtime config");
    }

    const { config } = state;

    // Generate fully unique fixture identifiers so a fresh test run never
    // collides with a previous run's leftover state. No hardcoded names.
    const project = `e2e-test-${randomUUID().slice(0, 8)}`;
    const taskId = `e2e-task-${randomUUID().slice(0, 8)}`;
    const outputFile = join("/tmp", `e2e-${randomUUID().slice(0, 8)}.txt`);
    const expectedContent = `e2e-marker-${randomUUID().slice(0, 8)}`;

    const baseUrl = `http://127.0.0.1:${config.httpPort}`;
    const headers = {
      Authorization: `Bearer ${config.apiKey}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    };

    // 1. Emit task_start.
    // Per ADR 0019 we pass project explicitly. The assigned_to chooses a
    // codex profile; the merged executor file shipped per DCP-USER-READINESS-4
    // must be the active config in the running Coordinator for this to
    // route. If it isn't, the loop will not close and this test will time
    // out — which is the correct signal.
    const startResponse = await fetch(`${baseUrl}/api/v1/events`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        type: "task_start",
        source: "local-edition-e2e",
        project,
        content: `write the literal string '${expectedContent}' to ${outputFile}`,
        context: {
          task_id: taskId,
          assigned_to: "codex-worker@gpt-6-luna",
          task_type: "codex_dispatch",
          acceptance: `${outputFile} contains '${expectedContent}'`,
        },
      }),
      signal: AbortSignal.timeout(5000),
    });

    expect(startResponse.ok).toBe(true);

    // 2. Poll for task_complete event with a hard deadline.
    const deadlineMs = Number.parseInt(
      process.env.DATACORE_E2E_DEADLINE_MS ?? "60000",
      10,
    );
    const pollIntervalMs = 2000;
    const startedAt = Date.now();
    let completed = false;

    while (Date.now() - startedAt < deadlineMs) {
      const taskResponse = await fetch(
        `${baseUrl}/api/v1/tasks?project=${encodeURIComponent(project)}&task_id=${encodeURIComponent(taskId)}`,
        { headers, signal: AbortSignal.timeout(5000) },
      );
      if (taskResponse.ok) {
        const body = (await taskResponse.json()) as { tasks?: Array<{ status?: string }> };
        const taskRow = body.tasks?.[0];
        if (taskRow?.status === "completed") {
          completed = true;
          break;
        }
        if (taskRow?.status === "failed" || taskRow?.status === "blocked") {
          // Fail-loud: the loop ran but the worker reported failure.
          throw new Error(
            `task ${taskId} terminated with status ${taskRow.status} before deadline`,
          );
        }
      }
      await new Promise((r) => setTimeout(r, pollIntervalMs));
    }

    if (!completed) {
      throw new Error(
        `task ${taskId} did not reach status=completed within ${deadlineMs}ms — the canonical loop did not close`,
      );
    }

    // 3. Assert the file landed on disk with the expected content.
    expect(existsSync(outputFile)).toBe(true);
    const onDisk = readFileSync(outputFile, "utf8");
    expect(onDisk).toContain(expectedContent);

    // Cleanup. Best-effort; failure here doesn't fail the test.
    try {
      await unlink(outputFile);
    } catch {
      // ignore
    }
  });

  afterAll(() => {
    // Reset module-level precondition cache so reruns observe fresh state.
    preconditions = undefined;
  });
});
