import { jsonResponse } from "../../platform/http/index.js";
import type { AuthenticatedRequestIdentity } from "../../platform/identity/index.js";
import type { FrontDoorNextActionService } from "../front-door/next-action.js";
import type { WorkersService } from "../workers/service.js";
import {
  readClaimTaskRequest,
  readListTasksRequest,
  readReleaseTaskClaimRequest,
  readStartTaskRequest,
  readTaskActionRequest,
  readTaskReviewVerdictRequest,
  readTaskScopedQuery,
  readUpdateTaskRequest,
} from "./http-parsing.js";
import type { TasksService } from "./service.js";
import {
  toApiTaskActionResponse,
  toApiTaskClaim,
  toApiTaskEventEnvelope,
  toApiTaskReviewVerdictResponse,
  toApiTaskTeamState,
  toApiTasksResponse,
} from "./serializers.js";

export { toApiTaskEventEnvelope, toApiTasksResponse } from "./serializers.js";

export async function handleClaimTask(
  request: Request,
  tasksService: TasksService,
  identity: AuthenticatedRequestIdentity,
): Promise<Response> {
  const claim = await tasksService.claimTask(
    await readClaimTaskRequest(request),
    identity,
  );
  return jsonResponse(toApiTaskClaim(claim), 201);
}

export async function handleReleaseTaskClaim(
  request: Request,
  tasksService: TasksService,
  identity: AuthenticatedRequestIdentity,
): Promise<Response> {
  const claim = await tasksService.releaseTaskClaim(
    await readReleaseTaskClaimRequest(request),
    identity,
  );
  return jsonResponse(toApiTaskClaim(claim));
}

export async function handleStartTask(
  request: Request,
  tasksService: TasksService,
  identity: AuthenticatedRequestIdentity,
): Promise<Response> {
  const event = await tasksService.startTask(
    await readStartTaskRequest(request),
    identity,
  );
  return jsonResponse(toApiTaskEventEnvelope(event), 201);
}

export async function handleRequestTaskAction(
  request: Request,
  tasksService: TasksService,
  identity: AuthenticatedRequestIdentity,
): Promise<Response> {
  const result = await tasksService.requestTaskAction(
    await readTaskActionRequest(request),
    identity,
  );
  return jsonResponse(toApiTaskActionResponse(result), 201);
}

export async function handleRecordTaskReviewVerdict(
  request: Request,
  tasksService: TasksService,
  identity: AuthenticatedRequestIdentity,
): Promise<Response> {
  const result = await tasksService.recordTaskReviewVerdict(
    await readTaskReviewVerdictRequest(request),
    identity,
  );
  return jsonResponse(toApiTaskReviewVerdictResponse(result), 201);
}

export async function handleUpdateTask(
  request: Request,
  tasksService: TasksService,
  taskId: string,
  identity: AuthenticatedRequestIdentity,
): Promise<Response> {
  const event = await tasksService.updateTask(
    await readUpdateTaskRequest(request, taskId),
    identity,
  );
  return jsonResponse(toApiTaskEventEnvelope(event));
}

export async function handleListTasks(
  request: Request,
  tasksService: TasksService,
): Promise<Response> {
  const response = await tasksService.listTasks(readListTasksRequest(request));
  return jsonResponse(toApiTasksResponse(response));
}

export async function handleGetTaskTeamState(
  request: Request,
  tasksService: TasksService,
  workersService: WorkersService,
): Promise<Response> {
  const response = await tasksService.getTaskTeamState(
    readTaskScopedQuery(request),
    workersService,
  );
  return jsonResponse(toApiTaskTeamState(response));
}

export async function handleGetFrontDoorNextAction(
  request: Request,
  frontDoorNextActionService: FrontDoorNextActionService,
): Promise<Response> {
  const response = await frontDoorNextActionService.nextActionOf(
    readTaskScopedQuery(request),
  );
  return jsonResponse(response);
}
