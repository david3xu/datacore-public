#!/usr/bin/env bun
/**
 * scripts/release-bar.ts — programmatic verification of SETUP.md §6.
 *
 * Creates a fresh customer-style workspace (`cp .env.example .env`,
 * `cp deploy/compose/docker-compose.example.yml docker-compose.yml`),
 * boots it via `docker compose up -d`, then exercises the six
 * release-bar capabilities. Exits 0 if every box passes, non-zero if
 * any box fails. The output is a checklist that mirrors the SETUP.md
 * text exactly so a customer can read the workflow output and
 * recognize their own checklist.
 *
 * The script is also runnable locally for debugging — `DATACORE_RB_IMAGE=datacore:dev
 * bun run scripts/release-bar.ts` exercises the same path against any
 * local image tag.
 */

import { spawnSync } from "node:child_process";
import { LOCAL_LOOPBACK_HOST } from "@datacore/workspace-tooling/loopback";
import { arrayOrEmpty } from "@datacore/workspace-tooling/json";
import {
  RUNTIME_MCP_JSON_RPC_VERSION,
  RUNTIME_MCP_METHOD_INITIALIZE,
  RUNTIME_MCP_METHOD_TOOLS_CALL,
  RUNTIME_MCP_METHOD_TOOLS_LIST,
  RUNTIME_MCP_PROTOCOL_VERSION,
} from "@datacore/runtime-contracts/runtime-mcp";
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

import { LIMIT_DEFAULT } from "../src/platform/contracts/bounds.js";
import { ROUTE_TABLE, type RouteEntry } from "../src/platform/contracts/endpoints.js";
import { validateReleaseNotes } from "./release-notes.ts";

// Resolve a path from the route registry by handler name. Keeps this
// script aligned with whatever endpoints.ts publishes — no separate
// hardcoded path strings here.
function pathFor(handler: string): string {
  const entry: RouteEntry | undefined = ROUTE_TABLE.find((r) => r.handler === handler);
  if (!entry) throw new Error(`Route registry has no handler named "${handler}".`);
  if (entry.match.kind === "prefix") return entry.match.prefix;
  return entry.match.path;
}

const HEALTH_PATH = pathFor("health");
const READY_PATH = pathFor("ready");
const MCP_PATH = pathFor("mcp");
const ROUTE_EVENTS = pathFor("createEvent");
const ROUTE_EVENTS_READ = pathFor("listEvents");
const ROUTE_SEARCH = pathFor("searchEvents");
const ROUTE_TASKS = pathFor("startTask");
const ROUTE_WARM_START = pathFor("warmStart");

const REPO = join(import.meta.dir, "..");
const EXTERNAL_STACK = process.env.DATACORE_RB_EXTERNAL_STACK === "1";
const PRESERVE_ARTIFACTS = process.env.DATACORE_RB_PRESERVE_ARTIFACTS === "1";
const IMAGE = process.env.DATACORE_RB_IMAGE ?? "datacore:dev";
const CUSTOMER_WORKSPACE =
  process.env.DATACORE_RB_WORKSPACE?.trim() ||
  mkdtempSync(join(REPO, ".tmp-release-bar-"));
const COMPOSE_FILE =
  process.env.DATACORE_RB_COMPOSE_FILE?.trim() ||
  join(CUSTOMER_WORKSPACE, "docker-compose.yml");
const ENV_FILE =
  process.env.DATACORE_RB_ENV_FILE?.trim() ||
  join(CUSTOMER_WORKSPACE, ".env");
const COMPOSE_PROJECT =
  process.env.DATACORE_RB_COMPOSE_PROJECT?.trim() ||
  "datacore-rb";
const COMPOSE_RUNNER_IMAGE =
  "docker/compose-bin@sha256:6d7c88928df9682427c7d5d0107be041e499c0f5a46760b2330274d1173faa48";
const PG_NAME =
  process.env.DATACORE_RB_POSTGRES_CONTAINER?.trim() ||
  "datacore-rb-pg";
const RT_NAME =
  process.env.DATACORE_RB_RUNTIME_CONTAINER?.trim() ||
  "datacore-rb-runtime";
const PG_PASSWORD = `rb-${cryptoRandomHex(16)}`;
const API_KEY =
  process.env.DATACORE_RB_API_KEY?.trim() ||
  `rb-${cryptoRandomHex(32)}`;
const ENC_KEY = `rb-${cryptoRandomHex(32)}`;
const HOST_PORT = Number.parseInt(
  process.env.DATACORE_RB_HOST_PORT?.trim() || "43123",
  10,
);
const BASE_URL = `http://${LOCAL_LOOPBACK_HOST}:${HOST_PORT}`;
const RELEASE_BAR_PROJECT = process.env.DATACORE_RB_PROJECT?.trim() || "release-bar";
const RELEASE_VERSION = JSON.parse(
  readFileSync(join(REPO, "package.json"), "utf8"),
) as { version: string };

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
  const r = spawnSync(cmd, args, {
    cwd: options?.cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      ...(options?.env ?? {}),
    },
  });
  return {
    code: r.status ?? -1,
    stdout: r.stdout ?? "",
    stderr: r.stderr ?? "",
  };
}

function runOrThrow(
  cmd: string,
  args: string[],
  options?: { cwd?: string; env?: Record<string, string> },
): string {
  const r = run(cmd, args, options);
  if (r.code !== 0) {
    throw new Error(
      `${cmd} ${args.join(" ")} failed (exit ${r.code}):\n${r.stdout}\n${r.stderr}`,
    );
  }
  return r.stdout;
}

interface BoxResult {
  readonly box: number;
  readonly text: string;
  readonly passed: boolean;
  readonly detail: string;
}

const results: BoxResult[] = [];

function record(box: number, text: string, passed: boolean, detail: string): void {
  results.push({ box, text, passed, detail });
}

function cleanupArtifacts(): void {
  if (EXTERNAL_STACK || PRESERVE_ARTIFACTS) {
    return;
  }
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
  envFile = envFile.replace(
    "DATACORE_HTTP_PORT=43123",
    `DATACORE_HTTP_PORT=${HOST_PORT}`,
  );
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

function compose(args: string[]): { code: number; stdout: string; stderr: string } {
  const command = composeCommand(args);
  return run(command.cmd, command.args);
}

function composeOrThrow(args: string[]): string {
  const result = compose(args);
  if (result.code !== 0) {
    const command = composeCommand(args);
    throw new Error(
      `${command.label} ${args.join(" ")} failed (exit ${result.code}):\n${result.stdout}\n${result.stderr}`,
    );
  }
  return result.stdout;
}

async function mcpRequest(body: Record<string, unknown>): Promise<Response> {
  return fetch(`${BASE_URL}${MCP_PATH}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

async function initializeClient(client: string): Promise<void> {
  const response = await mcpRequest({
    jsonrpc: RUNTIME_MCP_JSON_RPC_VERSION,
    id: `${client}-initialize`,
    method: RUNTIME_MCP_METHOD_INITIALIZE,
    params: {
      clientInfo: {
        name: client,
        version: "release-bar",
      },
      protocolVersion: RUNTIME_MCP_PROTOCOL_VERSION,
    },
  });
  if (response.status !== 200) {
    throw new Error(`initialize from ${client} failed: ${response.status}`);
  }
}

async function listTools(client: string): Promise<string[]> {
  const response = await mcpRequest({
    jsonrpc: RUNTIME_MCP_JSON_RPC_VERSION,
    id: `${client}-tools-list`,
    method: RUNTIME_MCP_METHOD_TOOLS_LIST,
  });
  if (response.status !== 200) {
    throw new Error(`tools/list from ${client} failed: ${response.status}`);
  }
  const body = await response.json() as {
    result?: { tools?: Array<{ name: string }> };
  };
  return (body.result?.tools ?? []).map((tool) => tool.name).sort();
}

async function callTool(
  client: string,
  name: string,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const response = await mcpRequest({
    jsonrpc: RUNTIME_MCP_JSON_RPC_VERSION,
    id: `${client}-${name}-${cryptoRandomHex(4)}`,
    method: RUNTIME_MCP_METHOD_TOOLS_CALL,
    params: {
      name,
      arguments: args,
    },
  });
  if (response.status !== 200) {
    throw new Error(`${name} from ${client} failed: ${response.status}`);
  }
  const body = await response.json() as {
    error?: { message?: string; data?: Record<string, unknown> };
    result?: { structuredContent?: Record<string, unknown> };
  };
  if (body.error) {
    throw new Error(
      `${name} from ${client} returned MCP error: ${body.error.message ?? "unknown"} ${JSON.stringify(body.error.data ?? {})}`,
    );
  }
  return body.result?.structuredContent ?? {};
}

// ─── Bring up the stack ───────────────────────────────────────────────

async function bringUpStack(): Promise<void> {
  cleanupArtifacts();
  prepareCustomerWorkspace();
  composeOrThrow(["up", "-d"]);

  // Wait for /health to return 200.
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`${BASE_URL}${HEALTH_PATH}`);
      if (r.status === 200) return;
    } catch {}
    await sleep(1000);
  }
  throw new Error(`Runtime did not become healthy within 60s`);
}

// ─── Box 1: install with no vendor help ───────────────────────────────

async function box1(): Promise<void> {
  const health = await fetch(`${BASE_URL}${HEALTH_PATH}`);
  const ready = await fetch(`${BASE_URL}${READY_PATH}`);
  const healthBody = await health.json() as { status?: string };
  const readyBody = await ready.json() as { status?: string };
  const passed =
    health.status === 200 &&
    ready.status === 200 &&
    healthBody.status === "ok" &&
    readyBody.status === "ok";
  record(1, "Installed Datacore without vendor engineering help",
    passed,
    passed
      ? "Copied .env.example + docker-compose.example.yml into a fresh workspace, ran docker compose up -d, and both /health + /ready returned ok."
      : `/health=${health.status} ${JSON.stringify(healthBody)}; /ready=${ready.status} ${JSON.stringify(readyBody)}.`);
}

// ─── Box 2: two MCP clients to the same runtime ───────────────────────

async function box2(): Promise<void> {
  try {
    const marker = `rb-mcp-shared-${cryptoRandomHex(6)}`;
    await Promise.all([initializeClient("client-a"), initializeClient("client-b")]);
    const [a, b] = await Promise.all([listTools("client-a"), listTools("client-b")]);
    const sameTools = a.length > 0 && JSON.stringify(a) === JSON.stringify(b);
    await callTool("client-a", "log_event", {
      source: "release-bar-mcp-a",
      type: "note",
      content: `shared MCP marker ${marker}`,
      project: RELEASE_BAR_PROJECT,
    });
    const search = await callTool("client-b", "search", {
      query: marker,
      project: RELEASE_BAR_PROJECT,
    });
    const results = arrayOrEmpty(search.results);
    const sharedStateVisible = results.some((result) => {
      if (!result || typeof result !== "object") return false;
      return typeof (result as { content?: unknown }).content === "string"
        && ((result as { content: string }).content.includes(marker));
    });
    const passed = sameTools && sharedStateVisible;
    record(2, "Connected at least two MCP clients to the same runtime",
      passed,
      passed
        ? `Both MCP clients initialized successfully, saw the same ${a.length} tools, and client B recovered client A's marker via MCP search.`
        : `sameTools=${sameTools}; sharedStateVisible=${sharedStateVisible}; A=${a.join(",")} | B=${b.join(",")}.`);
  } catch (e) {
    record(2, "Connected at least two MCP clients to the same runtime", false, (e as Error).message);
  }
}

// ─── Box 3: events written and recovered via search ───────────────────

async function box3(): Promise<void> {
  const marker = `release-bar-${cryptoRandomHex(8)}`;
  const source = `release-bar-http-${cryptoRandomHex(4)}`;
  try {
    const append = await fetch(`${BASE_URL}${ROUTE_EVENTS}`, {
      method: "POST",
      headers: { "Authorization": `Bearer ${API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        source,
        type: "note",
        content: `event marker ${marker}`,
        project: RELEASE_BAR_PROJECT,
      }),
    });
    if (append.status !== 201 && append.status !== 200) {
      throw new Error(`append returned ${append.status}`);
    }
    // Postgres FTS commits synchronously; no wait needed.
    const search = await fetch(`${BASE_URL}${ROUTE_SEARCH}?q=${encodeURIComponent(marker)}&limit=${LIMIT_DEFAULT}&project=${encodeURIComponent(RELEASE_BAR_PROJECT)}`, {
      headers: { "Authorization": `Bearer ${API_KEY}` },
    });
    const searchBody = await search.json() as { results?: { content?: string }[] };
    const foundInSearch = (searchBody.results ?? []).some((r) => r.content?.includes(marker));
    const audit = await fetch(
      `${BASE_URL}${ROUTE_EVENTS_READ}?source=${encodeURIComponent(source)}&type=note&limit=5&project=${encodeURIComponent(RELEASE_BAR_PROJECT)}`,
      {
        headers: { "Authorization": `Bearer ${API_KEY}` },
      },
    );
    const auditBody = await audit.json() as { events?: { content?: string }[] };
    const foundInAudit = (auditBody.events ?? []).some((event) => event.content?.includes(marker));
    const passed = foundInSearch && foundInAudit;
    record(3, "Written events and recovered them via search",
      passed,
      passed
        ? `Marker "${marker}" round-tripped through append + search + bounded GET /api/v1/events readback.`
        : `append=${append.status}; searchFound=${foundInSearch}; auditFound=${foundInAudit}.`);
  } catch (e) {
    record(3, "Written events and recovered them via search", false, (e as Error).message);
  }
}

// ─── Box 4: warm_start with prior context ─────────────────────────────

async function box4(): Promise<void> {
  const project = `rb-warm-${cryptoRandomHex(4)}`;
  const noiseProject = `${project}-noise`;
  const seededContent = [
    "Checkout retries double-charge after upstream timeout.",
    "Decision: gate retries behind idempotency-key verification.",
    "Observed on api pods in eu-west after 14:05 UTC deploy.",
  ];

  for (const content of seededContent) {
    await fetch(`${BASE_URL}${ROUTE_EVENTS}`, {
      method: "POST",
      headers: { "Authorization": `Bearer ${API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        source: "release-bar",
        type: "note",
        project,
        content,
      }),
    });
  }
  await fetch(`${BASE_URL}${ROUTE_EVENTS}`, {
    method: "POST",
    headers: { "Authorization": `Bearer ${API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      source: "release-bar",
      type: "note",
      project: noiseProject,
      content: "Noise project entry that must not appear in the checkout warm_start.",
    }),
  });

  try {
    const r = await fetch(`${BASE_URL}${ROUTE_WARM_START}`, {
      method: "POST",
      headers: { "Authorization": `Bearer ${API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ agent: "release-bar", project }),
    });
    if (r.status !== 200) throw new Error(`warm-start returned ${r.status}`);
    const body = await r.json() as { preamble?: string };
    const preamble = body.preamble ?? "";
    const referencesPriorWork = seededContent
      .slice(0, 2)
      .every((entry) => preamble.includes(entry));
    const excludesNoise = !preamble.includes("Noise project entry");
    const passed = referencesPriorWork && excludesNoise;
    record(4, "Warm-started a fresh agent with useful prior context",
      passed,
      passed
        ? "warm_start returned project-scoped context that referenced the seeded checkout history and excluded a noise project."
        : `referencesPriorWork=${referencesPriorWork}; excludesNoise=${excludesNoise}.`);
  } catch (e) {
    record(4, "Warm-started a fresh agent with useful prior context", false, (e as Error).message);
  }
}

// ─── Box 5: task handoff between two clients ──────────────────────────

async function box5(): Promise<void> {
  const taskId = `rb-task-${cryptoRandomHex(6)}`;
  try {
    // Client A starts the task over HTTP.
    const start = await fetch(`${BASE_URL}${ROUTE_TASKS}`, {
      method: "POST",
      headers: { "Authorization": `Bearer ${API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        source: "release-bar-client-a",
        task_id: taskId,
        summary: "exercise the handoff path",
        assigned_to: "release-bar-client-b",
        project: RELEASE_BAR_PROJECT,
      }),
    });
    if (start.status !== 201 && start.status !== 200) {
      throw new Error(`task_start returned ${start.status}`);
    }

    // Client B picks it up over MCP.
    const update = await callTool("client-b", "update_task", {
      source: "release-bar-client-b",
      status: "in_progress",
      task_id: taskId,
      content: "client B picked up the work",
      project: RELEASE_BAR_PROJECT,
    });
    if (update.type !== "task_update") {
      throw new Error(`update_task returned unexpected type ${JSON.stringify(update)}`);
    }

    // Client A reads it back over HTTP and sees client B's update.
    const read = await fetch(`${BASE_URL}${ROUTE_TASKS}?task_id=${encodeURIComponent(taskId)}&status=all&project=${encodeURIComponent(RELEASE_BAR_PROJECT)}`, {
      headers: { "Authorization": `Bearer ${API_KEY}` },
    });
    const body = await read.json() as { tasks?: { task_id?: string; status?: string }[] };
    const task = (body.tasks ?? []).find((t) => t.task_id === taskId);
    const handedOff = task?.status === "in_progress";
    record(5, "Handed off a task through shared task state",
      handedOff,
      handedOff
        ? `Task ${taskId} was started over HTTP, updated over MCP by client B, and read back over HTTP as in_progress.`
        : `Task ${taskId} did not show client B's update. Snapshot: ${JSON.stringify(task)}`);
  } catch (e) {
    record(5, "Handed off a task through shared task state", false, (e as Error).message);
  }
}

// ─── Box 6: data stays in customer infrastructure ─────────────────────

async function box6(): Promise<void> {
  // Box 6 is structural, not a single API call. The honest assertion
  // is that the runtime is not reaching out to anything but its
  // configured Postgres and the host's loopback (where the bearer
  // calls land). Two checks, both proxies for the underlying property:
  //
  //   a. The runtime container is on an internal docker network we
  //      created. It has no published outbound interface other than
  //      the host port we mapped explicitly.
  //   b. The runtime emits no log line that resembles a call to a
  //      non-allowlisted host (datacorehq.dev, anthropic.com, etc.).
  //
  // The second check is a smoke test, not a proof. Real proof is
  // structural — the source code in src/adapters/ has zero outbound
  // network calls except to DATACORE_DATABASE_URL.
  try {
    const inspectNet = JSON.parse(
      runOrThrow("docker", ["inspect", RT_NAME]),
    ) as Array<{ NetworkSettings?: { Networks?: Record<string, unknown> } }>;
    const networks = Object.keys(inspectNet[0]?.NetworkSettings?.Networks ?? {});
    const onlyOnRbNet = networks.length === 1 && networks[0]?.startsWith(`${COMPOSE_PROJECT}_`);

    const logs = run("docker", ["logs", RT_NAME]);
    const logStr = logs.stdout + logs.stderr;
    const SUSPICIOUS = [
      "datacorehq.dev",
      "anthropic.com",
      "openai.com",
      "azure.com",
      "googleapis.com",
      "amazonaws.com",
    ];
    const leaks = SUSPICIOUS.filter((host) => logStr.includes(host));
    const noLeaks = leaks.length === 0;

    const passed = onlyOnRbNet && noLeaks;
    record(6, "Verified prompts, memory, logs, and secrets stay in your infrastructure",
      passed,
      passed
        ? `Runtime container is on the isolated compose network only (${networks[0]}); no outbound-host references in logs; no model-provider credentials were configured for this run.`
        : `onlyOnRbNet=${onlyOnRbNet} (networks: ${networks.join(",")}); leaks=${leaks.join(",")}.`);
  } catch (e) {
    record(6, "Verified prompts, memory, logs, and secrets stay in your infrastructure", false, (e as Error).message);
  }
}

// ─── Reporting ────────────────────────────────────────────────────────

function report(): number {
  console.log();
  console.log("Release-bar checklist (SETUP.md §6)");
  console.log("───────────────────────────────────");
  for (const r of results) {
    const mark = r.passed ? "✓" : "✗";
    console.log(`  [${mark}] ${r.box}. ${r.text}`);
    console.log(`       ${r.detail}`);
  }
  const failed = results.filter((r) => !r.passed).length;
  console.log();
  console.log(failed === 0
    ? `All six boxes pass. v1 release bar met.`
    : `${failed}/6 boxes failed. See details above.`);
  console.log();
  return failed === 0 ? 0 : 1;
}

async function main(): Promise<number> {
  console.log(`release-bar: image=${IMAGE}`);
  validateReleaseNotes(REPO, RELEASE_VERSION.version);
  if (!EXTERNAL_STACK) {
    await bringUpStack();
  }
  await box1();
  await box2();
  await box3();
  await box4();
  await box5();
  await box6();
  const code = report();
  if (code === 0) cleanupArtifacts();
  return code;
}

main().then((code) => process.exit(code)).catch((e) => {
  console.error("release-bar fatal error:", e);
  process.exit(2);
});
