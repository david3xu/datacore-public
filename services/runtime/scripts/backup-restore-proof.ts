#!/usr/bin/env bun
/**
 * scripts/backup-restore-proof.ts
 *
 * Executes the operator backup/restore drill on the shipped Postgres
 * path: boot the customer compose stack, write real runtime data, take
 * a pg_dump backup, restore into a fresh Postgres volume, and prove the
 * restored state through the shipped read surfaces.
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
const IMAGE = process.env.DATACORE_BR_IMAGE ?? "datacore:dev";
const CUSTOMER_WORKSPACE = mkdtempSync(join(REPO, ".tmp-backup-restore-"));
const COMPOSE_FILE = join(CUSTOMER_WORKSPACE, "docker-compose.yml");
const ENV_FILE = join(CUSTOMER_WORKSPACE, ".env");
const DUMP_FILE = join(CUSTOMER_WORKSPACE, "datacore.dump");
const COMPOSE_PROJECT = "datacore-br";
const COMPOSE_RUNNER_IMAGE =
  "docker/compose-bin@sha256:6d7c88928df9682427c7d5d0107be041e499c0f5a46760b2330274d1173faa48";
const PG_NAME = "datacore-br-pg";
const RT_NAME = "datacore-br-runtime";
const PG_PASSWORD = `br-${cryptoRandomHex(16)}`;
const API_KEY = `br-${cryptoRandomHex(32)}`;
const ENC_KEY = `br-${cryptoRandomHex(32)}`;
const HOST_PORT = Number.parseInt(
  process.env.DATACORE_BR_HOST_PORT?.trim() ||
    process.env.DATACORE_HTTP_PORT?.trim() ||
    "43123",
  10,
);
const BASE_URL = `http://${LOCAL_LOOPBACK_HOST}:${HOST_PORT}`;
const HEALTH_PATH = pathFor("health");
const READY_PATH = pathFor("ready");
const ROUTE_EVENTS = pathFor("createEvent");
const ROUTE_EVENTS_READ = pathFor("listEvents");
const ROUTE_SEARCH = pathFor("searchEvents");
const ROUTE_TASKS = pathFor("startTask");
const ROUTE_FACTS = pathFor("listFacts");
const PROOF_PROJECT = requireNonEmptyEnv("DATACORE_BR_PROJECT");

function cryptoRandomHex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function requireNonEmptyEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required.`);
  return value;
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

function runOrThrow(cmd: string, args: string[]): string {
  const result = run(cmd, args);
  if (result.code !== 0) {
    throw new Error(
      `${cmd} ${args.join(" ")} failed (exit ${result.code}):\n${result.stdout}\n${result.stderr}`,
    );
  }
  return result.stdout;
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

async function waitForPostgres(): Promise<void> {
  for (let i = 0; i < 30; i++) {
    const probe = run("docker", [
      "exec",
      PG_NAME,
      "pg_isready",
      "-h",
      LOCAL_LOOPBACK_HOST,
      "-U",
      "datacore",
      "-d",
      "datacore",
    ]);
    if (probe.code === 0) return;
    await sleep(1000);
  }
  throw new Error("Postgres did not become ready within 30s.");
}

async function authenticatedJson(url: string, init?: RequestInit): Promise<Response> {
  return fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${API_KEY}`,
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
}

async function seedData(taskId: string, marker: string, decisionSummary: string): Promise<void> {
  const note = await authenticatedJson(`${BASE_URL}${ROUTE_EVENTS}`, {
    method: "POST",
    body: JSON.stringify({
      source: "backup-restore-proof",
      project: PROOF_PROJECT,
      type: "note",
      content: marker,
    }),
  });
  if (note.status !== 201 && note.status !== 200) {
    throw new Error(`Failed to append note event: ${note.status}`);
  }

  const decision = await authenticatedJson(`${BASE_URL}${ROUTE_EVENTS}`, {
    method: "POST",
    body: JSON.stringify({
      source: "backup-restore-proof",
      project: PROOF_PROJECT,
      type: "decision",
      content: decisionSummary,
    }),
  });
  if (decision.status !== 201 && decision.status !== 200) {
    throw new Error(`Failed to append decision event: ${decision.status}`);
  }

  const task = await authenticatedJson(`${BASE_URL}${ROUTE_TASKS}`, {
    method: "POST",
    body: JSON.stringify({
      task_id: taskId,
      source: "backup-restore-proof",
      project: PROOF_PROJECT,
      summary: "prove restored task visibility",
      assigned_to: "ops-agent",
    }),
  });
  if (task.status !== 201 && task.status !== 200) {
    throw new Error(`Failed to append task_start event: ${task.status}`);
  }
}

function takeBackup(): void {
  runOrThrow("docker", [
    "exec",
    PG_NAME,
    "sh",
    "-lc",
    `pg_dump -h ${LOCAL_LOOPBACK_HOST} -U datacore -d datacore --format=custom --file /tmp/datacore.dump`,
  ]);
  runOrThrow("docker", ["cp", `${PG_NAME}:/tmp/datacore.dump`, DUMP_FILE]);
}

function restoreBackup(): void {
  runOrThrow("docker", ["cp", DUMP_FILE, `${PG_NAME}:/tmp/datacore.dump`]);
  runOrThrow("docker", [
    "exec",
    PG_NAME,
    "sh",
    "-lc",
    `pg_restore -h ${LOCAL_LOOPBACK_HOST} -U datacore -d datacore --clean --if-exists /tmp/datacore.dump`,
  ]);
}

async function verifyRestoredState(
  taskId: string,
  marker: string,
  decisionSummary: string,
): Promise<void> {
  const events = await authenticatedJson(
    `${BASE_URL}${ROUTE_EVENTS_READ}?project=${encodeURIComponent(PROOF_PROJECT)}&source=backup-restore-proof&type=note&limit=10`,
  );
  const eventsBody = await events.json() as { events?: Array<{ content?: string }> };
  if (!(eventsBody.events ?? []).some((event) => event.content?.includes(marker))) {
    throw new Error("Restored GET /api/v1/events did not contain the seeded marker.");
  }

  const search = await authenticatedJson(
    `${BASE_URL}${ROUTE_SEARCH}?project=${encodeURIComponent(PROOF_PROJECT)}&q=${encodeURIComponent(marker)}&limit=10`,
    { method: "GET" },
  );
  const searchBody = await search.json() as { results?: Array<{ content?: string }> };
  if (!(searchBody.results ?? []).some((result) => result.content?.includes(marker))) {
    throw new Error("Restored GET /api/v1/search did not contain the seeded marker.");
  }

  const tasks = await authenticatedJson(
    `${BASE_URL}${ROUTE_TASKS}?project=${encodeURIComponent(PROOF_PROJECT)}&task_id=${encodeURIComponent(taskId)}&status=all`,
    { method: "GET" },
  );
  const tasksBody = await tasks.json() as { tasks?: Array<{ task_id?: string }> };
  if (!(tasksBody.tasks ?? []).some((task) => task.task_id === taskId)) {
    throw new Error("Restored GET /api/v1/tasks did not contain the seeded task.");
  }

  const facts = await authenticatedJson(
    `${BASE_URL}${ROUTE_FACTS}?project=${encodeURIComponent(PROOF_PROJECT)}&limit=10`,
    { method: "GET" },
  );
  const factsBody = await facts.json() as { facts?: Array<{ summary?: string }> };
  if (!(factsBody.facts ?? []).some((fact) => fact.summary === decisionSummary)) {
    throw new Error("Restored GET /api/v1/facts did not contain the seeded decision fact.");
  }
}

async function main(): Promise<number> {
  const taskId = `backup-restore-${cryptoRandomHex(6)}`;
  const marker = `backup restore proof ${cryptoRandomHex(8)}`;
  const decisionSummary = `backup restore decision ${cryptoRandomHex(8)}`;

  console.log(`backup-restore-proof: image=${IMAGE}`);
  cleanupArtifacts();
  prepareCustomerWorkspace();

  try {
    composeOrThrow(["up", "-d"]);
    await waitForHealth();
    await seedData(taskId, marker, decisionSummary);
    takeBackup();

    composeOrThrow(["down", "-v"]);
    composeOrThrow(["up", "-d", "postgres"]);
    await waitForPostgres();
    restoreBackup();
    composeOrThrow(["up", "-d", "datacore"]);
    await waitForHealth();

    await verifyRestoredState(taskId, marker, decisionSummary);
    console.log("Backup/restore proof passed: data restored through events, search, tasks, and facts.");
    cleanupArtifacts();
    return 0;
  } catch (error) {
    console.error("backup-restore-proof failed:", error);
    return 1;
  }
}

process.exit(await main());
