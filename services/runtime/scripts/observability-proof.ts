#!/usr/bin/env bun
/**
 * scripts/observability-proof.ts
 *
 * Boots the customer compose stack and verifies the operator-facing
 * observability contract: /health, /ready, /metrics, and the stable
 * JSON log-line shape described in docs/operations/observability.md.
 */

import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { LOCAL_LOOPBACK_HOST } from "@datacore/workspace-tooling/loopback";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { ROUTE_TABLE, type RouteEntry } from "../src/platform/contracts/endpoints.js";

function pathFor(handler: string): string {
  const entry: RouteEntry | undefined = ROUTE_TABLE.find((r) => r.handler === handler);
  if (!entry) throw new Error(`Route registry has no handler named "${handler}".`);
  if (entry.match.kind === "prefix") return entry.match.prefix;
  return entry.match.path;
}

const REPO = join(import.meta.dir, "..");
const IMAGE = process.env.DATACORE_OBS_IMAGE ?? "datacore:dev";
const CUSTOMER_WORKSPACE = mkdtempSync(join(REPO, ".tmp-observability-"));
const COMPOSE_FILE = join(CUSTOMER_WORKSPACE, "docker-compose.yml");
const ENV_FILE = join(CUSTOMER_WORKSPACE, ".env");
const COMPOSE_PROJECT = "datacore-obs";
const COMPOSE_RUNNER_IMAGE =
  "docker/compose-bin@sha256:6d7c88928df9682427c7d5d0107be041e499c0f5a46760b2330274d1173faa48";
const PG_NAME = "datacore-obs-pg";
const RT_NAME = "datacore-obs-runtime";
const PG_PASSWORD = `obs-${cryptoRandomHex(16)}`;
const API_KEY = `obs-${cryptoRandomHex(32)}`;
const ENC_KEY = `obs-${cryptoRandomHex(32)}`;
const HOST_PORT = Number.parseInt(
  process.env.DATACORE_OBS_HOST_PORT?.trim() ||
    process.env.DATACORE_HTTP_PORT?.trim() ||
    "43123",
  10,
);
const BASE_URL = `http://${LOCAL_LOOPBACK_HOST}:${HOST_PORT}`;
const HEALTH_PATH = pathFor("health");
const READY_PATH = pathFor("ready");
const METRICS_PATH = pathFor("metrics");
const ROUTE_EVENTS = pathFor("createEvent");
const ROUTE_EVENTS_READ = pathFor("listEvents");

function cryptoRandomHex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function run(
  cmd: string,
  args: string[],
): { code: number; stdout: string; stderr: string } {
  try {
    const result = spawnSync(cmd, args, {
      cwd: REPO,
      encoding: "utf8",
      env: process.env,
    });
    return {
      code: result.status ?? -1,
      stdout: result.stdout ?? "",
      stderr: result.stderr ?? "",
    };
  } catch (error) {
    return {
      code: -1,
      stdout: "",
      stderr: (error as Error).message,
    };
  }
}

function cleanupArtifacts(): void {
  run("docker", ["rm", "-f", RT_NAME, PG_NAME]);
  run("docker", ["network", "rm", `${COMPOSE_PROJECT}_default`]);
  run("docker", ["volume", "rm", `${COMPOSE_PROJECT}_datacore-data`, `${COMPOSE_PROJECT}_postgres-data`]);
  rmSync(CUSTOMER_WORKSPACE, { force: true, recursive: true });
}

function prepareCustomerWorkspace(): void {
  mkdirSync(CUSTOMER_WORKSPACE, { recursive: true });
  copyFileSync(join(REPO, ".env.example"), ENV_FILE);
  copyFileSync(join(REPO, "deploy/compose/docker-compose.example.yml"), COMPOSE_FILE);

  let envFile = readFileSync(ENV_FILE, "utf8");
  envFile = envFile.replace(/^DATACORE_HTTP_PORT=.*$/m, `DATACORE_HTTP_PORT=${HOST_PORT}`);
  envFile = envFile.replace(
    "DATACORE_HTTP_API_KEY=change-me-generate-a-secret",
    `DATACORE_HTTP_API_KEY=${API_KEY}`,
  );
  envFile = envFile.replace(
    "DATACORE_ENCRYPTION_KEY=change-me-generate-a-secret",
    `DATACORE_ENCRYPTION_KEY=${ENC_KEY}`,
  );
  envFile = envFile.replace(
    "POSTGRES_PASSWORD=change-me-generate-a-password",
    `POSTGRES_PASSWORD=${PG_PASSWORD}`,
  );
  envFile = envFile.replace(
    "DATACORE_DATABASE_URL=postgres://datacore:change-me-generate-a-password@postgres:5432/datacore",
    `DATACORE_DATABASE_URL=postgres://datacore:${PG_PASSWORD}@postgres:5432/datacore`,
  );
  envFile += `\nDATACORE_IMAGE=${IMAGE}\n`;
  envFile += `DATACORE_CONTAINER_NAME=${RT_NAME}\n`;
  envFile += `POSTGRES_CONTAINER_NAME=${PG_NAME}\n`;
  writeFileSync(ENV_FILE, envFile);
}

function composeCommand(args: string[]): { cmd: string; args: string[]; label: string } {
  if (run("docker", ["compose", "version"]).code === 0) {
    return {
      cmd: "docker",
      args: [
        "compose",
        "-p",
        COMPOSE_PROJECT,
        "--env-file",
        ENV_FILE,
        "-f",
        COMPOSE_FILE,
        ...args,
      ],
      label: "docker compose",
    };
  }
  if (run("docker-compose", ["version"]).code === 0) {
    return {
      cmd: "docker-compose",
      args: [
        "-p",
        COMPOSE_PROJECT,
        "--env-file",
        ENV_FILE,
        "-f",
        COMPOSE_FILE,
        ...args,
      ],
      label: "docker-compose",
    };
  }
  return {
    cmd: "docker",
    args: [
      "run",
      "--rm",
      "--entrypoint",
      "/docker-compose",
      "-v",
      "/var/run/docker.sock:/var/run/docker.sock",
      "-v",
      `${CUSTOMER_WORKSPACE}:/workspace`,
      "-w",
      "/workspace",
      COMPOSE_RUNNER_IMAGE,
      "-p",
      COMPOSE_PROJECT,
      "--env-file",
      ".env",
      "-f",
      "docker-compose.yml",
      ...args,
    ],
    label: `${COMPOSE_RUNNER_IMAGE} (containerized compose)`,
  };
}

function composeOrThrow(args: string[]): string {
  const command = composeCommand(args);
  const result = run(command.cmd, command.args);
  if (result.code !== 0) {
    throw new Error(
      `${command.label} ${args.join(" ")} failed (exit ${result.code}):\n${result.stdout}\n${result.stderr}`,
    );
  }
  return result.stdout;
}

async function waitForHealth(): Promise<void> {
  for (let i = 0; i < 60; i++) {
    try {
      const health = await fetch(`${BASE_URL}${HEALTH_PATH}`);
      const ready = await fetch(`${BASE_URL}${READY_PATH}`);
      if (health.status === 200 && ready.status === 200) return;
    } catch {}
    await sleep(1000);
  }
  throw new Error("Runtime did not become healthy and ready within 60s.");
}

async function authenticatedRequest(url: string, init?: RequestInit): Promise<Response> {
  return fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${API_KEY}`,
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
}

function assertExactKeys(payload: Record<string, unknown>, expected: readonly string[], label: string): void {
  const actual = Object.keys(payload).sort();
  const wanted = [...expected].sort();
  if (JSON.stringify(actual) !== JSON.stringify(wanted)) {
    throw new Error(`${label} keys mismatch: actual=${actual.join(",")} expected=${wanted.join(",")}`);
  }
}

function parseJsonLogLines(raw: string): Array<Record<string, unknown>> {
  return raw
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("{") && line.endsWith("}"))
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

function assertFlatLogShape(line: Record<string, unknown>, label: string): void {
  for (const [key, value] of Object.entries(line)) {
    if (value !== null && typeof value === "object") {
      throw new Error(`${label} field ${key} is nested; expected flat JSON log fields.`);
    }
  }
}

async function main(): Promise<number> {
  console.log(`observability-proof: image=${IMAGE}`);
  cleanupArtifacts();
  prepareCustomerWorkspace();

  try {
    composeOrThrow(["up", "-d"]);
    await waitForHealth();

    await authenticatedRequest(`${BASE_URL}${ROUTE_EVENTS}`, {
      method: "POST",
      body: JSON.stringify({
        source: "observability-proof",
        type: "note",
        content: `observability marker ${cryptoRandomHex(8)}`,
      }),
    });

    await authenticatedRequest(`${BASE_URL}${ROUTE_EVENTS_READ}?limit=abc`, {
      method: "GET",
    });

    const health = await fetch(`${BASE_URL}${HEALTH_PATH}`);
    const healthBody = await health.json() as Record<string, unknown>;
    if (health.status !== 200 || healthBody.status !== "ok") {
      throw new Error(`/health failed: ${health.status} ${JSON.stringify(healthBody)}`);
    }
    assertExactKeys(healthBody, ["service", "status", "version"], "/health");

    const ready = await fetch(`${BASE_URL}${READY_PATH}`);
    const readyBody = await ready.json() as Record<string, unknown>;
    if (ready.status !== 200 || readyBody.status !== "ok") {
      throw new Error(`/ready failed: ${ready.status} ${JSON.stringify(readyBody)}`);
    }
    assertExactKeys(
      readyBody,
      [
        "status",
        "storage",
        "search",
        "service",
        "version",
        "uptime_seconds",
        "schema_version",
        "event_count",
        "projected_fact_count",
      ],
      "/ready",
    );

    const metrics = await fetch(`${BASE_URL}${METRICS_PATH}`);
    const metricsBody = await metrics.text();
    const requiredMetrics = [
      "datacore_uptime_seconds",
      "datacore_schema_version",
      "datacore_events_total",
      "datacore_projected_facts_total",
      "datacore_storage_up",
      "datacore_search_up",
    ];
    for (const metric of requiredMetrics) {
      if (!metricsBody.includes(metric)) {
        throw new Error(`/metrics missing required metric ${metric}`);
      }
    }

    const logs = run("docker", ["logs", RT_NAME]);
    const lines = parseJsonLogLines(logs.stdout + logs.stderr);
    const runtimeStarted = lines.find((line) => line.msg === "runtime_started");
    const requestFailed = lines.find((line) => line.msg === "http_request_failed");
    if (!runtimeStarted) {
      throw new Error("runtime_started log line not found.");
    }
    if (!requestFailed) {
      throw new Error("http_request_failed log line not found.");
    }

    assertFlatLogShape(runtimeStarted, "runtime_started");
    assertFlatLogShape(requestFailed, "http_request_failed");
    for (const [label, line] of [["runtime_started", runtimeStarted], ["http_request_failed", requestFailed]] as const) {
      if (typeof line.ts !== "string" || typeof line.level !== "string" || typeof line.msg !== "string") {
        throw new Error(`${label} is missing ts/level/msg string fields.`);
      }
    }

    console.log("Observability proof passed: /health, /ready, /metrics, and JSON log shape verified.");
    cleanupArtifacts();
    return 0;
  } catch (error) {
    console.error("observability-proof failed:", error);
    return 1;
  }
}

process.exit(await main());
