import { isActiveTaskStatus, readOptionalString } from "@datacore/lifecycle-vocabulary";

import { jsonResponse } from "../helpers.ts";
import { readProjectQuery, readQueryLimit } from "../query-params.ts";
import { MockRuntimeStore } from "../store/runtime-store.ts";

export function listTasks(store: MockRuntimeStore, url: URL): Response {
  const project = readProjectQuery(url, store.defaultProject);
  const taskId = readOptionalString(url.searchParams.get("task_id"));
  const assignedTo = readOptionalString(url.searchParams.get("assigned_to"));
  const taskType = readOptionalString(url.searchParams.get("task_type"));
  const statusFilter = readOptionalString(url.searchParams.get("status")) ?? "active";
  const limit = readQueryLimit(url, 100);

  const filtered = [...store.tasks.values()]
    .filter((task) => task.project === project)
    .filter((task) => (taskId ? task.task_id === taskId : true))
    .filter((task) => (assignedTo ? task.assigned_to === assignedTo : true))
    .filter((task) => (taskType ? task.task_type === taskType : true))
    .filter((task) => {
      if (statusFilter === "all") return true;
      if (statusFilter === "active") return isActiveTaskStatus(task.status);
      return task.status === statusFilter;
    })
    .sort((left, right) => left.updated_at.localeCompare(right.updated_at))
    .slice(0, limit);

  return jsonResponse({
    count: filtered.length,
    project,
    status_filter: statusFilter,
    tasks: filtered.map((task) => ({
      assigned_to: task.assigned_to,
      created_at: task.created_at,
      event_count: task.events.length,
      events: task.events.map((event) => ({ ...event })),
      phase: task.phase,
      project: task.project,
      rework_of: task.rework_of,
      status: task.status,
      summary: task.summary,
      task_id: task.task_id,
      task_type: task.task_type,
      updated_at: task.updated_at,
    })),
    total_tasks: filtered.length,
  });
}
