import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";

import { Pool } from "pg";

import { startRuntimeServer, type RunningServer } from "../../src/app/server.ts";

const databaseUrl = process.env.DATACORE_TEST_DATABASE_URL ?? "";
const apiKey = "tasks-slice3-test-api-key";
const encryptionKey = "tasks-slice3-test-encryption-key";
const defaultProject = `slice3-default-${randomUUID().slice(0, 8)}`;
const writeProject = `slice3-write-${randomUUID().slice(0, 8)}`;
const evidenceProject = `slice3-evidence-${randomUUID().slice(0, 8)}`;
let serverPort = 0; // OS-assigned; read back from the started server

let runtime: RunningServer | undefined;
let pool: Pool | undefined;

async function request(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`http://127.0.0.1:${serverPort}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
}

interface TaskEventRow {
  readonly content: string;
  readonly event_id: string;
  readonly source: string;
  readonly status: string;
  readonly timestamp: string;
  readonly type: string;
}

interface TaskView {
  readonly assigned_to?: string;
  readonly created_at: string;
  readonly event_count: number;
  readonly events: readonly TaskEventRow[];
  readonly project: string;
  readonly status: string;
  readonly summary: string;
  readonly task_id: string;
  readonly task_type?: string;
  readonly updated_at: string;
}

interface TasksListBody {
  readonly count: number;
  readonly project: string;
  readonly status_filter: string;
  readonly tasks: readonly TaskView[];
  readonly total_tasks: number;
}

interface EventEnvelopeBody {
  readonly content: string;
  readonly context?: Record<string, unknown>;
  readonly event_id: string;
  readonly project: string;
  readonly source: string;
  readonly timestamp: string;
  readonly type: string;
}

describe("Slice 3 task lifecycle (requires DATACORE_TEST_DATABASE_URL)", () => {
  beforeAll(async () => {
    if (!databaseUrl) {
      throw new Error(
        "DATACORE_TEST_DATABASE_URL is required for Slice 3 e2e coverage.",
      );
    }

    pool = new Pool({ connectionString: databaseUrl });
    runtime = await startRuntimeServer({
      databaseUrl,
      defaultProject,
      encryptionKey,
      httpApiKey: apiKey,
      httpPort: 0,
      searchBackend: "postgres",
      storageBackend: "postgres",
      taskEvidenceGateProjects: [evidenceProject],
    });
    serverPort = runtime.port;
  });

  afterAll(async () => {
    if (pool) {
      await pool.query("DELETE FROM projected_facts WHERE project = ANY($1::text[])", [
        [defaultProject, writeProject, evidenceProject],
      ]);
      await pool.query("SET datacore.allow_event_mutation = 'on'");
      await pool.query("DELETE FROM events WHERE project = ANY($1::text[])", [
        [defaultProject, writeProject, evidenceProject],
      ]);
      await pool.query("RESET datacore.allow_event_mutation");
    }
    await runtime?.shutdown();
    await pool?.end();
  });

  test("completion accepts one detailed entry per required key through HTTP and Postgres", async () => {
    const taskId = `evidence-prefix-${randomUUID().slice(0, 8)}`;
    const required = ["issue_captured_verbatim", "finding_ledger", "citation_verification"];
    const started = await request("/api/v1/tasks", {
      method: "POST",
      body: JSON.stringify({
        task_id: taskId, project: evidenceProject, source: "dc-dev-3",
        summary: "Verify detailed evidence coverage", phase: "implementation",
        context: { required_evidence: required, decision_ref: "ADR-evidence-prefix" },
      }),
    });
    expect(started.status).toBe(201);
    const incomplete = await request(`/api/v1/tasks/${taskId}`, {
      method: "PATCH",
      body: JSON.stringify({
        project: evidenceProject, source: "dc-dev-3", status: "completed", content: "Incomplete evidence",
        context: { evidence: required.map((key) => `${key}:   `) },
      }),
    });
    expect(incomplete.status).toBe(422);
    const completed = await request(`/api/v1/tasks/${taskId}`, {
      method: "PATCH",
      body: JSON.stringify({
        project: evidenceProject, source: "dc-dev-3", status: "completed", content: "Evidence recorded",
        context: { evidence: [
          "issue_captured_verbatim: issue #2, 3240 bytes in issue.md",
          "finding_ledger: ledger.md, 4 findings in 2 root-cause clusters",
          "citation_verification: 7/7 file:line references verified",
        ] },
      }),
    });
    expect(completed.status).toBe(200);
    expect(((await completed.json()) as EventEnvelopeBody).type).toBe("task_complete");
  });

  test("acceptance: GET /api/v1/tasks reflects current state derived from events", async () => {
    const taskIdA = `T-A-${randomUUID().slice(0, 8)}`;
    const taskIdB = `T-B-${randomUUID().slice(0, 8)}`;

    const unauthorized = await fetch(
      `http://127.0.0.1:${serverPort}/api/v1/tasks`,
      {
        body: JSON.stringify({
          source: "dc-dev-3",
          summary: "should be rejected",
          task_id: taskIdA,
        }),
        headers: { "content-type": "application/json" },
        method: "POST",
      },
    );
    expect(unauthorized.status).toBe(401);

    const startedA = await request("/api/v1/tasks", {
      body: JSON.stringify({
        assigned_to: "dc-dev-3",
        project: writeProject,
        source: "dc-dev-3",
        summary: "Slice 3 proof task A",
        task_id: taskIdA,
      }),
      method: "POST",
    });
    expect(startedA.status).toBe(201);
    const startedAEnv = (await startedA.json()) as EventEnvelopeBody;
    expect(startedAEnv.type).toBe("task_start");
    expect(startedAEnv.project).toBe(writeProject);

    const progressA = await request(`/api/v1/tasks/${taskIdA}`, {
      body: JSON.stringify({
        content: "halfway through slice 3",
        project: writeProject,
        source: "dc-dev-3",
        status: "in_progress",
      }),
      method: "PATCH",
    });
    expect(progressA.status).toBe(200);
    expect(((await progressA.json()) as EventEnvelopeBody).type).toBe(
      "task_update",
    );

    const completedA = await request(`/api/v1/tasks/${taskIdA}`, {
      body: JSON.stringify({
        content: "all green",
        project: writeProject,
        source: "dc-dev-3",
        status: "completed",
      }),
      method: "PATCH",
    });
    expect(completedA.status).toBe(200);
    expect(((await completedA.json()) as EventEnvelopeBody).type).toBe(
      "task_complete",
    );

    const startedB = await request("/api/v1/tasks", {
      body: JSON.stringify({
        assigned_to: "dc-dev-3",
        project: writeProject,
        source: "dc-dev-3",
        summary: "Slice 3 proof task B",
        task_id: taskIdB,
      }),
      method: "POST",
    });
    expect(startedB.status).toBe(201);

    const blockedB = await request(`/api/v1/tasks/${taskIdB}`, {
      body: JSON.stringify({
        content: "waiting on upstream dependency",
        project: writeProject,
        source: "dc-dev-3",
        status: "blocked",
      }),
      method: "PATCH",
    });
    expect(blockedB.status).toBe(200);
    expect(((await blockedB.json()) as EventEnvelopeBody).type).toBe(
      "task_block",
    );

    const allTasks = await request(
      `/api/v1/tasks?project=${encodeURIComponent(writeProject)}&status=all&limit=50`,
    );
    expect(allTasks.status).toBe(200);
    const allBody = (await allTasks.json()) as TasksListBody;
    expect(allBody.project).toBe(writeProject);

    const taskA = allBody.tasks.find((task) => task.task_id === taskIdA);
    const taskB = allBody.tasks.find((task) => task.task_id === taskIdB);
    expect(taskA).toBeDefined();
    expect(taskB).toBeDefined();
    expect(taskA?.status).toBe("completed");
    expect(taskB?.status).toBe("blocked");
    expect(taskA?.summary).toBe("Slice 3 proof task A");
    expect(taskB?.summary).toBe("Slice 3 proof task B");
    expect(taskA?.event_count).toBe(3);
    expect(taskB?.event_count).toBe(2);

    const completedOnly = await request(
      `/api/v1/tasks?project=${encodeURIComponent(writeProject)}&status=completed`,
    );
    const completedBody = (await completedOnly.json()) as TasksListBody;
    const completedIds = completedBody.tasks.map((task) => task.task_id);
    expect(completedIds).toContain(taskIdA);
    expect(completedIds).not.toContain(taskIdB);

    const blockedOnly = await request(
      `/api/v1/tasks?project=${encodeURIComponent(writeProject)}&status=blocked`,
    );
    const blockedBody = (await blockedOnly.json()) as TasksListBody;
    const blockedIds = blockedBody.tasks.map((task) => task.task_id);
    expect(blockedIds).toContain(taskIdB);
    expect(blockedIds).not.toContain(taskIdA);

    expect(taskA?.events.map((event) => event.type)).toEqual([
      "task_start",
      "task_update",
      "task_complete",
    ]);
    expect(taskB?.events.map((event) => event.type)).toEqual([
      "task_start",
      "task_block",
    ]);

    if (!pool) {
      throw new Error("Postgres pool was not initialized.");
    }

    const directCount = await pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count
         FROM events
        WHERE project = $1 AND type LIKE 'task_%'`,
      [writeProject],
    );
    expect(Number.parseInt(directCount.rows[0]!.count, 10)).toBe(5);

    const projectionExists = await pool.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1
           FROM information_schema.tables
          WHERE table_schema = 'public'
            AND table_name IN ('tasks', 'task_projection', 'task_state')
       ) AS exists`,
    );
    expect(projectionExists.rows[0]?.exists).toBe(false);
  });

  test("rejects unknown status values with the shared error envelope", async () => {
    const response = await request(
      `/api/v1/tasks?project=${encodeURIComponent(writeProject)}&status=bogus`,
    );
    expect(response.status).toBe(422);
    const body = (await response.json()) as {
      error: { class: string; message: string };
    };
    expect(body.error.class).toBe("configuration_error");
    expect(body.error.message).toContain("status");
  });

  test("requires summary and task_id on POST /api/v1/tasks", async () => {
    const missingSummary = await request("/api/v1/tasks", {
      body: JSON.stringify({
        project: writeProject,
        source: "dc-dev-3",
        task_id: `T-missing-${randomUUID().slice(0, 8)}`,
      }),
      method: "POST",
    });
    expect(missingSummary.status).toBe(422);

    const missingTaskId = await request("/api/v1/tasks", {
      body: JSON.stringify({
        project: writeProject,
        source: "dc-dev-3",
        summary: "no task id",
      }),
      method: "POST",
    });
    expect(missingTaskId.status).toBe(422);

    const whitespaceProject = await request("/api/v1/tasks", {
      body: JSON.stringify({
        project: "   ",
        source: "dc-dev-3",
        summary: "whitespace project should fail",
        task_id: `T-whitespace-${randomUUID().slice(0, 8)}`,
      }),
      method: "POST",
    });
    expect(whitespaceProject.status).toBe(422);
    const whitespaceProjectPayload = (await whitespaceProject.json()) as {
      error: { detail?: { field?: string } };
    };
    expect(whitespaceProjectPayload.error.detail?.field).toBe("project");
  });

  test("implementation tasks must link to prior design or decision work before becoming runnable", async () => {
    const rejectedTaskId = `T-impl-reject-${randomUUID().slice(0, 8)}`;
    const acceptedTaskId = `T-impl-accept-${randomUUID().slice(0, 8)}`;

    const rejected = await request("/api/v1/tasks", {
      body: JSON.stringify({
        project: writeProject,
        source: "dc-dev-3",
        summary: "implementation without linkage",
        task_id: rejectedTaskId,
        context: {
          phase: "implementation",
        },
      }),
      method: "POST",
    });
    expect(rejected.status).toBe(422);
    const rejectedBody = (await rejected.json()) as {
      error: { message: string };
    };
    expect(rejectedBody.error.message).toBe(
      "Implementation tasks cannot become runnable until they link to prior design or decision work.",
    );

    const accepted = await request("/api/v1/tasks", {
      body: JSON.stringify({
        project: writeProject,
        source: "dc-dev-3",
        summary: "implementation with ADR linkage",
        task_id: acceptedTaskId,
        context: {
          decision_ref: "ADR-e2e-implementation",
          phase: "implementation",
        },
      }),
      method: "POST",
    });
    expect(accepted.status).toBe(201);
    const acceptedBody = (await accepted.json()) as EventEnvelopeBody;
    expect(acceptedBody.type).toBe("task_start");
    expect(acceptedBody.context?.decision_ref).toBe("ADR-e2e-implementation");
  });

  test("review verdicts are recorded explicitly and surface through task team state", async () => {
    const implementationTaskId = `T-impl-review-${randomUUID().slice(0, 8)}`;
    const reviewTaskId = `T-review-${randomUUID().slice(0, 8)}`;

    const startedImplementation = await request("/api/v1/tasks", {
      body: JSON.stringify({
        assigned_to: "dc-dev-3",
        project: writeProject,
        source: "dc-dev-3",
        summary: "implementation pending review",
        task_id: implementationTaskId,
        context: {
          decision_ref: "ADR-review-flow",
          phase: "implementation",
        },
      }),
      method: "POST",
    });
    expect(startedImplementation.status).toBe(201);

    const startedReview = await request("/api/v1/tasks", {
      body: JSON.stringify({
        assigned_to: "reviewer-1",
        project: writeProject,
        source: "reviewer-1",
        summary: "review the implementation",
        task_id: reviewTaskId,
        context: {
          phase: "review",
          review_for: implementationTaskId,
        },
      }),
      method: "POST",
    });
    expect(startedReview.status).toBe(201);

    const verdict = await request("/api/v1/task-review-verdicts", {
      body: JSON.stringify({
        content: "Please add retry coverage before approval.",
        evidence: ["review_note", "diff_link"],
        project: writeProject,
        source: "reviewer-1",
        task_id: reviewTaskId,
        verdict: "rework_requested",
      }),
      method: "POST",
    });
    expect(verdict.status).toBe(201);
    const verdictBody = (await verdict.json()) as {
      accepted_verdict: string;
      current_status: string;
      event: EventEnvelopeBody;
      review_for: string;
      task_id: string;
    };
    expect(verdictBody.accepted_verdict).toBe("rework_requested");
    expect(verdictBody.current_status).toBe("created");
    expect(verdictBody.event.type).toBe("task_review_verdict");
    expect(verdictBody.review_for).toBe(implementationTaskId);
    expect(verdictBody.task_id).toBe(reviewTaskId);

    const teamState = await request(
      `/api/v1/task-team-state?project=${encodeURIComponent(writeProject)}&task_id=${encodeURIComponent(reviewTaskId)}`,
    );
    expect(teamState.status).toBe(200);
    const teamStateBody = (await teamState.json()) as {
      lifecycle_readiness: {
        blockers: Array<{
          category: string;
          reason: string;
        }>;
        ready: boolean;
        summary: string;
      };
      latest_review_verdict: {
        content: string;
        evidence: string[];
        event_id: string;
        source: string;
        timestamp: string;
        verdict: string;
      } | null;
      review_for: string | null;
      task_id: string;
    };
    expect(teamStateBody.review_for).toBe(implementationTaskId);
    expect(teamStateBody.task_id).toBe(reviewTaskId);
    expect(teamStateBody.lifecycle_readiness).toEqual({
      blockers: [
        {
          category: "no_eligible_worker",
          reason: 'Assigned worker "reviewer-1" is not registered in Datacore.',
        },
      ],
      ready: false,
      summary: 'Assigned worker "reviewer-1" is not registered in Datacore.',
    });
    expect(teamStateBody.latest_review_verdict).toEqual({
      content: "Please add retry coverage before approval.",
      evidence: ["review_note", "diff_link"],
      event_id: verdictBody.event.event_id,
      source: "reviewer-1",
      timestamp: verdictBody.event.timestamp,
      verdict: "rework_requested",
    });
  });

  test("front-door lifecycle actions are recorded explicitly without changing task status", async () => {
    const taskId = `T-action-${randomUUID().slice(0, 8)}`;

    const started = await request("/api/v1/tasks", {
      body: JSON.stringify({
        assigned_to: "dc-dev-3",
        project: writeProject,
        source: "dc-dev-3",
        summary: "front-door action task",
        task_id: taskId,
      }),
      method: "POST",
    });
    expect(started.status).toBe(201);

    const action = await request("/api/v1/task-actions", {
      body: JSON.stringify({
        action: "continue",
        project: writeProject,
        source: "claude-desktop",
        task_id: taskId,
      }),
      method: "POST",
    });
    expect(action.status).toBe(201);
    const actionBody = (await action.json()) as {
      accepted_action: string;
      current_assigned_to: string | null;
      current_status: string;
      event: EventEnvelopeBody;
      requested_assigned_to: string | null;
      task_id: string;
    };
    expect(actionBody.accepted_action).toBe("continue");
    expect(actionBody.current_assigned_to).toBe("dc-dev-3");
    expect(actionBody.current_status).toBe("created");
    expect(actionBody.event.type).toBe("task_action_request");
    expect(actionBody.event.context?.action).toBe("continue");
    expect(actionBody.event.context?.status).toBe("created");
    expect(actionBody.task_id).toBe(taskId);
    expect(actionBody.requested_assigned_to).toBeNull();

    const listed = await request(
      `/api/v1/tasks?project=${encodeURIComponent(writeProject)}&task_id=${encodeURIComponent(taskId)}&status=all`,
    );
    expect(listed.status).toBe(200);
    const listedBody = (await listed.json()) as TasksListBody;
    expect(listedBody.tasks).toHaveLength(1);
    expect(listedBody.tasks[0]?.status).toBe("created");
    expect(listedBody.tasks[0]?.event_count).toBe(2);
    expect(listedBody.tasks[0]?.events.map((event) => event.type)).toEqual([
      "task_start",
      "task_action_request",
    ]);

    const missingTask = await request("/api/v1/task-actions", {
      body: JSON.stringify({
        action: "continue",
        project: writeProject,
        source: "claude-desktop",
        task_id: `T-missing-${randomUUID().slice(0, 8)}`,
      }),
      method: "POST",
    });
    expect(missingTask.status).toBe(404);
  });

  test("assigned_to and task_type filters follow replay semantics, not latest-row nulls", async () => {
    const taskId = `T-filter-${randomUUID().slice(0, 8)}`;

    const started = await request("/api/v1/tasks", {
      body: JSON.stringify({
        assigned_to: "dc-dev-3",
        project: writeProject,
        source: "dc-dev-3",
        summary: "filter semantics task",
        task_id: taskId,
        task_type: "review",
      }),
      method: "POST",
    });
    expect(started.status).toBe(201);

    const progressed = await request(`/api/v1/tasks/${taskId}`, {
      body: JSON.stringify({
        content: "latest row intentionally omits assignee and task type",
        project: writeProject,
        source: "dc-dev-3",
        status: "in_progress",
      }),
      method: "PATCH",
    });
    expect(progressed.status).toBe(200);

    const allTasks = await request(
      `/api/v1/tasks?project=${encodeURIComponent(writeProject)}&status=all&task_id=${encodeURIComponent(taskId)}`,
    );
    expect(allTasks.status).toBe(200);
    const allTasksPayload = (await allTasks.json()) as TasksListBody;
    expect(allTasksPayload.tasks).toHaveLength(1);
    expect(allTasksPayload.tasks[0]?.assigned_to).toBe("dc-dev-3");
    expect(allTasksPayload.tasks[0]?.task_type).toBe("review");

    const assignedFilter = await request(
      `/api/v1/tasks?project=${encodeURIComponent(writeProject)}&status=all&task_id=${encodeURIComponent(taskId)}&assigned_to=${encodeURIComponent("dc-dev-3")}`,
    );
    expect(assignedFilter.status).toBe(200);
    const assignedFilterPayload = (await assignedFilter.json()) as TasksListBody;
    expect(assignedFilterPayload.tasks.map((task) => task.task_id)).toEqual([taskId]);
    expect(assignedFilterPayload.tasks[0]?.assigned_to).toBe("dc-dev-3");

    const typeFilter = await request(
      `/api/v1/tasks?project=${encodeURIComponent(writeProject)}&status=all&task_id=${encodeURIComponent(taskId)}&task_type=${encodeURIComponent("review")}`,
    );
    expect(typeFilter.status).toBe(200);
    const typeFilterPayload = (await typeFilter.json()) as TasksListBody;
    expect(typeFilterPayload.tasks.map((task) => task.task_id)).toEqual([taskId]);
    expect(typeFilterPayload.tasks[0]?.task_type).toBe("review");
  });

  test("keeps identical task ids separate across projects and rejects unknown fields", async () => {
    const sharedTaskId = `T-shared-${randomUUID().slice(0, 8)}`;

    const unexpectedField = await request("/api/v1/tasks", {
      body: JSON.stringify({
        project: writeProject,
        source: "dc-dev-3",
        summary: "should fail",
        task_id: sharedTaskId,
        unexpected: true,
      }),
      method: "POST",
    });
    expect(unexpectedField.status).toBe(422);
    const unexpectedFieldPayload = (await unexpectedField.json()) as {
      error: { detail?: { field?: string } };
    };
    expect(unexpectedFieldPayload.error.detail?.field).toBe("unexpected");

    expect(
      (
        await request("/api/v1/tasks", {
          body: JSON.stringify({
            project: writeProject,
            source: "dc-dev-3",
            summary: "write project task",
            task_id: sharedTaskId,
          }),
          method: "POST",
        })
      ).status,
    ).toBe(201);

    expect(
      (
        await request("/api/v1/tasks", {
          body: JSON.stringify({
            project: defaultProject,
            source: "dc-dev-3",
            summary: "default project task",
            task_id: sharedTaskId,
          }),
          method: "POST",
        })
      ).status,
    ).toBe(201);

    const list = await request(
      `/api/v1/tasks?project=*&status=all&task_id=${encodeURIComponent(sharedTaskId)}`,
    );
    expect(list.status).toBe(200);
    const listPayload = (await list.json()) as TasksListBody;
    expect(listPayload.total_tasks).toBe(2);
    expect(
      listPayload.tasks
        .map((task) => ({
          project: task.project,
          summary: task.summary,
          task_id: task.task_id,
        }))
        .sort((left, right) => left.project.localeCompare(right.project)),
    ).toEqual([
      {
        project: defaultProject,
        summary: "default project task",
        task_id: sharedTaskId,
      },
      {
        project: writeProject,
        summary: "write project task",
        task_id: sharedTaskId,
      },
    ]);

    const wildcardTeamState = await request(
      `/api/v1/task-team-state?project=*&task_id=${encodeURIComponent(sharedTaskId)}`,
    );
    expect(wildcardTeamState.status).toBe(409);
    const wildcardTeamStatePayload = (await wildcardTeamState.json()) as {
      error: { detail?: { matching_projects?: string[] } };
    };
    expect(wildcardTeamStatePayload.error.detail?.matching_projects?.sort()).toEqual([
      defaultProject,
      writeProject,
    ].sort());

    const wildcardAction = await request("/api/v1/task-actions", {
      body: JSON.stringify({
        action: "continue",
        project: "*",
        source: "claude-desktop",
        task_id: sharedTaskId,
      }),
      method: "POST",
    });
    expect(wildcardAction.status).toBe(409);
  });
});
