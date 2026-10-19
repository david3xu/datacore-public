import { describe, expect, test } from "bun:test";

import { ACTIVE_TASK_STATUSES } from "@datacore/lifecycle-vocabulary";
import { buildTaskSelectionClauses } from "../../src/adapters/storage/postgres/task-sql.js";

describe("Postgres task selection", () => {
  test("uses the canonical active task statuses", () => {
    const clauses = buildTaskSelectionClauses({
      limit: 100,
      projects: ["project-a"],
      statusFilter: "active",
    });

    expect(clauses.values).toEqual([["project-a"], ACTIVE_TASK_STATUSES]);
    expect(clauses.selectionWhereSql).toBe("WHERE status = ANY($2::text[])");
  });
});
