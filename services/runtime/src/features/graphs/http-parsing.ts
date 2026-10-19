import { ConfigurationError } from "../../platform/errors/index.js";
import { readOptionalString as readOptionalQueryString } from "@datacore/lifecycle-vocabulary";
import {
  readJsonObject,
  readOptionalObjectField as readOptionalObject,
  readRequiredObjectField as readRequiredObject,
  readRequiredStringField as readRequiredString,
  readOptionalStringField as readOptionalString,
} from "../../platform/http/index.js";
import { parseOptionalIntegerQueryParameter } from "../shared/query.js";

interface RegisterProjectGraphRequest {
  readonly content: string;
  readonly context?: Record<string, unknown>;
  readonly project?: string;
  readonly source: string;
}

interface AppendGraphEventRequest {
  readonly content: string;
  readonly context: Record<string, unknown>;
  readonly project?: string;
  readonly source: string;
  readonly type: string;
}

interface GraphHistoryRequest {
  readonly limit?: number;
  readonly offset?: number;
  readonly project?: string;
  readonly since?: string;
  readonly source?: string;
  readonly type?: string;
  readonly until?: string;
}

interface GraphGapsRequest {
  readonly limit?: number;
  readonly project?: string;
  readonly since?: string;
  readonly source?: string;
  readonly until?: string;
}

interface GraphNeighborhoodRequest {
  readonly limit?: number;
  readonly nodeId: string;
  readonly project?: string;
  readonly since?: string;
  readonly source?: string;
  readonly until?: string;
}

export async function readRegisterProjectGraphRequest(
  request: Request,
): Promise<RegisterProjectGraphRequest> {
  const payload = await readJsonObject(request);
  return {
    content: readRequiredString(payload, "content"),
    context: readOptionalObject(payload, "context"),
    project: readOptionalString(payload, "project"),
    source: readRequiredString(payload, "source"),
  };
}

export async function readAppendGraphEventRequest(
  request: Request,
): Promise<AppendGraphEventRequest> {
  const payload = await readJsonObject(request);
  return {
    content: readRequiredString(payload, "content"),
    context: readRequiredObject(payload, "context"),
    project: readOptionalString(payload, "project"),
    source: readRequiredString(payload, "source"),
    type: readRequiredString(payload, "type"),
  };
}

export async function readAppendGraphEventIdempotentRequest(
  request: Request,
): Promise<AppendGraphEventRequest> {
  const payload = await readAppendGraphEventRequest(request);
  if (!payload.project) {
    throw new ConfigurationError('"project" is required for idempotent graph append.', 422, {
      parameter: "project",
      value: payload.project,
    });
  }

  return payload;
}

export function readProjectGraphHistoryRequest(request: Request): GraphHistoryRequest {
  const url = new URL(request.url);
  return {
    limit: parseOptionalIntegerQueryParameter(url.searchParams.get("limit"), "limit"),
    offset: parseOptionalIntegerQueryParameter(url.searchParams.get("offset"), "offset"),
    project: readOptionalQueryString(url.searchParams.get("project")),
    since: readOptionalQueryString(url.searchParams.get("since")),
    source: readOptionalQueryString(url.searchParams.get("source")),
    type: readOptionalQueryString(url.searchParams.get("type")),
    until: readOptionalQueryString(url.searchParams.get("until")),
  };
}

export function readProjectGraphGapsRequest(request: Request): GraphGapsRequest {
  const url = new URL(request.url);
  return {
    limit: parseOptionalIntegerQueryParameter(url.searchParams.get("limit"), "limit"),
    project: readOptionalQueryString(url.searchParams.get("project")),
    since: readOptionalQueryString(url.searchParams.get("since")),
    source: readOptionalQueryString(url.searchParams.get("source")),
    until: readOptionalQueryString(url.searchParams.get("until")),
  };
}

export function readProjectGraphNeighborhoodRequest(
  request: Request,
): GraphNeighborhoodRequest {
  const url = new URL(request.url);
  const nodeId = readOptionalQueryString(url.searchParams.get("node_id"));
  if (!nodeId) {
    throw new ConfigurationError('"node_id" query parameter is required.', 422, {
      parameter: "node_id",
      value: url.searchParams.get("node_id"),
    });
  }

  return {
    limit: parseOptionalIntegerQueryParameter(url.searchParams.get("limit"), "limit"),
    nodeId,
    project: readOptionalQueryString(url.searchParams.get("project")),
    since: readOptionalQueryString(url.searchParams.get("since")),
    source: readOptionalQueryString(url.searchParams.get("source")),
    until: readOptionalQueryString(url.searchParams.get("until")),
  };
}

export function readProjectGraphSnapshotRequest(
  request: Request,
): { readonly project?: string } {
  const url = new URL(request.url);
  return {
    project: readOptionalQueryString(url.searchParams.get("project")),
  };
}
