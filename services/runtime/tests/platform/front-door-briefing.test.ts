import { describe, expect, test } from "bun:test";
import { ROLE_GUIDANCE_CONTRACT } from "../../src/features/memory/access-patterns.ts";

import { FrontDoorBriefingService } from "../../src/features/front-door/briefing.ts";

describe("FrontDoorBriefingService", () => {
  test("uses each task project when expanding wildcard task team state", async () => {
    const teamStateCalls: Array<{ project?: string; taskId: string }> = [];
    const service = new FrontDoorBriefingService(
      {
        async listTasks(input: Record<string, unknown>) {
          expect(input).toMatchObject({ project: "*", status: "active" });
          return {
            count: 2,
            project: "*",
            statusFilter: "active",
            tasks: [
              { project: "project-a", taskId: "task-a", status: "created", summary: "A", updatedAt: "2026-05-07T00:00:00Z" },
              { project: "project-b", taskId: "task-b", status: "created", summary: "B", updatedAt: "2026-05-07T00:00:00Z" },
            ],
            totalTasks: 2,
          };
        },
        async getTaskTeamState(input: { project?: string; taskId: string }) {
          teamStateCalls.push(input);
          return {
            currentAssignedTo: undefined,
            eligibleWorkers: [],
            latestActionRequest: undefined,
            latestReviewVerdict: undefined,
            lease: undefined,
            lifecycleReadiness: { blockers: [], ready: true, summary: "ready" },
            phase: undefined,
            project: input.project ?? "missing",
            reviewFor: undefined,
            reworkOf: undefined,
            status: "created",
            taskId: input.taskId,
            taskType: undefined,
            wakeReadiness: { reason: "ready", state: "ready" },
            workerPresenceSource: { status: "loaded" },
          };
        },
      } as any,
      {
        async listFacts() {
          return { results: [] };
        },
      } as any,
      {
        // The briefing takes one snapshot and threads it through every worker
        // read so a single response cannot contradict itself about liveness.
        // ADR 0028: the briefing resolves through table state first, so the
        // double provides the resolving method the production path calls.
        async resolveSnapshot() {
          return { presence: { status: "loaded" }, registry: { status: "loaded" }, workers: [] };
        },
        listWorkers() {
          return { presenceSource: { contract: "test" }, workers: [] };
        },
      } as any,
    );

    await service.assembleBriefing({ frontDoorIdentity: "front-door@test", project: "*" });

    expect(teamStateCalls).toEqual([
      { project: "project-a", taskId: "task-a" },
      { project: "project-b", taskId: "task-b" },
    ]);
  });

  test("task_id briefings include completed tasks by requesting all statuses", async () => {
    let listInput: Record<string, unknown> | undefined;
    const service = new FrontDoorBriefingService(
      {
        async listTasks(input: Record<string, unknown>) {
          listInput = input;
          return { count: 0, project: "project-a", statusFilter: "all", tasks: [], totalTasks: 0 };
        },
        async getTaskTeamState() {
          throw new Error("no task state expected without matching tasks");
        },
      } as any,
      { async listFacts() { return { results: [] }; } } as any,
      { async resolveSnapshot() { return { presence: { status: "loaded" }, registry: { status: "loaded" }, workers: [] }; }, listWorkers() { return { presenceSource: { contract: "test" }, workers: [] }; } } as any,
    );

    await service.assembleBriefing({
      frontDoorIdentity: "front-door@test",
      project: "project-a",
      taskId: "completed-task",
    });

    expect(listInput).toMatchObject({ project: "project-a", status: "all", taskId: "completed-task" });
  });

  test("compact briefing omits verbose worker detail and worker catalog by value", async () => {
    const worker = {
      agentId: "codex-worker@gpt-6-luna",
      cli: "codex",
      lastHeartbeatAt: "2026-05-07T00:00:00Z",
      live: true,
      livenessReason: "Repeated heartbeat reason",
      livenessState: "heartbeat_live",
      modelAlias: "gpt-6-luna",
      registered: true,
      staleAfterSeconds: 30,
    };
    const service = new FrontDoorBriefingService(
      {
        async listTasks() {
          return {
            count: 1,
            project: "project-a",
            statusFilter: "active",
            tasks: [
              {
                project: "project-a",
                status: "created",
                summary: "A",
                taskId: "task-a",
                updatedAt: "2026-05-07T00:00:00Z",
              },
            ],
            totalTasks: 1,
          };
        },
        async getTaskTeamState(input: { project?: string; taskId: string }) {
          return {
            currentAssignedTo: undefined,
            eligibleWorkers: [worker],
            latestActionRequest: undefined,
            latestReviewVerdict: undefined,
            lease: undefined,
            lifecycleReadiness: { blockers: [], ready: true, summary: "ready" },
            phase: "implementation",
            project: input.project ?? "project-a",
            reviewFor: undefined,
            reworkOf: undefined,
            status: "created",
            summary: "A",
            taskId: input.taskId,
            taskType: undefined,
            wakeReadiness: { reason: "ready", state: "ready" },
            workerPresenceSource: { status: "loaded" },
          };
        },
      } as any,
      { async listFacts() { return { results: [] }; } } as any,
      {
        async resolveSnapshot() {
          return { presence: { status: "loaded" }, registry: { status: "loaded" }, workers: [worker] };
        },
        listWorkers() {
          return { presenceSource: { contract: "test" }, workers: [worker] };
        },
      } as any,
    );

    const result = await service.assembleBriefing({
      frontDoorIdentity: "front-door@test",
      project: "project-a",
      responseMode: "compact",
    });

    expect(result.role_guidance).toEqual({
      assignment_patterns: expect.any(Object),
      contract: ROLE_GUIDANCE_CONTRACT,
      worker_catalog_ref: "front_door_briefing(response_mode=full).role_guidance.worker_catalog",
    });
    expect(result.workers).toEqual([
      {
        agent_id: "codex-worker@gpt-6-luna",
        cli: "codex",
        live: true,
        liveness_state: "heartbeat_live",
        model_alias: "gpt-6-luna",
      },
    ]);
    expect(result.worker_summary).toMatchObject({
      by_liveness_state: { heartbeat_live: 1 },
      live_count: 1,
      registered_count: 1,
      total: 1,
    });
    expect(result.task_team_states).toEqual([
      expect.objectContaining({
        eligible_workers_summary: expect.objectContaining({ live_count: 1 }),
      }),
    ]);
  });
});

describe("FrontDoorBriefingService — explicit project required (ADR 0019)", () => {
  function makeService() {
    const capturedListTasksProject: Array<string | undefined> = [];
    const capturedListFactsProjects: Array<string | undefined> = [];
    const service = new FrontDoorBriefingService(
      {
        async listTasks(input: Record<string, unknown>) {
          capturedListTasksProject.push(input.project as string | undefined);
          return { count: 0, project: input.project ?? "none", statusFilter: "active", tasks: [], totalTasks: 0 };
        },
        async getTaskTeamState() {
          return {
            currentAssignedTo: undefined, eligibleWorkers: [], latestActionRequest: undefined,
            latestReviewVerdict: undefined, lease: undefined,
            lifecycleReadiness: { blockers: [], ready: true, summary: "ready" },
            phase: undefined, project: "test", reviewFor: undefined, reworkOf: undefined,
            status: "created", taskId: "x", taskType: undefined,
            wakeReadiness: { reason: "ready", state: "ready" },
            workerPresenceSource: { status: "loaded" },
          };
        },
      } as any,
      {
        async listFacts(input: Record<string, unknown>) {
          capturedListFactsProjects.push(input.project as string | undefined);
          return { results: [] };
        },
      } as any,
      { async resolveSnapshot() { return { presence: { status: "loaded" }, registry: { status: "loaded" }, workers: [] }; }, listWorkers() { return { presenceSource: { contract: "test" }, workers: [] }; } } as any,
    );
    return { service, capturedListTasksProject, capturedListFactsProjects };
  }

  test("uses the explicit project provided by the caller", async () => {
    const { service, capturedListTasksProject } = makeService();
    await service.assembleBriefing({ frontDoorIdentity: "front-door@test", project: "explicit-proj" });
    expect(capturedListTasksProject[0]).toBe("explicit-proj");
  });

  test("throws when project is omitted instead of selecting a default", async () => {
    const { service, capturedListTasksProject } = makeService();
    await expect(
      service.assembleBriefing({ frontDoorIdentity: "front-door@test" }),
    ).rejects.toThrow(/"project" is required/);
    expect(capturedListTasksProject).toHaveLength(0);
  });

  test("accepts an explicit wildcard project for cross-project views", async () => {
    const { service, capturedListTasksProject } = makeService();
    await service.assembleBriefing({ frontDoorIdentity: "front-door@test", project: "*" });
    expect(capturedListTasksProject[0]).toBe("*");
  });
});
