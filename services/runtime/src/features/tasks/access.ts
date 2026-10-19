import { PermanentError } from "../../platform/errors/index.js";
import type { StoredEvent } from "../../platform/events/envelope.js";
import type { StorageAdapter } from "../../adapters/storage/contract.js";
import { resolveProjectScope } from "../shared/query.js";
import { readTaskId } from "./parsing.js";
import type { TasksResponse, TaskView } from "./types.js";

interface ReadTaskInput {
  readonly limit?: number;
  readonly project?: string;
  readonly status?: string;
  readonly taskId?: string;
  readonly taskType?: string;
}

interface TaskAccessContext {
  readonly eventStore: StorageAdapter;
  readonly listTasks: (input: ReadTaskInput) => Promise<TasksResponse>;
}

export async function readExistingTask(
  context: TaskAccessContext,
  project: string | undefined,
  taskId: string,
): Promise<TaskView> {
  const taskHistory = await context.listTasks({
    limit: 2,
    project,
    status: "all",
    taskId,
  });
  const matches = taskHistory.tasks.filter((candidate) => candidate.taskId === taskId);
  if (matches.length === 0) {
    throw new PermanentError("Task was not found.", 404, {
      project: taskHistory.project,
      task_id: taskId,
    });
  }

  const matchingProjects = [...new Set(matches.map((candidate) => candidate.project))];
  if (matchingProjects.length > 1) {
    throw new PermanentError(
      "Task lookup is ambiguous across projects; provide a concrete project.",
      409,
      {
        matching_projects: matchingProjects,
        project: taskHistory.project,
        task_id: taskId,
      },
    );
  }

  return matches[0]!;
}

export async function readExistingTaskHistory(
  context: TaskAccessContext,
  project: string | undefined,
  taskId: string,
): Promise<readonly StoredEvent[]> {
  const projectScope = resolveProjectScope(project);
  const history = await context.eventStore.listTaskHistory({
    limit: 1,
    projects: projectScope.projects,
    statusFilter: "all",
    taskId,
  });
  return history.events.filter((event) => readTaskId(event.context) === taskId);
}
