import type { Pool } from "pg";
import type { TaskHistoryFilters, TaskHistoryScanResult } from "../contract.js";
import { TransientError } from "../../../platform/errors/index.js";
import { databaseMessage } from "../../shared/postgres-errors.js";
import {
  type EventRow,
  mapEventRow,
  type SelectedTaskRow,
} from "./rows.js";
import {
  buildTaskSelectionClauses,
  TASK_EVENT_TYPE_SQL,
  TASK_ID_SQL,
  TASK_STATUS_SQL,
} from "./task-sql.js";

export class PostgresTaskHistory {
  constructor(private readonly pool: Pool) {}

  async listTaskHistory(filters: TaskHistoryFilters): Promise<TaskHistoryScanResult> {
    const clauses = buildTaskSelectionClauses(filters);
    const selectionValues = [...clauses.values, filters.limit];

    let selectedTasks: SelectedTaskRow[];
    try {
      const result = await this.pool.query<SelectedTaskRow>(
        `WITH task_events AS (
           SELECT
             project,
             ${TASK_ID_SQL} AS task_id,
             NULLIF(BTRIM(context->>'assigned_to'), '') AS assigned_to,
             NULLIF(BTRIM(context->>'task_type'), '') AS task_type,
             ${TASK_STATUS_SQL} AS status,
             timestamp,
             event_id
           FROM events
           WHERE ${clauses.latestWhereSql}
         ),
         latest_tasks AS (
           SELECT DISTINCT ON (project, task_id)
             project,
             task_id,
             status,
             timestamp,
             event_id
           FROM task_events
           ORDER BY project, task_id, timestamp DESC, event_id DESC
         ),
         task_attributes AS (
           SELECT
             project,
             task_id,
             (ARRAY_AGG(assigned_to ORDER BY timestamp DESC, event_id DESC)
               FILTER (WHERE assigned_to IS NOT NULL))[1] AS assigned_to,
             (ARRAY_AGG(task_type ORDER BY timestamp DESC, event_id DESC)
               FILTER (WHERE task_type IS NOT NULL))[1] AS task_type
           FROM task_events
           GROUP BY project, task_id
         )
         SELECT
           latest_tasks.project,
           latest_tasks.task_id,
           COUNT(*) OVER () AS total_count
         FROM latest_tasks
         INNER JOIN task_attributes
           ON task_attributes.project = latest_tasks.project
          AND task_attributes.task_id = latest_tasks.task_id
         ${clauses.selectionWhereSql}
         ORDER BY latest_tasks.timestamp DESC, latest_tasks.event_id DESC
         LIMIT $${selectionValues.length}`,
        selectionValues,
      );
      selectedTasks = result.rows;
    } catch (error) {
      throw new TransientError("Failed to select task heads from Postgres.", {
        message: databaseMessage(error),
      });
    }

    if (selectedTasks.length === 0) {
      return {
        events: [],
        totalTasks: 0,
      };
    }

    const totalTasks = Number.parseInt(`${selectedTasks[0]?.total_count ?? 0}`, 10);
    const historyValues: unknown[] = [];
    const pairClauses = selectedTasks.map((task) => {
      historyValues.push(task.project);
      const projectParam = historyValues.length;
      historyValues.push(task.task_id);
      const taskParam = historyValues.length;
      return `(project = $${projectParam} AND (${TASK_ID_SQL}) = $${taskParam})`;
    });

    try {
      const result = await this.pool.query<EventRow>(
        `SELECT event_id, timestamp, project, source, type, content, context
         FROM events
         WHERE ${TASK_EVENT_TYPE_SQL}
           AND ${TASK_ID_SQL} IS NOT NULL
           AND (${pairClauses.join(" OR ")})
         ORDER BY timestamp ASC, event_id ASC`,
        historyValues,
      );

      return {
        events: result.rows.map(mapEventRow),
        totalTasks,
      };
    } catch (error) {
      throw new TransientError("Failed to read task history from Postgres.", {
        message: databaseMessage(error),
      });
    }
  }
}
