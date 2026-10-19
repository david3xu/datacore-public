#!/usr/bin/env bun

import { spawnSync } from "node:child_process";
import { LOCAL_LOOPBACK_HOST } from "@datacore/workspace-tooling/loopback";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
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
const IMAGE = process.env.DATACORE_ROTATE_IMAGE ?? "datacore:dev";
const WORKSPACE = mkdtempSync(join(REPO, ".tmp-rotate-proof-"));
const COMPOSE_FILE = join(WORKSPACE, "docker-compose.yml");
const ENV_FILE = join(WORKSPACE, ".env");
const COMPOSE_PROJECT = "datacore-rotate";
const COMPOSE_RUNNER_IMAGE =
  "docker/compose-bin@sha256:6d7c88928df9682427c7d5d0107be041e499c0f5a46760b2330274d1173faa48";
const PG_NAME = "datacore-rotate-pg";
const RT_NAME = "datacore-rotate-runtime";
const HOST_PORT = 43123;
const BASE_URL = `http://${LOCAL_LOOPBACK_HOST}:${HOST_PORT}`;
const DOWNTIME_BOUND_MS = 45_000;
const HEALTH_PATH = pathFor("health");
const READY_PATH = pathFor("ready");
const ROUTE_EVENTS = pathFor("createEvent");
const ROUTE_EVENTS_READ = pathFor("listEvents");
const ROUTE_SEARCH = pathFor("searchEvents");
const ROUTE_TASKS = pathFor("startTask");

let currentApiKey = `rotate-api-${cryptoRandomHex(24)}`;
const initialEncryptionKey = `rotate-enc-${cryptoRandomHex(24)}`;
const initialPgPassword = `rotate-pg-${cryptoRandomHex(16)}`;
const preservedProject = "rotate-proof";
const preservedSource = "rotate-proof";
const preservedMarker = `rotate-proof-marker-${cryptoRandomHex(8)}`;
const preservedTaskId = `rotate-proof-task-${cryptoRandomHex(6)}`;

function cryptoRandomHex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function run(
  cmd: string,
  args: string[],
  options?: { cwd?: string; env?: Record<string, string> },
): { code: number; stdout: string; stderr: string } {
  const result = spawnSync(cmd, args, {
    cwd: options?.cwd ?? REPO,
    encoding: "utf8",
    env: {
      ...process.env,
      ...(options?.env ?? {}),
    },
  });
  return {
    code: result.status ?? -1,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

function runOrThrow(
  cmd: string,
  args: string[],
  options?: { cwd?: string; env?: Record<string, string> },
): string {
  const result = run(cmd, args, options);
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
  rmSync(WORKSPACE, { force: true, recursive: true });
}

function prepareWorkspace(): void {
  mkdirSync(WORKSPACE, { recursive: true });
  copyFileSync(join(REPO, ".env.example"), ENV_FILE);
  copyFileSync(join(REPO, "deploy/compose/docker-compose.example.yml"), COMPOSE_FILE);

  let envFile = readFileSync(ENV_FILE, "utf8");
  envFile = envFile.replace(/^DATACORE_IMAGE=.*$/m, `DATACORE_IMAGE=${IMAGE}`);
  envFile = envFile.replace(
    "DATACORE_HTTP_API_KEY=change-me-generate-a-secret",
    `DATACORE_HTTP_API_KEY=${currentApiKey}`,
  );
  envFile = envFile.replace(
    "DATACORE_ENCRYPTION_KEY=change-me-generate-a-secret",
    `DATACORE_ENCRYPTION_KEY=${initialEncryptionKey}`,
  );
  envFile = envFile.replace(
    "POSTGRES_PASSWORD=change-me-generate-a-password",
    `POSTGRES_PASSWORD=${initialPgPassword}`,
  );
  envFile = envFile.replace(
    "DATACORE_DATABASE_URL=postgres://datacore:change-me-generate-a-password@postgres:5432/datacore",
    `DATACORE_DATABASE_URL=postgres://datacore:${initialPgPassword}@postgres:5432/datacore`,
  );
  envFile += "\n";
  envFile += `DATACORE_CONTAINER_NAME=${RT_NAME}\n`;
  envFile += `POSTGRES_CONTAINER_NAME=${PG_NAME}\n`;
  writeFileSync(ENV_FILE, envFile, "utf8");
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
      `${WORKSPACE}:/workspace`,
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
  return runOrThrow(command.cmd, command.args);
}

function readEnvValue(key: string): string {
  const line = readFileSync(ENV_FILE, "utf8")
    .split("\n")
    .find((entry) => entry.startsWith(`${key}=`));
  if (!line) {
    throw new Error(`Missing ${key} in ${ENV_FILE}.`);
  }
  return line.slice(`${key}=`.length);
}

async function waitForReady(timeoutMs: number): Promise<number> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const [health, ready] = await Promise.all([
        fetch(`${BASE_URL}${HEALTH_PATH}`),
        fetch(`${BASE_URL}${READY_PATH}`),
      ]);
      if (health.status === 200 && ready.status === 200) {
        return Date.now() - started;
      }
    } catch {
      // keep polling
    }
    await sleep(1000);
  }
  throw new Error(`Runtime did not become healthy and ready within ${timeoutMs}ms.`);
}

async function authenticatedJson(
  path: string,
  init?: RequestInit,
  apiKey = currentApiKey,
): Promise<Response> {
  return fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
}

function parseJson(stdout: string): Record<string, unknown> {
  return JSON.parse(stdout) as Record<string, unknown>;
}

function runRotateKey(
  key: "DATACORE_ENCRYPTION_KEY" | "DATACORE_HTTP_API_KEY" | "POSTGRES_PASSWORD",
): { readonly databaseUrlUpdated: boolean; readonly newValue: string } {
  const result = run("docker", [
    "run",
    "--rm",
    "-v",
    `${WORKSPACE}:/workspace`,
    IMAGE,
    "rotate-key",
    "--key",
    key,
    "--env-file",
    "/workspace/.env",
  ]);
  if (result.code !== 0) {
    throw new Error(`rotate-key ${key} failed:\n${result.stdout}\n${result.stderr}`);
  }
  const payload = parseJson(result.stdout);
  const envValue = readEnvValue(key);
  return {
    databaseUrlUpdated: payload.database_url_updated === true,
    newValue: envValue,
  };
}

async function seedPreservedState(): Promise<void> {
  const note = await authenticatedJson(ROUTE_EVENTS, {
    method: "POST",
    body: JSON.stringify({
      content: preservedMarker,
      project: preservedProject,
      source: preservedSource,
      type: "note",
    }),
  });
  if (note.status !== 201 && note.status !== 200) {
    throw new Error(`Failed to create preserved note: ${note.status}`);
  }

  const task = await authenticatedJson(ROUTE_TASKS, {
    method: "POST",
    body: JSON.stringify({
      task_id: preservedTaskId,
      project: preservedProject,
      source: preservedSource,
      summary: "prove shared task state survives controlled restart credential rotation",
      assigned_to: "rotate-proof-reviewer",
    }),
  });
  if (task.status !== 201 && task.status !== 200) {
    throw new Error(`Failed to create preserved task: ${task.status}`);
  }
}

async function assertPreservedState(
  label: string,
  apiKey = currentApiKey,
): Promise<void> {
  const search = await authenticatedJson(
    `${ROUTE_SEARCH}?project=${encodeURIComponent(preservedProject)}&q=${encodeURIComponent(preservedMarker)}&limit=10`,
    { method: "GET" },
    apiKey,
  );
  if (search.status !== 200) {
    throw new Error(`${label}: search failed with ${search.status}`);
  }
  const searchBody = await search.json() as { results?: Array<{ content?: string }> };
  if (!(searchBody.results ?? []).some((result) => result.content === preservedMarker)) {
    throw new Error(`${label}: preserved note marker missing from search results.`);
  }

  const events = await authenticatedJson(
    `${ROUTE_EVENTS_READ}?project=${encodeURIComponent(preservedProject)}&source=${encodeURIComponent(preservedSource)}&limit=20`,
    { method: "GET" },
    apiKey,
  );
  if (events.status !== 200) {
    throw new Error(`${label}: event read failed with ${events.status}`);
  }
  const eventsBody = await events.json() as { events?: Array<{ content?: string }> };
  if (!(eventsBody.events ?? []).some((event) => event.content === preservedMarker)) {
    throw new Error(`${label}: preserved note marker missing from event readback.`);
  }

  const tasks = await authenticatedJson(
    `${ROUTE_TASKS}?project=${encodeURIComponent(preservedProject)}&task_id=${encodeURIComponent(preservedTaskId)}&status=all`,
    { method: "GET" },
    apiKey,
  );
  if (tasks.status !== 200) {
    throw new Error(`${label}: task read failed with ${tasks.status}`);
  }
  const tasksBody = await tasks.json() as { tasks?: Array<{ summary?: string; task_id?: string }> };
  const task = (tasksBody.tasks ?? []).find((entry) => entry.task_id === preservedTaskId);
  if (!task || task.summary !== "prove shared task state survives controlled restart credential rotation") {
    throw new Error(`${label}: preserved task state missing after rotation.`);
  }
}

async function assertWritePath(label: string): Promise<void> {
  const marker = `${label}-${cryptoRandomHex(4)}`;
  const append = await authenticatedJson(ROUTE_EVENTS, {
    method: "POST",
    body: JSON.stringify({
      content: marker,
      project: preservedProject,
      source: preservedSource,
      type: "note",
    }),
  });
  if (append.status !== 201 && append.status !== 200) {
    throw new Error(`${label}: append failed with ${append.status}`);
  }
}

function alterPostgresPassword(newPassword: string): void {
  runOrThrow("docker", [
    "exec",
    PG_NAME,
    "psql",
    "-U",
    "datacore",
    "-d",
    "datacore",
    "-c",
    `ALTER USER datacore WITH PASSWORD '${newPassword}'`,
  ]);
}

async function restartRuntime(): Promise<number> {
  composeOrThrow(["stop", "datacore"]);
  composeOrThrow(["up", "-d", "datacore"]);
  return waitForReady(DOWNTIME_BOUND_MS);
}

async function rotateHttpApiKey(): Promise<void> {
  const oldApiKey = currentApiKey;
  const result = runRotateKey("DATACORE_HTTP_API_KEY");
  if (result.databaseUrlUpdated) {
    throw new Error("HTTP API key rotation unexpectedly reported database_url_updated=true.");
  }

  currentApiKey = result.newValue;
  const downtimeMs = await restartRuntime();
  if (downtimeMs > DOWNTIME_BOUND_MS) {
    throw new Error(`HTTP API key rotation exceeded downtime bound: ${downtimeMs}ms.`);
  }

  const oldKeyRead = await authenticatedJson(`${ROUTE_EVENTS_READ}?limit=1`, { method: "GET" }, oldApiKey);
  if (oldKeyRead.status !== 401) {
    throw new Error(`Old HTTP API key still authorized after rotation: ${oldKeyRead.status}`);
  }

  await assertPreservedState("http_api_key");
  await assertWritePath("http_api_key");
}

async function rotateEncryptionKey(): Promise<void> {
  const result = runRotateKey("DATACORE_ENCRYPTION_KEY");
  if (result.databaseUrlUpdated) {
    throw new Error("Encryption key rotation unexpectedly reported database_url_updated=true.");
  }

  const downtimeMs = await restartRuntime();
  if (downtimeMs > DOWNTIME_BOUND_MS) {
    throw new Error(`Encryption key rotation exceeded downtime bound: ${downtimeMs}ms.`);
  }

  await assertPreservedState("encryption_key_reserved");
  await assertWritePath("encryption_key_reserved");
}

async function rotatePostgresPassword(): Promise<void> {
  const result = runRotateKey("POSTGRES_PASSWORD");
  if (!result.databaseUrlUpdated) {
    throw new Error("Postgres password rotation did not update DATACORE_DATABASE_URL.");
  }

  alterPostgresPassword(result.newValue);
  const downtimeMs = await restartRuntime();
  if (downtimeMs > DOWNTIME_BOUND_MS) {
    throw new Error(`Postgres password rotation exceeded downtime bound: ${downtimeMs}ms.`);
  }

  await assertPreservedState("postgres_password");
  await assertWritePath("postgres_password");
}

function runReleaseBarAgainstExistingStack(): void {
  runOrThrow("bun", ["run", "scripts/release-bar.ts"], {
    env: {
      DATACORE_RB_EXTERNAL_STACK: "1",
      DATACORE_RB_PRESERVE_ARTIFACTS: "1",
      DATACORE_RB_WORKSPACE: WORKSPACE,
      DATACORE_RB_COMPOSE_FILE: COMPOSE_FILE,
      DATACORE_RB_ENV_FILE: ENV_FILE,
      DATACORE_RB_COMPOSE_PROJECT: COMPOSE_PROJECT,
      DATACORE_RB_RUNTIME_CONTAINER: RT_NAME,
      DATACORE_RB_POSTGRES_CONTAINER: PG_NAME,
      DATACORE_RB_API_KEY: currentApiKey,
      DATACORE_RB_HOST_PORT: String(HOST_PORT),
    },
  });
}

async function main(): Promise<number> {
  console.log(`rotate-proof: image=${IMAGE}`);
  cleanupArtifacts();
  prepareWorkspace();

  try {
    composeOrThrow(["up", "-d"]);
    await waitForReady(60_000);

    runReleaseBarAgainstExistingStack();
    await seedPreservedState();
    await assertPreservedState("baseline");

    await rotateHttpApiKey();
    await rotateEncryptionKey();
    await rotatePostgresPassword();

    runReleaseBarAgainstExistingStack();

    console.log(`rotate-proof passed: all three credentials rotated with runtime recovery under ${DOWNTIME_BOUND_MS / 1000}s.`);
    cleanupArtifacts();
    return 0;
  } catch (error) {
    console.error("rotate-proof failed:", error);
    return 1;
  }
}

main().then((code) => process.exit(code));
