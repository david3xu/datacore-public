#!/usr/bin/env bun
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { arrayOrEmpty } from "@datacore/workspace-tooling/json";
import {
  RUNTIME_GRAPH_GAPS_PATH,
  RUNTIME_GRAPH_HISTORY_PATH,
  RUNTIME_GRAPH_NEIGHBORHOOD_PATH,
  RUNTIME_GRAPH_SNAPSHOT_PATH,
} from "@datacore/runtime-contracts";

import {
  buildGraphDashboardData,
  type GraphDashboardData,
} from "@datacore/observability/dashboard-graph-contract";
import { buildLocalHttpBaseUrl } from "./local-loopback";
import { loadLocalEditionEnv, parseShellEnvFile } from "./local-edition-env";
import { existsSync } from "node:fs";
import { join } from "node:path";

const GRAPH_HISTORY_PAGE_LIMIT_MAX = 100;

function readArgValue(argv: readonly string[], name: string): string | undefined {
  const index = argv.indexOf(name);
  if (index === -1) return undefined;
  const value = argv[index + 1];
  return value && !value.startsWith("--") ? value : undefined;
}

function normalizeRuntimeBaseUrl(value: string): string {
  const parsed = new URL(value.trim());
  let path = parsed.pathname.replace(/\/+$/, "");
  if (path.endsWith("/mcp")) {
    path = path.slice(0, -"/mcp".length);
  }
  parsed.pathname = path;
  parsed.search = "";
  parsed.hash = "";
  return parsed.toString().replace(/\/$/, "");
}

export function resolveRuntimeUrl(env: NodeJS.ProcessEnv): string {
  if (env.DATACORE_RUNTIME_URL) return normalizeRuntimeBaseUrl(env.DATACORE_RUNTIME_URL);
  if (env.DATACORE_HTTP_PORT) return buildLocalHttpBaseUrl(env.DATACORE_HTTP_PORT);
  throw new Error("Missing DATACORE_HTTP_PORT or DATACORE_RUNTIME_URL for dashboard graph reads.");
}

export function resolveToken(bundleDir: string, env: NodeJS.ProcessEnv): string {
  const tokensPath = join(bundleDir, "generated/client-tokens.env");
  const tokens = existsSync(tokensPath) ? parseShellEnvFile(tokensPath) : {};
  return tokens.CLAUDE_DESKTOP_TOKEN || env.CLAUDE_DESKTOP_TOKEN || tokens.CLAUDE_CODE_TOKEN || env.CLAUDE_CODE_TOKEN || "";
}

function resolveProject(argv: readonly string[], env: NodeJS.ProcessEnv): string {
  const project = (readArgValue(argv, "--project") ?? env.DATACORE_DASHBOARD_PROJECT ?? "").trim();
  if (!project) {
    throw new Error("No dashboard graph project configured. Pass --project or set DATACORE_DASHBOARD_PROJECT.");
  }
  return project;
}

function buildQuery(args: Record<string, unknown>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(args)) {
    if (value === undefined || value === null) continue;
    params.set(key, String(value));
  }
  const query = params.toString();
  return query ? `?${query}` : "";
}

async function httpGet(
  runtimeUrl: string,
  token: string,
  path: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const response = await fetch(`${runtimeUrl}${path}${buildQuery(args)}`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  if (!response.ok) {
    throw new Error(`Dashboard graph HTTP request failed for ${path} with HTTP ${response.status}.`);
  }

  return await response.json();
}

async function fetchGraphHistory(
  runtimeUrl: string,
  token: string,
  args: Record<string, unknown>,
  requestedLimit: number,
): Promise<unknown> {
  const events: unknown[] = [];
  let offset = 0;
  let hasMore = false;
  let nextOffset: number | null = null;

  while (events.length < requestedLimit) {
    const pageLimit = Math.min(GRAPH_HISTORY_PAGE_LIMIT_MAX, requestedLimit - events.length);
    const page = await httpGet(runtimeUrl, token, RUNTIME_GRAPH_HISTORY_PATH, {
      ...args,
      limit: pageLimit,
      offset,
    }) as Record<string, unknown>;
    const pageEvents = [...arrayOrEmpty(page.events)];
    events.push(...pageEvents);
    hasMore = page.has_more === true;
    nextOffset = typeof page.next_offset === "number" ? page.next_offset : null;
    if (!hasMore || nextOffset === null || pageEvents.length === 0) {
      return {
        ...page,
        events,
        has_more: hasMore,
        next_offset: nextOffset,
        replay_offset: 0,
        history_limit: requestedLimit,
        possibly_truncated: hasMore,
      };
    }
    offset = nextOffset;
  }

  return {
    events,
    front_door_action: "get_project_graph_history",
    has_more: hasMore,
    history_limit: requestedLimit,
    next_offset: nextOffset,
    possibly_truncated: hasMore,
    project: args.project ?? "*",
    replay_offset: 0,
  };
}

export async function collectGraphDashboardData(
  project: string | null,
  bundleDir: string,
  env: NodeJS.ProcessEnv,
  options: {
    readonly historyLimit?: number;
    readonly historySince?: string | null;
    readonly neighborhoodLimit?: number;
    readonly nodeId?: string | null;
    readonly source?: string | null;
    readonly type?: string | null;
  } = {},
): Promise<GraphDashboardData> {
  const runtimeUrl = resolveRuntimeUrl(env);
  const token = resolveToken(bundleDir, env);
  if (!token) {
    throw new Error("Missing Local Edition client token for dashboard graph reads.");
  }

  const args = project ? { project } : {};
  const historyLimit = options.historyLimit ?? 25;
  const neighborhoodLimit = options.neighborhoodLimit ?? 12;

  const snapshot = await httpGet(runtimeUrl, token, RUNTIME_GRAPH_SNAPSHOT_PATH, args);
  const history = await fetchGraphHistory(runtimeUrl, token, {
    ...args,
    since: options.historySince ?? undefined,
    source: options.source ?? undefined,
    type: options.type ?? undefined,
  }, historyLimit);
  const gaps = await httpGet(runtimeUrl, token, RUNTIME_GRAPH_GAPS_PATH, {
    ...args,
    limit: 10,
  });

  const gapDoc = Array.isArray((gaps as any).unbridged_doc_nodes) && (gaps as any).unbridged_doc_nodes.length > 0
    ? (gaps as any).unbridged_doc_nodes[0]
    : null;
  const gapCode = Array.isArray((gaps as any).unbridged_code_nodes) && (gaps as any).unbridged_code_nodes.length > 0
    ? (gaps as any).unbridged_code_nodes[0]
    : null;
  const seedNodeId = options.nodeId ?? gapDoc?.context?.node_id ?? gapCode?.context?.node_id ?? null;

  const neighborhood = seedNodeId
    ? await httpGet(runtimeUrl, token, RUNTIME_GRAPH_NEIGHBORHOOD_PATH, {
        ...args,
        limit: neighborhoodLimit,
        node_id: seedNodeId,
      })
    : null;

  return buildGraphDashboardData({
    gaps,
    history,
    neighborhood,
    seedNodeId,
    snapshot,
  });
}

export async function main(argv: readonly string[] = process.argv.slice(2), env = process.env): Promise<number> {
  try {
    const bundleDir = env.DATACORE_LOCAL_BUNDLE_DIR ?? join(import.meta.dir, "..");
    env.DATACORE_LOCAL_BUNDLE_DIR = bundleDir;
    loadLocalEditionEnv(bundleDir, env);
    const project = resolveProject(argv, env);
    const result = await collectGraphDashboardData(project, bundleDir, env);
    console.log(JSON.stringify(result));
    return 0;
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}

if (import.meta.main) process.exit(await main());
