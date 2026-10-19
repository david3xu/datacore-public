import type { TaskHistoryFilters } from "../contract.js";
import { ACTIVE_TASK_STATUSES, TASK_STATUS } from "@datacore/lifecycle-vocabulary";

/**
 * Re-point the shared task expressions at an aliased relation. TASK_ID_SQL and
 * TASK_STATUS_SQL are written against bare `context` / `type`, which is ambiguous
 * inside a correlated subquery that already has an `events e` in scope. Deriving
 * the qualified form here keeps one source of truth rather than a second copy of
 * the status vocabulary that could drift from the first.
 */
export function qualifyTaskSql(sql: string, alias: string): string {
  return sql
    .replaceAll("context->>", `${alias}.context->>`)
    .replaceAll("type =", `${alias}.type =`);
}

/**
 * Task statuses from which no further dispatch should occur. Derived from the
 * shared vocabulary rather than written as literals so it cannot drift from
 * TASK_STATUS; `blocked` is deliberately absent, because a blocked task can be
 * unblocked and legitimately dispatched again.
 */
export const TERMINAL_TASK_STATUSES: readonly string[] = Object.freeze([
  TASK_STATUS.completed,
  TASK_STATUS.failed,
]);

export const TASK_EVENT_TYPE_SQL = `(type LIKE 'task_%' OR type LIKE 'coordination_%')`;

export const TASK_ID_SQL = `COALESCE(
  NULLIF(BTRIM(context->>'task_id'), ''),
  CASE
    WHEN NULLIF(BTRIM(context->>'work_kind'), '') = 'task'
      THEN NULLIF(BTRIM(context->>'work_id'), '')
    ELSE NULL
  END
)`;

export const TASK_STATUS_SQL = `COALESCE(
  NULLIF(BTRIM(context->>'status'), ''),
  CASE
    WHEN type = 'task_start' THEN 'created'
    WHEN type = 'task_complete' THEN 'completed'
    WHEN type = 'task_block' THEN 'blocked'
    WHEN type = 'task_fail' THEN 'failed'
    ELSE 'in_progress'
  END
)`;

export function buildTaskSelectionClauses(
  filters: TaskHistoryFilters,
): {
  readonly latestWhereSql: string;
  readonly selectionWhereSql: string;
  readonly values: unknown[];
} {
  const values: unknown[] = [];
  const latestWhereClauses: string[] = [
    `type LIKE 'task_%'`,
    `NULLIF(BTRIM(context->>'task_id'), '') IS NOT NULL`,
  ];
  const selectionWhereClauses: string[] = [];

  if (filters.projects) {
    values.push(filters.projects);
    latestWhereClauses.push(`project = ANY($${values.length}::text[])`);
  }

  if (filters.taskId) {
    values.push(filters.taskId);
    latestWhereClauses.push(`BTRIM(context->>'task_id') = $${values.length}`);
  }

  if (filters.assignedTo) {
    values.push(filters.assignedTo);
    selectionWhereClauses.push(`assigned_to = $${values.length}`);
  }

  if (filters.taskType) {
    values.push(filters.taskType);
    selectionWhereClauses.push(`task_type = $${values.length}`);
  }

  if (filters.statusFilter !== "all") {
    if (filters.statusFilter === "active") {
      values.push(ACTIVE_TASK_STATUSES);
      selectionWhereClauses.push(`status = ANY($${values.length}::text[])`);
    } else {
      values.push(filters.statusFilter);
      selectionWhereClauses.push(`status = $${values.length}`);
    }
  }

  return {
    latestWhereSql: latestWhereClauses.join(" AND "),
    selectionWhereSql:
      selectionWhereClauses.length > 0
        ? `WHERE ${selectionWhereClauses.join(" AND ")}`
        : "",
    values,
  };
}
