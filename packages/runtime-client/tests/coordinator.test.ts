import { describe, expect, test } from "bun:test";
import { RUNTIME_TASKS_PATH } from "@datacore/runtime-contracts";
import { CoordinatorRuntimeClient } from "../src/coordinator.ts";
import { createRuntimeTestScope, encodeJsonHeaders } from "./client-test-fixtures.ts";

const startServer = createRuntimeTestScope();

describe("@datacore/runtime-client Coordinator Runtime client", () => {
test("coordinator client exercises the shared task and event transport surface", async () => {
    const runtime = await startServer();

    const client = new CoordinatorRuntimeClient({
      bearerToken: runtime.coordinatorToken,
      projectScope: "pkg-runtime-client",
      taskScanLimit: 10,
      url: runtime.baseUrl,
    });

    const taskCreate = await fetch(new URL(RUNTIME_TASKS_PATH, runtime.baseUrl), {
      body: JSON.stringify({
        source: "coordinator-agent",
        summary: "Package-owned runtime client task proof",
        task_id: "PKG-1",
      }),
      headers: encodeJsonHeaders(runtime.coordinatorToken),
      method: "POST",
    });
    expect(taskCreate.status).toBe(201);

    const runnable = await client.listRunnableTasks();
    expect(runnable).toHaveLength(1);
    expect(runnable[0]?.task_id).toBe("PKG-1");

    const claim = await client.claimTask({ project: "pkg-runtime-client", taskId: "PKG-1" });
    expect(claim.taskId).toBe("PKG-1");

    const teamState = await client.getTaskTeamState({ project: "pkg-runtime-client", taskId: "PKG-1" });
    expect(teamState.taskId).toBe("PKG-1");
    expect(teamState.wakeReadiness.state).toBe("leased");

    const released = await client.releaseTaskClaim({
      leaseId: claim.leaseId,
      project: "pkg-runtime-client",
      taskId: "PKG-1",
    });
    expect(released.releasedAt).toBeString();

    const event = await client.appendEvent({
      content: "Package-owned runtime client note",
      forwardedAgentId: "codex-worker",
      project: "pkg-runtime-client",
      source: "coordinator-agent",
      type: "note",
    });
    expect(event.context).toMatchObject({
      authenticated_agent_id: "coordinator-agent",
      forwarded_agent_id: "codex-worker",
    });

    await client.appendEvent({
      content: "Worker session opened",
      context: {
        external_session_id: "codex-thread-1",
        last_used_at: "2026-05-02T00:00:00.000Z",
        opened_at: "2026-05-02T00:00:00.000Z",
        resume_supported: true,
        state: "active",
        task_id: "PKG-1",
        tool: "codex",
      },
      project: "pkg-runtime-client",
      source: "coordinator-agent",
      type: "worker_session",
    });

    const events = await client.listEvents({ type: "note" });
    expect(events).toHaveLength(1);
    expect(events[0]?.content).toBe("Package-owned runtime client note");

    const sessions = await client.listWorkerSessions({
      ownerAgent: "coordinator-agent",
      state: "active",
      taskId: "PKG-1",
      tool: "codex",
    });
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({
      externalSessionId: "codex-thread-1",
      ownerAgent: "coordinator-agent",
      taskId: "PKG-1",
      tool: "codex",
    });

    const candidates = await client.listMemoryCompressionCandidates({
      memoryKind: "observation",
      redactionState: "redacted",
      source: "claude-code",
    });
    expect(candidates.candidates[0]).toMatchObject({
      candidateId: "memory:event-1",
      compressionRecommended: true,
      filters: {
        memoryKind: "observation",
        redactionState: "redacted",
        source: "claude-code",
      },
      uncompressedEventIds: ["event-1"],
    });

    const scheduled = await client.startTask({
      context: {
        memory_compression: {
          event_ids: ["event-1"],
          retrieval: "memory",
        },
      },
      project: "pkg-runtime-client",
      source: "coordinator-agent",
      summary: "Compress memory",
      taskId: "PKG-MEMORY",
      taskType: "memory.compression",
    });
    expect(scheduled.context?.task_type).toBe("memory.compression");
    const memoryTasks = await client.listTasks({
      status: "all",
      taskType: "memory.compression",
    });
    expect(memoryTasks.map((task) => task.task_id)).toContain("PKG-MEMORY");
  });
test("updateTask returns mapped task events and forwards agent identity", async () => {
    const runtime = await startServer();
    const client = new CoordinatorRuntimeClient({
      bearerToken: runtime.coordinatorToken,
      projectScope: "pkg-runtime-client",
      taskScanLimit: 10,
      url: runtime.baseUrl,
    });

    await client.startTask({
      source: "coordinator-agent",
      project: "pkg-runtime-client",
      summary: "Close the loop",
      taskId: "PKG-UPDATE",
      taskType: "codex_dispatch",
    });

    const updated = await client.updateTask({
      content: "Done.",
      context: {
        metadata: { resolution: "applied" },
      },
      forwardedAgentId: "codex-worker",
      project: "pkg-runtime-client",
      source: "coordinator-agent",
      status: "completed",
      taskId: "PKG-UPDATE",
      taskType: "codex_dispatch",
    });

    expect(updated).toMatchObject({
      content: "Done.",
      context: {
        authenticated_agent_id: "coordinator-agent",
        forwarded_agent_id: "codex-worker",
        metadata: { resolution: "applied" },
        status: "completed",
        task_id: "PKG-UPDATE",
        task_type: "codex_dispatch",
      },
      eventId: expect.any(String),
      project: "pkg-runtime-client",
      source: "coordinator-agent",
      type: "task_complete",
    });

    const tasks = await client.listTasks({
      status: "all",
      taskId: "PKG-UPDATE",
    });
    expect(tasks).toHaveLength(1);
    expect(tasks[0]?.status).toBe("completed");
  });
test("applies constructor project scope only to project-aware list methods", async () => {
    const runtime = await startServer();
    const client = new CoordinatorRuntimeClient({
      bearerToken: runtime.coordinatorToken,
      projectScope: "constructor-project",
      taskScanLimit: 10,
      url: runtime.baseUrl,
    });

    await client.startTask({
      source: "coordinator-agent",
      project: "constructor-project",
      summary: "Constructor-scoped task",
      taskId: "PKG-SCOPED",
    });
    await client.appendEvent({
      content: "Constructor-scoped note",
      project: "constructor-project",
      source: "coordinator-agent",
      type: "note",
    });

    const tasks = await client.listTasks({ status: "all" });
    const events = await client.listEvents({ type: "note" });
    const teamState = await client.getTaskTeamState({ project: "constructor-project", taskId: "PKG-SCOPED" });

    expect(tasks.map((task) => task.project)).toEqual(["constructor-project"]);
    expect(events.map((event) => event.project)).toEqual(["constructor-project"]);
    expect(teamState.project).toBe("constructor-project");
  });
test("listRunnableTasks applies the optional dispatch filter after the runnable-status check", async () => {
    const runtime = await startServer();
    const project = "pkg-runtime-client";

    // Seed two tasks: one matching the filter, one not.
    for (const seed of [
      { task_id: "FILTER-PASS", task_type: "codex_dispatch" },
      { task_id: "FILTER-DROP", task_type: "memory.compression" },
    ]) {
      const created = await fetch(new URL(RUNTIME_TASKS_PATH, runtime.baseUrl), {
        body: JSON.stringify({
          source: "coordinator-agent",
          summary: `seed for ${seed.task_id}`,
          task_id: seed.task_id,
          task_type: seed.task_type,
        }),
        headers: encodeJsonHeaders(runtime.coordinatorToken),
        method: "POST",
      });
      expect(created.status).toBe(201);
    }

    // Baseline: no filter -> both tasks visible (proves bit-identical to ADR-0016 unset case).
    const unfilteredClient = new CoordinatorRuntimeClient({
      bearerToken: runtime.coordinatorToken,
      projectScope: project,
      taskScanLimit: 10,
      url: runtime.baseUrl,
    });
    const unfiltered = await unfilteredClient.listRunnableTasks();
    expect(unfiltered.map((task) => task.task_id).sort()).toEqual([
      "FILTER-DROP",
      "FILTER-PASS",
    ]);

    // Filtered: predicate keeps only codex_dispatch tasks.
    const filteredClient = new CoordinatorRuntimeClient({
      bearerToken: runtime.coordinatorToken,
      dispatchFilter: (task) => task.task_type === "codex_dispatch",
      projectScope: project,
      taskScanLimit: 10,
      url: runtime.baseUrl,
    });
    const filtered = await filteredClient.listRunnableTasks();
    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.task_id).toBe("FILTER-PASS");

    // Predicate that rejects everything -> empty result, but no error.
    const rejectAllClient = new CoordinatorRuntimeClient({
      bearerToken: runtime.coordinatorToken,
      dispatchFilter: () => false,
      projectScope: project,
      taskScanLimit: 10,
      url: runtime.baseUrl,
    });
    expect(await rejectAllClient.listRunnableTasks()).toHaveLength(0);
  });
});
