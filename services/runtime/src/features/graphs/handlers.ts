import { jsonResponse } from "../../platform/http/index.js";

import {
  readAppendGraphEventIdempotentRequest,
  readAppendGraphEventRequest,
  readProjectGraphGapsRequest,
  readProjectGraphHistoryRequest,
  readProjectGraphNeighborhoodRequest,
  readProjectGraphSnapshotRequest,
  readRegisterProjectGraphRequest,
} from "./http-parsing.js";
import type { GraphsService } from "./service.js";
import { createProjectGraphStreamResponse } from "./streaming.js";
import type { AuthenticatedRequestIdentity } from "../../platform/identity/index.js";

export async function handleRegisterProjectGraph(
  request: Request,
  graphsService: GraphsService,
  identity: AuthenticatedRequestIdentity,
): Promise<Response> {
  return jsonResponse(
    await graphsService.registerProject(await readRegisterProjectGraphRequest(request), identity),
    201,
  );
}

export async function handleAppendGraphEvent(
  request: Request,
  graphsService: GraphsService,
  identity: AuthenticatedRequestIdentity,
): Promise<Response> {
  return jsonResponse(
    await graphsService.appendGraphEvent(await readAppendGraphEventRequest(request), identity),
    201,
  );
}

export async function handleAppendGraphEventIdempotent(
  request: Request,
  graphsService: GraphsService,
  identity: AuthenticatedRequestIdentity,
): Promise<Response> {
  return jsonResponse(
    await graphsService.appendGraphEventIdempotently(
      await readAppendGraphEventIdempotentRequest(request),
      identity,
    ),
    201,
  );
}

export async function handleGetProjectGraphHistory(
  request: Request,
  graphsService: GraphsService,
): Promise<Response> {
  return jsonResponse(
    await graphsService.getProjectGraphHistory(readProjectGraphHistoryRequest(request)),
  );
}

export function handleStreamProjectGraph(
  request: Request,
  graphsService: GraphsService,
): Response {
  return createProjectGraphStreamResponse(
    request,
    graphsService,
    readProjectGraphHistoryRequest(request),
  );
}

export async function handleGetProjectGraphGaps(
  request: Request,
  graphsService: GraphsService,
): Promise<Response> {
  return jsonResponse(
    await graphsService.getProjectGraphGaps(readProjectGraphGapsRequest(request)),
  );
}

export async function handleGetProjectGraphNeighborhood(
  request: Request,
  graphsService: GraphsService,
): Promise<Response> {
  return jsonResponse(
    await graphsService.getProjectGraphNeighborhood(
      readProjectGraphNeighborhoodRequest(request),
    ),
  );
}

export async function handleGetProjectGraphSnapshot(
  request: Request,
  graphsService: GraphsService,
): Promise<Response> {
  return jsonResponse(
    await graphsService.getProjectGraphSnapshot(readProjectGraphSnapshotRequest(request)),
  );
}
