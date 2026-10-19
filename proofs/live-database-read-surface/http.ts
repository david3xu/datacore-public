import {
  RUNTIME_EVENTS_PATH,
  RUNTIME_HTTP_API_PREFIX,
  RUNTIME_READY_PATH,
  RUNTIME_TASKS_PATH,
} from "@datacore/runtime-contracts/runtime-http-paths";
import type { HttpResult } from "./types";

// /api/v1/search and /api/v1/facts have no dedicated exported path constant in
// runtime-contracts (only the versioned prefix is locked); composed here the same
// way services/runtime/src/platform/contracts/endpoints.ts composes them.
const SEARCH_PATH = `${RUNTIME_HTTP_API_PREFIX}/search`;
const FACTS_PATH = `${RUNTIME_HTTP_API_PREFIX}/facts`;
const ALL_TASK_STATUSES = "all";

async function getJson(url: URL, token: string): Promise<HttpResult> {
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  return { body, status: response.status };
}

export async function fetchReady(runtimeUrl: string, token: string): Promise<HttpResult> {
  return getJson(new URL(RUNTIME_READY_PATH, runtimeUrl), token);
}

export async function fetchEvents(runtimeUrl: string, token: string, project: string): Promise<HttpResult> {
  const url = new URL(RUNTIME_EVENTS_PATH, runtimeUrl);
  url.searchParams.set("project", project);
  return getJson(url, token);
}

export async function fetchSearch(
  runtimeUrl: string,
  token: string,
  project: string,
  query: string,
): Promise<HttpResult> {
  const url = new URL(SEARCH_PATH, runtimeUrl);
  url.searchParams.set("project", project);
  url.searchParams.set("q", query);
  return getJson(url, token);
}

export async function fetchFacts(runtimeUrl: string, token: string, project: string): Promise<HttpResult> {
  const url = new URL(FACTS_PATH, runtimeUrl);
  url.searchParams.set("project", project);
  return getJson(url, token);
}

export async function fetchTasks(runtimeUrl: string, token: string, project: string): Promise<HttpResult> {
  const url = new URL(RUNTIME_TASKS_PATH, runtimeUrl);
  url.searchParams.set("project", project);
  url.searchParams.set("status", ALL_TASK_STATUSES);
  return getJson(url, token);
}
