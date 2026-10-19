#!/usr/bin/env bun
/**
 * scripts/upgrade-proof.ts
 *
 * Verifies the adjacent-version upgrade path on the customer deployment
 * shape:
 *   1. build the immediately prior release tag into a local image
 *   2. boot that image against a fresh Postgres volume
 *   3. populate real data, including the same release-bar corpus
 *   4. swap to the current image on the same volume
 *   5. run migrations explicitly
 *   6. prove preserved data is still intact
 *   7. rerun the six-box release bar against the upgraded stack
 */

import { spawnSync } from "node:child_process";
import { LOCAL_LOOPBACK_HOST } from "@datacore/workspace-tooling/loopback";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { ROUTE_TABLE, type RouteEntry } from "../src/platform/contracts/endpoints.js";

type PackageJson = {
  version: string;
};

function pathFor(handler: string): string {
  const entry: RouteEntry | undefined = ROUTE_TABLE.find((r) => r.handler === handler);
  if (!entry) throw new Error(`Route registry has no handler named "${handler}".`);
  if (entry.match.kind === "prefix") return entry.match.prefix;
  return entry.match.path;
}

const REPO = join(import.meta.dir, "..");
const GIT_ROOT = runOrThrow("git", ["rev-parse", "--show-toplevel"], {
  cwd: REPO,
}).trim();
const pkg = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8")) as PackageJson;
const CURRENT_VERSION = pkg.version;
const PRIOR_IMAGE = process.env.DATACORE_UPGRADE_OLD_IMAGE ?? "datacore:upgrade-old";
const CURRENT_IMAGE = process.env.DATACORE_UPGRADE_NEW_IMAGE ?? "datacore:upgrade-new";
const WORKSPACE = mkdtempSync(join(REPO, ".tmp-upgrade-proof-"));
const PRIOR_SOURCE = join(WORKSPACE, "prior-source");
const COMPOSE_FILE = join(WORKSPACE, "docker-compose.yml");
const ENV_FILE = join(WORKSPACE, ".env");
const COMPOSE_PROJECT = "datacore-upgrade";
const COMPOSE_RUNNER_IMAGE =
  "docker/compose-bin@sha256:6d7c88928df9682427c7d5d0107be041e499c0f5a46760b2330274d1173faa48";
const RT_NAME = "datacore-upgrade-runtime";
const PG_NAME = "datacore-upgrade-pg";
const HOST_PORT = Number.parseInt(
  process.env.DATACORE_UPGRADE_HOST_PORT?.trim() ||
    process.env.DATACORE_HTTP_PORT?.trim() ||
    "43123",
  10,
);
const BASE_URL = `http://${LOCAL_LOOPBACK_HOST}:${HOST_PORT}`;
const API_KEY = `upgrade-api-${cryptoRandomHex(24)}`;
const ENC_KEY = `upgrade-enc-${cryptoRandomHex(24)}`;
const PG_PASSWORD = `upgrade-pg-${cryptoRandomHex(16)}`;

const HEALTH_PATH = pathFor("health");
const READY_PATH = pathFor("ready");
const ROUTE_EVENTS = pathFor("createEvent");
const ROUTE_EVENTS_READ = pathFor("listEvents");
const ROUTE_SEARCH = pathFor("searchEvents");
const ROUTE_TASKS = pathFor("startTask");

function cryptoRandomHex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function run(
  cmd: string,
  args: string[],
  options?: { cwd?: string; env?: NodeJS.ProcessEnv; input?: Buffer },
): { code: number; stderr: string; stdout: string } {
  const result = spawnSync(cmd, args, {
    cwd: options?.cwd ?? REPO,
    encoding: "utf8",
    env: {
      ...process.env,
      ...(options?.env ?? {}),
    },
    input: options?.input,
  });
  return {
    code: result.status ?? -1,
    stderr: result.stderr ?? "",
    stdout: result.stdout ?? "",
  };
}

function runOrThrow(
  cmd: string,
  args: string[],
  options?: { cwd?: string; env?: NodeJS.ProcessEnv; input?: Buffer },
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
  const result = run(command.cmd, command.args);
  if (result.code !== 0) {
    throw new Error(
      `${command.label} ${args.join(" ")} failed (exit ${result.code}):\n${result.stdout}\n${result.stderr}`,
    );
  }
  return result.stdout;
}

function previousReleaseTag(): string {
  const output = runOrThrow("git", ["tag", "--sort=version:refname"]);
  const tags = output
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^v\d+\.\d+\.\d+$/.test(line));
  const currentTag = `v${CURRENT_VERSION}`;
  const index = tags.indexOf(currentTag);
  if (index <= 0) {
    throw new Error(
      `Could not resolve a prior release tag for current version ${CURRENT_VERSION}. Tags seen: ${tags.join(", ")}`,
    );
  }
  return tags[index - 1] ?? "";
}

function exportTagSource(tag: string): void {
  mkdirSync(PRIOR_SOURCE, { recursive: true });
  runOrThrow("git", ["fetch", "--force", "origin", "tag", tag], { cwd: GIT_ROOT });
  const archive = spawnSync("git", ["archive", "--format=tar", tag], {
    cwd: GIT_ROOT,
    encoding: "buffer",
    maxBuffer: 128 * 1024 * 1024,
  });
  if ((archive.status ?? -1) !== 0 || !archive.stdout) {
    const reason = archive.error instanceof Error
      ? archive.error.message
      : archive.stderr?.toString() ?? "";
    throw new Error(`git archive ${tag} failed: ${reason}`);
  }
  runOrThrow("tar", ["-xf", "-", "-C", PRIOR_SOURCE], {
    input: archive.stdout,
  });
}

function buildWorkspaceRuntimeImage(image: string, repoRoot: string): void {
  runOrThrow("docker", [
    "build",
    "-f",
    join(repoRoot, "services", "runtime", "Dockerfile"),
    "-t",
    image,
    repoRoot,
  ]);
}

function buildRuntimeImage(
  image: string,
  runtimeSourceDir: string,
  sharedContractsDir?: string,
): void {
  const runtimeDockerfile = join(runtimeSourceDir, "Dockerfile");
  const runtimePackage = join(runtimeSourceDir, "package.json");

  if (!sharedContractsDir) {
    runOrThrow("docker", ["build", "-t", image, runtimeSourceDir]);
    return;
  }

  const buildContext = mkdtempSync(join(WORKSPACE, "runtime-build-context-"));
  mkdirSync(join(buildContext, "contracts", "event-schemas"), { recursive: true });
  mkdirSync(join(buildContext, "contracts", "http"), { recursive: true });
  copyFileSync(runtimeDockerfile, join(buildContext, "Dockerfile"));
  copyFileSync(join(runtimeSourceDir, ".dockerignore"), join(buildContext, ".dockerignore"));
  copyFileSync(runtimePackage, join(buildContext, "package.json"));
  copyFileSync(join(runtimeSourceDir, "bun.lock"), join(buildContext, "bun.lock"));
  copyFileSync(join(runtimeSourceDir, "tsconfig.json"), join(buildContext, "tsconfig.json"));
  copyFileSync(join(runtimeSourceDir, "EULA.md"), join(buildContext, "EULA.md"));
  runOrThrow("cp", ["-R", join(runtimeSourceDir, "RELEASES"), join(buildContext, "RELEASES")]);
  runOrThrow("cp", ["-R", join(runtimeSourceDir, "src"), join(buildContext, "src")]);
  runOrThrow("cp", ["-R", `${join(runtimeSourceDir, "contracts")}/.`, join(buildContext, "contracts")]);
  runOrThrow(
    "cp",
    ["-R", `${join(sharedContractsDir, "audit-events")}/.`, join(buildContext, "contracts", "event-schemas")],
  );
  copyFileSync(
    join(sharedContractsDir, "auth", "_auth.json"),
    join(buildContext, "contracts", "http", "_auth.json"),
  );
  runOrThrow("docker", ["build", "-t", image, buildContext]);
}

function buildImages(priorTag: string): void {
  console.log(`upgrade-proof: building prior image from ${priorTag}`);
  exportTagSource(priorTag);
  if (
    existsSync(join(PRIOR_SOURCE, "package.json")) &&
    existsSync(join(PRIOR_SOURCE, "bun.lock")) &&
    existsSync(join(PRIOR_SOURCE, "services", "runtime", "Dockerfile"))
  ) {
    buildWorkspaceRuntimeImage(PRIOR_IMAGE, PRIOR_SOURCE);
  } else if (existsSync(join(PRIOR_SOURCE, "Dockerfile"))) {
    buildRuntimeImage(PRIOR_IMAGE, PRIOR_SOURCE);
  } else {
    buildRuntimeImage(
      PRIOR_IMAGE,
      join(PRIOR_SOURCE, "services", "runtime"),
      join(PRIOR_SOURCE, "services", "shared", "contracts"),
    );
  }
  console.log(`upgrade-proof: building current image from working tree (${CURRENT_VERSION})`);
  buildWorkspaceRuntimeImage(CURRENT_IMAGE, GIT_ROOT);
}

function prepareWorkspace(initialImage: string): void {
  mkdirSync(WORKSPACE, { recursive: true });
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
  envFile = envFile.replace(/^DATACORE_IMAGE=.*$/m, `DATACORE_IMAGE=${initialImage}`);
  envFile += "\n";
  envFile += `DATACORE_CONTAINER_NAME=${RT_NAME}\n`;
  envFile += `POSTGRES_CONTAINER_NAME=${PG_NAME}\n`;

  writeFileSync(ENV_FILE, envFile, "utf8");
}

function replaceEnvValue(key: string, value: string): void {
  const current = readFileSync(ENV_FILE, "utf8");
  const next = current.replace(new RegExp(`^${key}=.*$`, "gm"), `${key}=${value}`);
  writeFileSync(ENV_FILE, next, "utf8");
}

async function waitForReady(): Promise<void> {
  for (let i = 0; i < 60; i += 1) {
    try {
      const [health, ready] = await Promise.all([
        fetch(`${BASE_URL}${HEALTH_PATH}`),
        fetch(`${BASE_URL}${READY_PATH}`),
      ]);
      if (health.status === 200 && ready.status === 200) {
        return;
      }
    } catch {}
    await sleep(1000);
  }
  throw new Error("Runtime did not become healthy and ready within 60s.");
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

async function seedPreservedState(taskId: string, noteMarker: string, decisionText: string): Promise<number> {
  const note = await authenticatedJson(`${BASE_URL}${ROUTE_EVENTS}`, {
    method: "POST",
    body: JSON.stringify({
      source: "upgrade-proof",
      type: "note",
      project: "upgrade-proof",
      content: noteMarker,
    }),
  });
  if (note.status !== 201 && note.status !== 200) {
    throw new Error(`Failed to append upgrade note marker: ${note.status}`);
  }

  const decision = await authenticatedJson(`${BASE_URL}${ROUTE_EVENTS}`, {
    method: "POST",
    body: JSON.stringify({
      source: "upgrade-proof",
      type: "decision",
      project: "upgrade-proof",
      content: decisionText,
    }),
  });
  if (decision.status !== 201 && decision.status !== 200) {
    throw new Error(`Failed to append upgrade decision marker: ${decision.status}`);
  }

  const task = await authenticatedJson(`${BASE_URL}${ROUTE_TASKS}`, {
    method: "POST",
    body: JSON.stringify({
      source: "upgrade-proof",
      task_id: taskId,
      summary: "prove upgrade keeps shared task state intact",
      assigned_to: "upgrade-reviewer",
      project: "upgrade-proof",
    }),
  });
  if (task.status !== 201 && task.status !== 200) {
    throw new Error(`Failed to append upgrade task: ${task.status}`);
  }

  const ready = await fetch(`${BASE_URL}${READY_PATH}`);
  const readyBody = await ready.json() as { event_count?: number };
  return readyBody.event_count ?? 0;
}

async function verifyPreservedState(
  taskId: string,
  noteMarker: string,
  decisionText: string,
  minimumEventCount: number,
): Promise<void> {
  const ready = await fetch(`${BASE_URL}${READY_PATH}`);
  const readyBody = await ready.json() as { event_count?: number; status?: string };
  if (ready.status !== 200 || readyBody.status !== "ok") {
    throw new Error(`Upgraded stack not ready: ${ready.status} ${JSON.stringify(readyBody)}`);
  }
  if ((readyBody.event_count ?? 0) < minimumEventCount) {
    throw new Error(
      `Upgraded stack lost events: before=${minimumEventCount} after=${readyBody.event_count ?? 0}`,
    );
  }

  const events = await authenticatedJson(
    `${BASE_URL}${ROUTE_EVENTS_READ}?project=upgrade-proof&source=upgrade-proof&limit=20`,
    { method: "GET" },
  );
  const eventsBody = await events.json() as { events?: Array<{ content?: string; type?: string }> };
  const contents = (eventsBody.events ?? []).map((event) => event.content ?? "");
  if (!contents.includes(noteMarker)) {
    throw new Error("Upgraded stack lost the preserved note marker.");
  }
  if (!contents.includes(decisionText)) {
    throw new Error("Upgraded stack lost the preserved decision marker.");
  }

  const search = await authenticatedJson(
    `${BASE_URL}${ROUTE_SEARCH}?project=upgrade-proof&q=${encodeURIComponent(noteMarker)}&limit=10`,
    { method: "GET" },
  );
  const searchBody = await search.json() as { results?: Array<{ content?: string }> };
  if (!(searchBody.results ?? []).some((result) => result.content === noteMarker)) {
    throw new Error("Upgraded stack could not recover the preserved marker via search.");
  }

  const tasks = await authenticatedJson(
    `${BASE_URL}${ROUTE_TASKS}?project=upgrade-proof&task_id=${encodeURIComponent(taskId)}&status=all`,
    { method: "GET" },
  );
  const tasksBody = await tasks.json() as { tasks?: Array<{ task_id?: string; status?: string; summary?: string }> };
  const task = (tasksBody.tasks ?? []).find((entry) => entry.task_id === taskId);
  if (!task) {
    throw new Error("Upgraded stack lost the preserved task.");
  }
  if (task.status !== "created") {
    throw new Error(`Preserved task changed status unexpectedly: ${JSON.stringify(task)}`);
  }
}

function runReleaseBarAgainstExistingStack(label: string): void {
  console.log(`upgrade-proof: running release-bar against ${label}`);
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
      DATACORE_RB_API_KEY: API_KEY,
      DATACORE_RB_HOST_PORT: String(HOST_PORT),
    },
  });
}

async function main(): Promise<number> {
  const priorTag = previousReleaseTag();
  const taskId = `upgrade-proof-task-${cryptoRandomHex(6)}`;
  const noteMarker = `upgrade-proof-note-${cryptoRandomHex(8)}`;
  const decisionText = `Decision: preserve event-log state across ${priorTag} -> ${CURRENT_VERSION}.`;

  cleanupArtifacts();
  buildImages(priorTag);
  prepareWorkspace(PRIOR_IMAGE);

  try {
    composeOrThrow(["up", "-d"]);
    await waitForReady();

    const preUpgradeEventCount = await seedPreservedState(taskId, noteMarker, decisionText);
    runReleaseBarAgainstExistingStack(`prior release ${priorTag}`);

    composeOrThrow(["stop", "datacore"]);
    replaceEnvValue("DATACORE_IMAGE", CURRENT_IMAGE);
    composeOrThrow(["up", "-d", "--force-recreate", "--no-deps", "datacore"]);
    await waitForReady();
    composeOrThrow(["exec", "-T", "datacore", "/app/datacore", "migrate"]);

    await verifyPreservedState(taskId, noteMarker, decisionText, preUpgradeEventCount);
    runReleaseBarAgainstExistingStack(`upgraded release ${CURRENT_VERSION}`);

    console.log(`upgrade-proof passed: ${priorTag} -> ${CURRENT_VERSION}`);
    cleanupArtifacts();
    return 0;
  } catch (error) {
    console.error("upgrade-proof failed:", error);
    return 1;
  }
}

main().then((code) => process.exit(code));
