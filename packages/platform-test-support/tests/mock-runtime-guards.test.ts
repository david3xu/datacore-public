// Tests task-write guard parity between the mock and Runtime.
import { describe, expect, test } from "bun:test";

import {
  RUNTIME_EVENTS_PATH,
  RUNTIME_TASKS_PATH,
  RUNTIME_TASK_CLAIMS_PATH,
  RUNTIME_TASK_CLAIMS_RELEASE_PATH,
} from "@datacore/runtime-contracts/runtime-http-paths";

import {
  createMockRuntimeTestScope,
  type MockRuntimeServer,
} from "./helpers/mock-runtime.js";

const startMockRuntimeForTest = createMockRuntimeTestScope([]);
const startEvidenceGatedMockRuntimeForTest = createMockRuntimeTestScope(["evidence-gate-project"]);
const currentSourceGateProject = "pkg-test-support";
const startDriftedCurrentSourceMockRuntimeForTest = createMockRuntimeTestScope([], {
  runtimeCurrentSource: {
    diagnostic: "The mock Runtime is using stale source.",
    image: "datacore-runtime:test-stale",
    status: "drifted",
    version: "0.0.0-test",
  },
  runtimeCurrentSourceGateProjects: [currentSourceGateProject],
});
const startUnknownCurrentSourceMockRuntimeForTest = createMockRuntimeTestScope([], {
  runtimeCurrentSource: {
    diagnostic: "The mock Runtime source status is not configured.",
    status: "unknown",
    version: "0.0.0-test",
  },
  runtimeCurrentSourceGateProjects: [currentSourceGateProject],
});
const startCurrentSourceMockRuntimeForTest = createMockRuntimeTestScope([], {
  runtimeCurrentSource: {
    image: "datacore-runtime:test-current",
    status: "current-source",
    version: "0.0.0-test",
  },
  runtimeCurrentSourceGateProjects: [currentSourceGateProject],
});

// The mock must refuse what the Runtime refuses (Stage 0b.1 of the codebase
// remediation plan): suites that ran against a lax mock passed while
// production refused the same writes.
describe("mock runtime task write guards mirror the Runtime", () => {
  const bootstrapKey = "pkg-test-support-bootstrap";

  async function post(
    runtime: MockRuntimeServer,
    path: string,
    body: Record<string, unknown>,
  ): Promise<Response> {
    return await fetch(new URL(path, runtime.baseUrl), {
      body: JSON.stringify(body),
      headers: {
        Authorization: `Bearer ${bootstrapKey}`,
        "Content-Type": "application/json",
      },
      method: "POST",
    });
  }

  async function patch(
    runtime: MockRuntimeServer,
    taskId: string,
    body: Record<string, unknown>,
  ): Promise<Response> {
    return await fetch(new URL(`${RUNTIME_TASKS_PATH}/${taskId}`, runtime.baseUrl), {
      body: JSON.stringify(body),
      headers: {
        Authorization: `Bearer ${bootstrapKey}`,
        "Content-Type": "application/json",
      },
      method: "PATCH",
    });
  }

  test("completion evidence gates match declared evidence to project-scoped task links", async () => {
    const runtime = await startEvidenceGatedMockRuntimeForTest();
    const taskId = "GUARD-EVIDENCE-GATE";
    const project = "evidence-gate-project";
    const requiredEvidence = ["code_change", "code_graph_updated", "lesson_ref"];
    const evidence = [
      "code_change: updated the implementation",
      "code_graph_updated: recorded the changed function",
      "lesson_ref: captured the lifecycle lesson",
    ];

    const started = await post(runtime, RUNTIME_TASKS_PATH, {
      context: { decision_ref: "ADR-evidence-gate", phase: "implementation", required_evidence: requiredEvidence },
      project,
      source: "bootstrap",
      summary: "Exercise project-scoped completion evidence.",
      task_id: taskId,
    });
    expect(started.status).toBe(201);

    const updateWithoutEvidence = await patch(runtime, taskId, {
      content: "Complete without evidence.",
      project,
      source: "worker",
      status: "completed",
    });
    expect(updateWithoutEvidence.status).toBe(422);
    expect(await updateWithoutEvidence.json()).toEqual({
      error: "Task cannot be completed until all required_evidence entries are present.",
    });

    const completionContext = { evidence, task_id: taskId };
    const updateWithoutLinkedArtifacts = await patch(runtime, taskId, {
      content: "Evidence labels without linked Runtime artifacts.",
      context: completionContext,
      project,
      source: "worker",
      status: "completed",
    });
    expect(updateWithoutLinkedArtifacts.status).toBe(422);
    expect(await updateWithoutLinkedArtifacts.json()).toEqual({
      error: "Task cannot be completed until graph-backed required_evidence entries have matching Runtime graph events.",
    });

    const genericCompletion = await post(runtime, RUNTIME_EVENTS_PATH, {
      content: "Generic completion must use the same evidence gate.",
      context: { ...completionContext, status: "completed" },
      project,
      source: "worker",
      type: "task_complete",
    });
    expect(genericCompletion.status).toBe(422);
    expect(await genericCompletion.json()).toEqual({
      error: "Task cannot be completed until graph-backed required_evidence entries have matching Runtime graph events.",
    });

    expect((await post(runtime, RUNTIME_EVENTS_PATH, {
      content: "An unrelated graph node.",
      context: { kind: "function", node_id: "unrelated", task_id: "OTHER-TASK" },
      project,
      source: "worker",
      type: "code_node",
    })).status).toBe(201);
    expect((await post(runtime, RUNTIME_EVENTS_PATH, {
      content: "An unrelated lesson.",
      context: { task_id: "OTHER-TASK" },
      project,
      source: "worker",
      type: "lesson",
    })).status).toBe(201);

    const stillUnlinked = await patch(runtime, taskId, {
      content: "Unrelated artifacts cannot satisfy this task.",
      context: completionContext,
      project,
      source: "worker",
      status: "completed",
    });
    expect(stillUnlinked.status).toBe(422);
    expect(await stillUnlinked.json()).toEqual({
      error: "Task cannot be completed until graph-backed required_evidence entries have matching Runtime graph events.",
    });

    expect((await post(runtime, RUNTIME_EVENTS_PATH, {
      content: "A task-linked graph node.",
      context: { kind: "function", node_id: "updatedFunction", task_id: taskId },
      project,
      source: "worker",
      type: "code_node",
    })).status).toBe(201);

    const missingLesson = await patch(runtime, taskId, {
      content: "Graph evidence without a task-linked lesson.",
      context: completionContext,
      project,
      source: "worker",
      status: "completed",
    });
    expect(missingLesson.status).toBe(422);
    expect(await missingLesson.json()).toEqual({
      error: "Task cannot be completed until event-backed required_evidence entries have matching task-linked Runtime events.",
    });

    expect((await post(runtime, RUNTIME_EVENTS_PATH, {
      content: "A task-linked lesson.",
      context: { task_id: taskId },
      project,
      source: "worker",
      type: "lesson",
    })).status).toBe(201);

    const genericCompletionWithEvidence = await post(runtime, RUNTIME_EVENTS_PATH, {
      content: "Generic completion succeeds when task-linked evidence is complete.",
      context: { ...completionContext, status: "completed" },
      project,
      source: "worker",
      type: "task_complete",
    });
    expect(genericCompletionWithEvidence.status).toBe(201);

    const completed = await patch(runtime, taskId, {
      content: "All evidence has task-linked Runtime artifacts.",
      context: completionContext,
      project,
      source: "worker",
      status: "completed",
    });
    expect(completed.status).toBe(200);

    const ungatedProject = "outside-evidence-gate";
    const ungatedStart = await post(runtime, RUNTIME_TASKS_PATH, {
      context: { decision_ref: "ADR-evidence-gate", phase: "implementation" },
      project: ungatedProject,
      source: "bootstrap",
      summary: "Evidence gate is not configured for this project.",
      task_id: "GUARD-UNGATED-PROJECT",
    });
    expect(ungatedStart.status).toBe(201);
    const ungatedCompletion = await patch(runtime, "GUARD-UNGATED-PROJECT", {
      content: "Complete outside the evidence-gated project.",
      project: ungatedProject,
      source: "worker",
      status: "completed",
    });
    expect(ungatedCompletion.status).toBe(200);
  });

  test("generic append validates event types, schemas, and project before storage", async () => {
    const runtime = await startMockRuntimeForTest();
    const invalidInputs = [
      {
        payload: {
          content: "Missing type.",
          project: "pkg-test-support",
          source: "worker",
        },
        message: 'Field "type" is required.',
      },
      {
        payload: {
          content: "Unsupported type.",
          project: "pkg-test-support",
          source: "worker",
          type: "unknown_event",
        },
        message: "Unsupported event type.",
      },
      {
        payload: {
          content: "Caller cannot assign the event id.",
          event_id: "caller-event-id",
          project: "pkg-test-support",
          source: "worker",
          type: "note",
        },
        message: 'Field "event_id" is server-owned.',
      },
      {
        payload: {
          content: "Caller cannot assign the timestamp.",
          project: "pkg-test-support",
          source: "worker",
          timestamp: "2026-10-04T00:00:00.000Z",
          type: "note",
        },
        message: 'Field "timestamp" is server-owned.',
      },
      {
        payload: {
          content: "Missing project.",
          source: "worker",
          type: "note",
        },
        message: 'Field "project" is required.',
      },
      {
        payload: {
          project: "pkg-test-support",
          source: "worker",
          type: "note",
        },
        message: "must have required property 'content'",
      },
      {
        payload: {
          content: "Invalid memory phase.",
          context: { phase: "problem" },
          project: "pkg-test-support",
          source: "worker",
          type: "note",
        },
        message: "must be equal to one of the allowed values",
      },
      {
        payload: {
          content: "Task context uses a relative schema reference.",
          context: { task_id: "TASK-1", unsupported: true },
          project: "pkg-test-support",
          source: "worker",
          type: "task_start",
        },
        message: "must NOT have additional properties",
      },
    ];

    for (const { payload, message } of invalidInputs) {
      const response = await post(runtime, RUNTIME_EVENTS_PATH, payload);
      expect(response.status).toBe(422);
      expect(await response.json()).toEqual({ error: message });
    }

    const valid = await post(runtime, RUNTIME_EVENTS_PATH, {
      content: "  Valid metadata stays caller-owned.  ",
      context: { metadata: { reporter: "test" } },
      project: " pkg-test-support ",
      source: " worker ",
      type: " note ",
    });
    expect(valid.status).toBe(201);
    expect(await valid.json()).toMatchObject({
      content: "Valid metadata stays caller-owned.",
      project: "pkg-test-support",
      source: "worker",
      type: "note",
    });

    const validTask = await post(runtime, RUNTIME_EVENTS_PATH, {
      content: "Task fields normalize before schema validation.",
      context: {
        evidence: ["  verified  "],
        metadata: { reviewer_note: "  preserve caller value  " },
        phase: " decision ",
        task_id: " TASK-NORMALIZED ",
      },
      project: "pkg-test-support",
      source: "worker",
      type: "task_start",
    });
    expect(validTask.status).toBe(201);
    expect(await validTask.json()).toMatchObject({
      context: {
        evidence: ["verified"],
        metadata: { reviewer_note: "  preserve caller value  " },
        phase: "decision",
        task_id: "TASK-NORMALIZED",
      },
    });

    const validGraph = await post(runtime, RUNTIME_EVENTS_PATH, {
      content: "Graph events receive the generated envelope for validation.",
      context: { kind: "function", node_id: "normalizeEventPayload" },
      project: "pkg-test-support",
      source: "worker",
      type: "code_node",
    });
    expect(validGraph.status).toBe(201);
  });

  test("rejects unknown task-context keys while allowing caller data in metadata", async () => {
    const runtime = await startMockRuntimeForTest();

    const unknownStartKey = await post(runtime, RUNTIME_TASKS_PATH, {
      context: { decision_ref: "ADR-context-keys", phase: "implementation", reviewer_hint: "luna" },
      source: "bootstrap",
      summary: "Implementation with an unsupported context key.",
      task_id: "GUARD-CONTEXT-UNKNOWN-START",
    });
    expect(unknownStartKey.status).toBe(422);
    expect(await unknownStartKey.json()).toEqual({
      error: 'Field "context.reviewer_hint" is not allowed.',
    });

    const emptyUnknownStartKey = await post(runtime, RUNTIME_TASKS_PATH, {
      context: { "": "unknown", decision_ref: "ADR-context-keys", phase: "implementation" },
      source: "bootstrap",
      summary: "Implementation with an empty context key.",
      task_id: "GUARD-CONTEXT-EMPTY-START",
    });
    expect(emptyUnknownStartKey.status).toBe(422);
    expect(await emptyUnknownStartKey.json()).toEqual({
      error: 'Field "context." is not allowed.',
    });

    const acceptedStart = await post(runtime, RUNTIME_TASKS_PATH, {
      context: {
        decision_ref: "ADR-context-keys",
        metadata: { reviewer_hint: "luna" },
        phase: "implementation",
      },
      source: "bootstrap",
      summary: "Implementation with caller data under metadata.",
      task_id: "GUARD-CONTEXT-METADATA",
    });
    expect(acceptedStart.status).toBe(201);

    const unknownUpdateKey = await patch(runtime, "GUARD-CONTEXT-METADATA", {
      content: "Update with an unsupported context key.",
      context: { reviewer_hint: "luna" },
      source: "bootstrap",
      status: "assigned",
    });
    expect(unknownUpdateKey.status).toBe(422);
    expect(await unknownUpdateKey.json()).toEqual({
      error: 'Field "context.reviewer_hint" is not allowed.',
    });

    const acceptedUpdate = await patch(runtime, "GUARD-CONTEXT-METADATA", {
      content: "Update with caller data under metadata.",
      context: { metadata: { reviewer_hint: "luna" } },
      source: "bootstrap",
      status: "assigned",
    });
    expect(acceptedUpdate.status).toBe(200);
    expect(await acceptedUpdate.json()).toMatchObject({
      context: { metadata: { reviewer_hint: "luna" } },
    });
  });

  test("claims and releases require one explicit concrete project", async () => {
    const runtime = await startMockRuntimeForTest();

    for (const project of [undefined, "*", "one,two"]) {
      const scope = project === undefined ? {} : { project };
      const claim = await post(runtime, RUNTIME_TASK_CLAIMS_PATH, {
        task_id: "unused",
        ...scope,
      });
      expect(claim.status).toBe(422);

      const release = await post(runtime, RUNTIME_TASK_CLAIMS_RELEASE_PATH, {
        lease_id: "unused",
        task_id: "unused",
        ...scope,
      });
      expect(release.status).toBe(422);
    }

    const claimQueryOnly = await post(runtime, `${RUNTIME_TASK_CLAIMS_PATH}?project=pkg-test-support`, {
      task_id: "unused",
    });
    expect(claimQueryOnly.status).toBe(422);
    const releaseQueryOnly = await post(runtime, `${RUNTIME_TASK_CLAIMS_RELEASE_PATH}?project=pkg-test-support`, {
      lease_id: "unused",
      task_id: "unused",
    });
    expect(releaseQueryOnly.status).toBe(422);

    expect(await (await post(runtime, RUNTIME_TASK_CLAIMS_PATH, {
      project: "pkg-test-support",
      task_id: "unused",
    })).json()).toMatchObject({ error: "Task not found." });
  });

  test("an implementation task needs a decision link; a decision_ref or a decision-phase parent satisfies it", async () => {
    const runtime = await startMockRuntimeForTest();

    const unlinked = await post(runtime, RUNTIME_TASKS_PATH, {
      context: { phase: "implementation" },
      source: "bootstrap",
      summary: "Implementation with no link",
      task_id: "GUARD-UNLINKED",
    });
    expect(unlinked.status).toBe(422);

    const topLevelPhase = await post(runtime, RUNTIME_TASKS_PATH, {
      phase: "implementation",
      source: "bootstrap",
      summary: "Implementation with a top-level phase and no link",
      task_id: "GUARD-TOP-LEVEL",
    });
    expect(topLevelPhase.status).toBe(422);

    const withDecisionRef = await post(runtime, RUNTIME_TASKS_PATH, {
      context: { decision_ref: "ADR-guard", phase: "implementation" },
      source: "bootstrap",
      summary: "Implementation with a decision_ref",
      task_id: "GUARD-DECISION-REF",
    });
    expect(withDecisionRef.status).toBe(201);

    expect((await post(runtime, RUNTIME_TASKS_PATH, {
      context: { phase: "decision" },
      source: "bootstrap",
      summary: "Approved decision",
      task_id: "GUARD-DECISION",
    })).status).toBe(201);
    const withParent = await post(runtime, RUNTIME_TASKS_PATH, {
      context: { parent_task_id: "GUARD-DECISION", phase: "implementation" },
      source: "bootstrap",
      summary: "Implementation under a decision task",
      task_id: "GUARD-PARENT",
    });
    expect(withParent.status).toBe(201);
  });

  test("review and rework phases require their schema links and follow Runtime phase precedence", async () => {
    const runtime = await startMockRuntimeForTest();

    const missingStartTarget = await post(runtime, RUNTIME_TASKS_PATH, {
      context: { phase: "review" },
      source: "bootstrap",
      summary: "Review without a target",
      task_id: "GUARD-REVIEW-NO-TARGET",
    });
    expect(missingStartTarget.status).toBe(422);

    const conflictingStartPhases = await post(runtime, RUNTIME_TASKS_PATH, {
      context: { phase: "review" },
      phase: "design",
      source: "bootstrap",
      summary: "Top-level phase wins in the stored event.",
      task_id: "GUARD-REVIEW-PHASE-PRECEDENCE",
    });
    expect(conflictingStartPhases.status).toBe(201);
    expect(await conflictingStartPhases.json()).toMatchObject({
      context: { phase: "design" },
    });

    expect((await post(runtime, RUNTIME_TASKS_PATH, {
      context: { decision_ref: "ADR-review-target", phase: "implementation" },
      source: "bootstrap",
      summary: "Implementation to relabel",
      task_id: "GUARD-REVIEW-RELABEL",
    })).status).toBe(201);

    const missingUpdateTarget = await patch(runtime, "GUARD-REVIEW-RELABEL", {
      content: "Send to review without a target.",
      phase: "review",
      source: "bootstrap",
      status: "assigned",
    });
    expect(missingUpdateTarget.status).toBe(422);
    expect(await missingUpdateTarget.json()).toEqual({
      error: "must have required property 'review_for'",
    });

    const conflictingUpdatePhases = await patch(runtime, "GUARD-REVIEW-RELABEL", {
      content: "Top-level phase wins in the stored event.",
      context: { phase: "review" },
      phase: "design",
      source: "bootstrap",
      status: "assigned",
    });
    expect(conflictingUpdatePhases.status).toBe(200);
    expect(await conflictingUpdatePhases.json()).toMatchObject({
      context: { phase: "design" },
    });

    const missingReworkStartLink = await post(runtime, RUNTIME_TASKS_PATH, {
      phase: "rework",
      source: "bootstrap",
      summary: "Rework without a target.",
      task_id: "GUARD-REWORK-NO-TARGET",
    });
    expect(missingReworkStartLink.status).toBe(422);
    expect(await missingReworkStartLink.json()).toEqual({
      error: "must have required property 'rework_of'",
    });

    expect((await post(runtime, RUNTIME_TASKS_PATH, {
      context: { phase: "design" },
      source: "bootstrap",
      summary: "Design task to move to rework.",
      task_id: "GUARD-REWORK-UPDATE",
    })).status).toBe(201);
    const missingReworkUpdateLink = await patch(runtime, "GUARD-REWORK-UPDATE", {
      content: "Send to rework without a target.",
      phase: "rework",
      source: "bootstrap",
      status: "assigned",
    });
    expect(missingReworkUpdateLink.status).toBe(422);
    expect(await missingReworkUpdateLink.json()).toEqual({
      error: "must have required property 'rework_of'",
    });
  });

  test("a review task cannot complete before a verdict, and a verdict must target a review task", async () => {
    const runtime = await startMockRuntimeForTest();
    expect((await post(runtime, RUNTIME_TASKS_PATH, {
      context: { decision_ref: "ADR-review", phase: "implementation" },
      source: "bootstrap",
      summary: "Implementation under review",
      task_id: "GUARD-IMPL",
    })).status).toBe(201);
    expect((await post(runtime, RUNTIME_TASKS_PATH, {
      context: { phase: "review", review_for: "GUARD-IMPL" },
      source: "bootstrap",
      summary: "Review the implementation",
      task_id: "GUARD-REVIEW",
    })).status).toBe(201);

    const verdictThroughUpdate = await patch(runtime, "GUARD-REVIEW", {
      content: "Approved through the wrong route.",
      context: { review_verdict: "approved" },
      source: "reviewer",
      status: "in_progress",
    });
    expect(verdictThroughUpdate.status).toBe(422);
    expect(await verdictThroughUpdate.json()).toEqual({
      error: "Review verdicts must be recorded with record_review_verdict, not update_task.",
    });

    const invalidVerdictBeforeTaskLookup = await post(runtime, RUNTIME_EVENTS_PATH, {
      content: "Invalid verdict must fail schema validation before task lookup.",
      context: {
        review_verdict: "approved",
        task_id: "MISSING-TASK",
      },
      project: "pkg-test-support",
      source: "reviewer",
      type: "task_review_verdict",
    });
    expect(invalidVerdictBeforeTaskLookup.status).toBe(422);
    expect(await invalidVerdictBeforeTaskLookup.json()).not.toEqual({
      error: "Task was not found.",
    });

    const verdictOnImplementation = await post(runtime, RUNTIME_EVENTS_PATH, {
      content: "Approved.",
      context: {
        phase: "review",
        review_for: "GUARD-IMPL",
        review_verdict: "approved",
        status: "created",
        summary: "Review of implementation",
        task_id: "GUARD-IMPL",
      },
      project: "pkg-test-support",
      source: "reviewer",
      type: "task_review_verdict",
    });
    expect(verdictOnImplementation.status).toBe(422);

    const completedWithoutVerdict = await patch(runtime, "GUARD-REVIEW", {
      content: "Done reviewing.",
      project: "pkg-test-support",
      source: "reviewer",
      status: "completed",
    });
    expect(completedWithoutVerdict.status).toBe(422);

    const verdict = await post(runtime, RUNTIME_EVENTS_PATH, {
      content: "Approved.",
      context: {
        phase: "review",
        review_for: "GUARD-IMPL",
        review_verdict: "approved",
        status: "created",
        summary: "Review of implementation",
        task_id: "GUARD-REVIEW",
      },
      project: "pkg-test-support",
      source: "reviewer",
      type: "task_review_verdict",
    });
    expect(verdict.status).toBe(201);

    const completedAfterVerdict = await patch(runtime, "GUARD-REVIEW", {
      content: "Done reviewing.",
      project: "pkg-test-support",
      source: "reviewer",
      status: "completed",
    });
    expect(completedAfterVerdict.status).toBe(200);
  });

  test("a close task needs a task-linked lesson before completion", async () => {
    const runtime = await startMockRuntimeForTest();
    expect((await post(runtime, RUNTIME_TASKS_PATH, {
      context: { phase: "close" },
      project: "pkg-test-support",
      source: "bootstrap",
      summary: "Close the implementation",
      task_id: "GUARD-CLOSE",
    })).status).toBe(201);

    expect((await post(runtime, RUNTIME_EVENTS_PATH, {
      content: "An unrelated lesson.",
      context: { task_id: "OTHER-TASK" },
      project: "pkg-test-support",
      source: "worker",
      type: "lesson",
    })).status).toBe(201);
    expect((await post(runtime, RUNTIME_EVENTS_PATH, {
      content: "A same-id lesson from another project.",
      context: { task_id: "GUARD-CLOSE" },
      project: "other-project",
      source: "worker",
      type: "lesson",
    })).status).toBe(201);
    const withoutLinkedLesson = await patch(runtime, "GUARD-CLOSE", {
      content: "Close complete.",
      project: "pkg-test-support",
      source: "worker",
      status: "completed",
    });
    expect(withoutLinkedLesson.status).toBe(422);
    expect(await withoutLinkedLesson.json()).toMatchObject({
      error: "Close tasks cannot be completed until a lesson event links to the task.",
    });

    expect((await post(runtime, RUNTIME_EVENTS_PATH, {
      content: "A lesson linked to this close task.",
      context: { metadata: { work_id: "GUARD-CLOSE", work_kind: "task" } },
      project: "pkg-test-support",
      source: "worker",
      type: "lesson",
    })).status).toBe(201);
    const withLinkedLesson = await patch(runtime, "GUARD-CLOSE", {
      content: "Close complete.",
      project: "pkg-test-support",
      source: "worker",
      status: "completed",
    });
    expect(withLinkedLesson.status).toBe(200);

    expect((await post(runtime, RUNTIME_TASKS_PATH, {
      context: { phase: "close" },
      source: "bootstrap",
      summary: "A close task moved to another phase",
      task_id: "GUARD-CLOSE-REPHASED",
    })).status).toBe(201);
    const completedInImplementationPhase = await patch(runtime, "GUARD-CLOSE-REPHASED", {
      content: "Close work moved to implementation.",
      context: { phase: "implementation" },
      phase: "close",
      project: "pkg-test-support",
      source: "worker",
      status: "completed",
    });
    expect(completedInImplementationPhase.status).toBe(200);
  });

  for (const [status, startRuntime] of [
    ["drifted", startDriftedCurrentSourceMockRuntimeForTest],
    ["unknown", startUnknownCurrentSourceMockRuntimeForTest],
  ] as const) {
    test(`current-source gate blocks task updates and generic completion when status is ${status}`, async () => {
      const runtime = await startRuntime();
      const updateTaskId = `CURRENT-SOURCE-UPDATE-${status}`;
      expect((await post(runtime, RUNTIME_TASKS_PATH, {
        project: currentSourceGateProject,
        source: "bootstrap",
        summary: "Current-source gated task update",
        task_id: updateTaskId,
      })).status).toBe(201);

      const blockedUpdate = await patch(runtime, updateTaskId, {
        content: "Complete while Runtime source is not current.",
        project: currentSourceGateProject,
        source: "worker",
        status: "completed",
      });
      expect(blockedUpdate.status).toBe(422);
      expect(await blockedUpdate.json()).toEqual({
        error: "Task cannot be completed until the Runtime reports it is running current source.",
      });

      const eventTaskId = `CURRENT-SOURCE-EVENT-${status}`;
      expect((await post(runtime, RUNTIME_TASKS_PATH, {
        project: currentSourceGateProject,
        source: "bootstrap",
        summary: "Current-source gated generic completion",
        task_id: eventTaskId,
      })).status).toBe(201);
      const blockedEvent = await post(runtime, RUNTIME_EVENTS_PATH, {
        content: "Complete through generic event append.",
        context: {
          status: "completed",
          task_id: eventTaskId,
        },
        project: currentSourceGateProject,
        source: "worker",
        type: "task_complete",
      });
      expect(blockedEvent.status).toBe(422);
      expect(await blockedEvent.json()).toEqual({
        error: "Task cannot be completed until the Runtime reports it is running current source.",
      });
    });
  }

  test("generic lifecycle events reject a status that contradicts the event type", async () => {
    const runtime = await startCurrentSourceMockRuntimeForTest();
    const cases = [
      { eventType: "task_complete", expectedStatus: "completed", status: "blocked" },
      { eventType: "task_block", expectedStatus: "blocked", status: "completed" },
      { eventType: "task_fail", expectedStatus: "failed", status: "blocked" },
    ] as const;

    for (const [index, item] of cases.entries()) {
      const taskId = `CURRENT-SOURCE-STATUS-MISMATCH-${index}`;
      expect((await post(runtime, RUNTIME_TASKS_PATH, {
        project: currentSourceGateProject,
        source: "bootstrap",
        summary: "Task for lifecycle status validation",
        task_id: taskId,
      })).status).toBe(201);

      const rejected = await post(runtime, RUNTIME_EVENTS_PATH, {
        content: "Lifecycle status does not match event type.",
        context: { status: item.status, task_id: taskId },
        project: currentSourceGateProject,
        source: "worker",
        type: item.eventType,
      });
      expect(rejected.status).toBe(422);
      expect(await rejected.json()).toEqual({
        error: "Task lifecycle event status must match its event type.",
      });
    }
  });

  test("current-source gate accepts task updates and generic completion on current source", async () => {
    const runtime = await startCurrentSourceMockRuntimeForTest();
    const updateTaskId = "CURRENT-SOURCE-UPDATE-current";
    expect((await post(runtime, RUNTIME_TASKS_PATH, {
      project: currentSourceGateProject,
      source: "bootstrap",
      summary: "Current-source gated task update",
      task_id: updateTaskId,
    })).status).toBe(201);

    const acceptedUpdate = await patch(runtime, updateTaskId, {
      content: "Complete on current Runtime source.",
      project: currentSourceGateProject,
      source: "worker",
      status: "completed",
    });
    expect(acceptedUpdate.status).toBe(200);

    const eventTaskId = "CURRENT-SOURCE-EVENT-current";
    expect((await post(runtime, RUNTIME_TASKS_PATH, {
      project: currentSourceGateProject,
      source: "bootstrap",
      summary: "Current-source gated generic completion",
      task_id: eventTaskId,
    })).status).toBe(201);
    const acceptedEvent = await post(runtime, RUNTIME_EVENTS_PATH, {
      content: "Complete through generic event append.",
      context: { status: "completed", task_id: eventTaskId },
      project: currentSourceGateProject,
      source: "worker",
      type: "task_complete",
    });
    expect(acceptedEvent.status).toBe(201);
  });
});
