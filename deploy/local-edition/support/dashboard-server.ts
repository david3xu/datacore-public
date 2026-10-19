#!/usr/bin/env bun
/**
 * Local Edition observability dashboard server.
 *
 * Localhost-only HTTP server that serves the static dashboard files and
 * exposes GET /api/status which shells out to datacore-status.ts --json.
 * No write paths exist; the bearer token never leaves the server side.
 */
import { spawn } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { join, resolve, normalize, sep } from "node:path";
import { errorMessage } from "@datacore/workspace-tooling/error-message";

import { RUNTIME_GRAPH_STREAM_PATH } from "@datacore/runtime-contracts";
import { LOCAL_LOOPBACK_HOST } from "@datacore/workspace-tooling/loopback";

import { collectGraphDashboardData, resolveRuntimeUrl, resolveToken } from "./dashboard-graph";

// -----------------------------------------------------------------------------
// Constants — env vars, paths, and protocol-relevant strings live here.
// -----------------------------------------------------------------------------

export const ENV_DASHBOARD_PORT = "DATACORE_DASHBOARD_PORT";
export const ENV_DASHBOARD_HOST = "DATACORE_DASHBOARD_HOST";
export const ENV_DASHBOARD_STATIC_DIR = "DATACORE_DASHBOARD_STATIC_DIR";
export const ENV_DASHBOARD_STATUS_TIMEOUT_MS = "DATACORE_DASHBOARD_STATUS_TIMEOUT_MS";
export const ENV_DASHBOARD_BUNDLE_DIR = "DATACORE_LOCAL_BUNDLE_DIR";

export const DEFAULT_DASHBOARD_PORT = 5173;
export const DEFAULT_DASHBOARD_HOST = LOCAL_LOOPBACK_HOST;
export const DEFAULT_STATUS_TIMEOUT_MS = 15000;

export const STATIC_DIR_NAME = "dashboard";
export const STATUS_SCRIPT_RELATIVE = "support/datacore-status.js";

export const ROUTE_INDEX = "/";
export const ROUTE_API_STATUS = "/api/status";
export const ROUTE_API_GRAPH = "/api/graph";
export const ROUTE_API_GRAPH_STREAM = "/api/graph/stream";
export const INDEX_FILE = "index.html";

export const HTTP_OK = 200;
export const HTTP_BAD_REQUEST = 400;
export const HTTP_NOT_FOUND = 404;
export const HTTP_METHOD_NOT_ALLOWED = 405;
export const HTTP_INTERNAL = 500;
export const HTTP_GATEWAY_TIMEOUT = 504;

export const STATUS_EXIT_CODE_OK = 0;
export const STATUS_EXIT_CODE_HAS_UNRESOLVABLE_BLOCKER = 1;
export const STATUS_EXIT_CODE_USAGE_ERROR = 2;
export const STATUS_EXIT_CODE_RUNTIME_UNREACHABLE = 3;

// MIME type table for the small set of static assets the dashboard ships.
const MIME_BY_EXT: Readonly<Record<string, string>> = Object.freeze({
  ".html": "text/html; charset=utf-8",
  ".css":  "text/css; charset=utf-8",
  ".js":   "application/javascript; charset=utf-8",
  ".svg":  "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".png":  "image/png",
  ".ico":  "image/x-icon",
});
const MIME_FALLBACK = "application/octet-stream";

// Cache headers — short-lived so dashboard reloads pick up server-side edits.
const STATIC_CACHE_HEADER = "no-cache";

// -----------------------------------------------------------------------------
// Configuration
// -----------------------------------------------------------------------------

export interface DashboardConfig {
  readonly port: number;
  readonly host: string;
  readonly staticDir: string;
  readonly statusScriptPath: string;
  readonly statusTimeoutMs: number;
  readonly bunPath: string;
}

function parsePort(raw: string | undefined): number {
  if (!raw || !raw.trim()) return DEFAULT_DASHBOARD_PORT;
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error(`${ENV_DASHBOARD_PORT} must be an integer between 1 and 65535 (got "${raw}").`);
  }
  return parsed;
}

function parseTimeoutMs(raw: string | undefined): number {
  if (!raw || !raw.trim()) return DEFAULT_STATUS_TIMEOUT_MS;
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error(`${ENV_DASHBOARD_STATUS_TIMEOUT_MS} must be a positive integer (got "${raw}").`);
  }
  return parsed;
}

function parseHost(raw: string | undefined): string {
  const host = raw?.trim() || DEFAULT_DASHBOARD_HOST;
  if (host === LOCAL_LOOPBACK_HOST || host === "localhost" || host === "::1") {
    return host;
  }
  throw new Error(`${ENV_DASHBOARD_HOST} must be one of ${LOCAL_LOOPBACK_HOST}, localhost, ::1 (got "${host}").`);
}

export function resolveConfig(env: NodeJS.ProcessEnv): DashboardConfig {
  const bundleDir = env[ENV_DASHBOARD_BUNDLE_DIR];
  if (!bundleDir || !bundleDir.trim()) {
    throw new Error(`${ENV_DASHBOARD_BUNDLE_DIR} is not set; load bundle env first.`);
  }
  const resolvedBundle = resolve(bundleDir.trim());

  const staticDir = env[ENV_DASHBOARD_STATIC_DIR]?.trim()
    ? resolve(env[ENV_DASHBOARD_STATIC_DIR]!.trim())
    : join(resolvedBundle, STATIC_DIR_NAME);

  const statusScriptPath = join(resolvedBundle, STATUS_SCRIPT_RELATIVE);

  const bunPath = process.execPath || "bun";

  return {
    port: parsePort(env[ENV_DASHBOARD_PORT]),
    host: parseHost(env[ENV_DASHBOARD_HOST]),
    staticDir,
    statusScriptPath,
    statusTimeoutMs: parseTimeoutMs(env[ENV_DASHBOARD_STATUS_TIMEOUT_MS]),
    bunPath,
  };
}

// -----------------------------------------------------------------------------
// Static file resolution — strict containment to staticDir.
// -----------------------------------------------------------------------------

export function resolveStaticPath(staticDir: string, requestPath: string): string | null {
  // Strip query/hash if they ever leak in (they shouldn't via Bun.serve).
  let p = requestPath.split("?")[0].split("#")[0];
  if (p === ROUTE_INDEX || p === "") p = `/${INDEX_FILE}`;
  // Decode URI safely.
  try { p = decodeURIComponent(p); } catch { return null; }
  // Reject any path with absolute markers, parent traversal, or null bytes.
  if (p.includes("\0")) return null;
  // Strip leading slash before joining.
  const rel = p.replace(/^\/+/, "");
  if (rel.length === 0) return null;
  const joined = normalize(join(staticDir, rel));
  // Containment check.
  const dirWithSep = staticDir.endsWith(sep) ? staticDir : staticDir + sep;
  if (joined !== staticDir && !joined.startsWith(dirWithSep)) return null;
  return joined;
}

export function mimeForPath(path: string): string {
  const dot = path.lastIndexOf(".");
  if (dot < 0) return MIME_FALLBACK;
  const ext = path.slice(dot).toLowerCase();
  return MIME_BY_EXT[ext] ?? MIME_FALLBACK;
}

async function serveStatic(config: DashboardConfig, requestPath: string): Promise<Response> {
  const path = resolveStaticPath(config.staticDir, requestPath);
  if (path === null) return new Response("not found", { status: HTTP_NOT_FOUND });

  let stats;
  try {
    stats = await stat(path);
  } catch {
    return new Response("not found", { status: HTTP_NOT_FOUND });
  }
  if (!stats.isFile()) return new Response("not found", { status: HTTP_NOT_FOUND });

  let body;
  try {
    body = await readFile(path);
  } catch (err) {
    return new Response(`read error: ${(err as Error).message}`, { status: HTTP_INTERNAL });
  }
  return new Response(body, {
    status: HTTP_OK,
    headers: {
      "Content-Type": mimeForPath(path),
      "Cache-Control": STATIC_CACHE_HEADER,
    },
  });
}

// -----------------------------------------------------------------------------
// /api/status — shell out to datacore-status.ts --json.
// -----------------------------------------------------------------------------

export interface StatusInvocationResult {
  readonly ok: boolean;
  readonly statusCode: number;
  readonly body: Record<string, unknown>;
}

export interface StatusInvocationOptions {
  readonly bunPath: string;
  readonly statusScriptPath: string;
  readonly project: string | null;
  readonly env: NodeJS.ProcessEnv;
  readonly timeoutMs: number;
}

export interface SpawnedStatus {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
  readonly spawnError?: string;
}

export type StatusSpawner = (args: StatusInvocationOptions) => Promise<SpawnedStatus>;

const STATUS_FLAG_PROJECT = "--project";
const STATUS_FLAG_JSON = "--json";

function defaultSpawnStatus(args: StatusInvocationOptions): Promise<SpawnedStatus> {
  return new Promise<SpawnedStatus>((resolveP) => {
    const argv: string[] = [args.statusScriptPath, STATUS_FLAG_JSON];
    if (args.project) {
      argv.push(STATUS_FLAG_PROJECT, args.project);
    }
    const child = spawn(args.bunPath, argv, {
      env: args.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
    }, args.timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString("utf8"); });
    child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf8"); });
    child.on("error", (err) => {
      clearTimeout(timer);
      resolveP({ exitCode: -1, stdout, stderr, timedOut, spawnError: err.message });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolveP({ exitCode: code ?? -1, stdout, stderr, timedOut });
    });
  });
}

export async function invokeStatus(
  options: StatusInvocationOptions,
  spawner: StatusSpawner = defaultSpawnStatus,
): Promise<StatusInvocationResult> {
  const result = await spawner(options);

  if (result.spawnError) {
    return {
      ok: false,
      statusCode: HTTP_INTERNAL,
      body: { error: `failed to spawn datacore-status: ${result.spawnError}` },
    };
  }

  if (result.timedOut) {
    return {
      ok: false,
      statusCode: HTTP_GATEWAY_TIMEOUT,
      body: { error: `datacore-status timed out after ${options.timeoutMs}ms` },
    };
  }

  if (result.exitCode === STATUS_EXIT_CODE_USAGE_ERROR) {
    return {
      ok: false,
      statusCode: HTTP_BAD_REQUEST,
      body: { error: `datacore-status usage error: ${result.stderr.trim() || "no detail"}` },
    };
  }

  if (result.exitCode === STATUS_EXIT_CODE_RUNTIME_UNREACHABLE) {
    return {
      ok: false,
      statusCode: HTTP_GATEWAY_TIMEOUT,
      body: { error: `datacore-status: runtime unreachable: ${result.stderr.trim() || "no detail"}` },
    };
  }

  // Exit codes 0 and 1 (has-unresolvable-blocker) both produce a real report
  // on stdout. We surface both — the dashboard renders the unresolvable
  // condition itself, the exit code is a CI signal.
  if (
    result.exitCode === STATUS_EXIT_CODE_OK
    || result.exitCode === STATUS_EXIT_CODE_HAS_UNRESOLVABLE_BLOCKER
  ) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(result.stdout);
    } catch {
      return {
        ok: false,
        statusCode: HTTP_INTERNAL,
        body: { error: `datacore-status returned non-JSON output: ${truncate(result.stdout, 240)}` },
      };
    }
    return {
      ok: true,
      statusCode: HTTP_OK,
      body: { status: parsed, exitCode: result.exitCode },
    };
  }

  return {
    ok: false,
    statusCode: HTTP_INTERNAL,
    body: { error: `datacore-status exited with code ${result.exitCode}: ${truncate(result.stderr, 240)}` },
  };
}

function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  return s.slice(0, max) + "…";
}

// -----------------------------------------------------------------------------
// Routing
// -----------------------------------------------------------------------------

const QUERY_PARAM_PROJECT = "project";

export interface RouteRequest {
  readonly method: string;
  readonly path: string;
  readonly project: string | null;
}

export function parseRequest(req: Request): RouteRequest {
  const url = new URL(req.url);
  const project = url.searchParams.get(QUERY_PARAM_PROJECT);
  return {
    method: req.method,
    path: url.pathname,
    project: project && project.trim().length > 0 ? project.trim() : null,
  };
}

export async function handleRequest(
  req: Request,
  config: DashboardConfig,
  spawner: StatusSpawner = defaultSpawnStatus,
): Promise<Response> {
  const parsed = parseRequest(req);

  if (parsed.method !== "GET" && parsed.method !== "HEAD") {
    return new Response("method not allowed", { status: HTTP_METHOD_NOT_ALLOWED });
  }

  if (parsed.path === ROUTE_API_STATUS) {
    const result = await invokeStatus(
      {
        bunPath: config.bunPath,
        statusScriptPath: config.statusScriptPath,
        project: parsed.project,
        env: process.env,
        timeoutMs: config.statusTimeoutMs,
      },
      spawner,
    );
    return new Response(JSON.stringify(result.body), {
      status: result.statusCode,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": STATIC_CACHE_HEADER,
      },
    });
  }

  if (parsed.path === ROUTE_API_GRAPH) {
    try {
      const url = new URL(req.url);
      const historyLimitRaw = url.searchParams.get("history_limit");
      const historySince = url.searchParams.get("history_since");
      const historyType = url.searchParams.get("history_type");
      const historySource = url.searchParams.get("history_source");
      const neighborhoodLimitRaw = url.searchParams.get("neighborhood_limit");
      const nodeId = url.searchParams.get("node_id");
      const historyLimit = historyLimitRaw ? Number.parseInt(historyLimitRaw, 10) : undefined;
      const neighborhoodLimit = neighborhoodLimitRaw ? Number.parseInt(neighborhoodLimitRaw, 10) : undefined;

      const graph = await collectGraphDashboardData(
        parsed.project,
        process.env[ENV_DASHBOARD_BUNDLE_DIR] ?? resolve(config.staticDir, ".."),
        process.env,
        {
          historyLimit: Number.isInteger(historyLimit) ? historyLimit : undefined,
          historySince,
          neighborhoodLimit: Number.isInteger(neighborhoodLimit) ? neighborhoodLimit : undefined,
          nodeId,
          source: historySource,
          type: historyType,
        },
      );
      return new Response(JSON.stringify(graph), {
        status: HTTP_OK,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": STATIC_CACHE_HEADER,
        },
      });
    } catch (error) {
      return new Response(JSON.stringify({ error: errorMessage(error) }), {
        status: HTTP_INTERNAL,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": STATIC_CACHE_HEADER,
        },
      });
    }
  }

  if (parsed.path === ROUTE_API_GRAPH_STREAM) {
    try {
      const bundleDir = process.env[ENV_DASHBOARD_BUNDLE_DIR] ?? resolve(config.staticDir, "..");
      const token = resolveToken(bundleDir, process.env);
      if (!token) {
        throw new Error("Missing Local Edition client token for dashboard graph reads.");
      }
      const runtimeUrl = resolveRuntimeUrl(process.env);
      const url = new URL(req.url);
      const upstream = await fetch(`${runtimeUrl}${RUNTIME_GRAPH_STREAM_PATH}${url.search}`, {
        method: "GET",
        headers: {
          Accept: "text/event-stream",
          Authorization: `Bearer ${token}`,
        },
        signal: req.signal,
      });

      if (!upstream.ok || !upstream.body) {
        return new Response(JSON.stringify({ error: `Dashboard graph stream request failed with HTTP ${upstream.status}.` }), {
          status: upstream.status || HTTP_INTERNAL,
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": STATIC_CACHE_HEADER,
          },
        });
      }

      return new Response(upstream.body, {
        status: HTTP_OK,
        headers: {
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
          "Content-Type": upstream.headers.get("content-type") || "text/event-stream; charset=utf-8",
        },
      });
    } catch (error) {
      return new Response(JSON.stringify({ error: errorMessage(error) }), {
        status: HTTP_INTERNAL,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": STATIC_CACHE_HEADER,
        },
      });
    }
  }

  return serveStatic(config, parsed.path);
}

// -----------------------------------------------------------------------------
// Entry point
// -----------------------------------------------------------------------------

export interface ServerHandle {
  readonly stop: () => Promise<void>;
  readonly url: string;
}

export function startServer(config: DashboardConfig): ServerHandle {
  // Bun.serve is the runtime contract — this script must run under Bun.
  const bun = (globalThis as unknown as { Bun?: { serve: (opts: unknown) => { stop: () => Promise<void> | void } } }).Bun;
  if (!bun) {
    throw new Error("Bun runtime not detected; this script must be executed via `bun`.");
  }
  const server = bun.serve({
    hostname: config.host,
    port: config.port,
    fetch: (req: Request) => handleRequest(req, config),
  });

  return {
    url: `http://${config.host}:${config.port}`,
    stop: async () => { await server.stop(); },
  };
}

export async function main(env: NodeJS.ProcessEnv = process.env): Promise<number> {
  let config: DashboardConfig;
  try {
    config = resolveConfig(env);
  } catch (err) {
    console.error((err as Error).message);
    return 2;
  }

  // Verify staticDir exists before binding so the operator gets a clean error.
  try {
    const s = await stat(config.staticDir);
    if (!s.isDirectory()) {
      console.error(`dashboard: static dir is not a directory: ${config.staticDir}`);
      return 2;
    }
  } catch {
    console.error(`dashboard: static dir not found: ${config.staticDir}`);
    return 2;
  }

  try {
    const s = await stat(config.statusScriptPath);
    if (!s.isFile()) {
      console.error(`dashboard: status script is not a file: ${config.statusScriptPath}`);
      return 2;
    }
  } catch {
    console.error(`dashboard: status script not found: ${config.statusScriptPath}`);
    return 2;
  }

  const handle = startServer(config);
  console.log(`dashboard: ${handle.url}`);

  const onSignal = async () => {
    await handle.stop();
    process.exit(0);
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);

  return new Promise<number>(() => { /* run forever */ });
}

if (import.meta.main) {
  process.exit(await main());
}
