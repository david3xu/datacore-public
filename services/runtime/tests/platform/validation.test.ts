import { describe, expect, test } from "bun:test";

import {
  createValidationService,
  firstSchemaValidationError,
  toSchemaValidationConfigurationError,
  validationFieldFromPath,
} from "../../src/platform/validation/index.js";

const validation = createValidationService();

describe("validation service against published contract schemas", () => {
  test("dispatch audit preserves supported Codex effort values and rejects misspellings", () => {
    for (const effort of ["none", "low", "medium", "high", "xhigh", "max"]) {
      expect(validation.validateAgainst("event-schemas/coordination_dispatched.json", {
        source: "test-bridge", type: "coordination_dispatched", content: "Dispatched a worker.",
        context: { work_kind: "task", work_id: "T-1", lease_id: "123e4567-e89b-12d3-a456-426614174000", executor_id: "codex-worker-gpt-6-luna", attempt: 1, reasoning_effort: effort },
      })).toEqual([]);
    }
    expect(validation.validateAgainst("event-schemas/coordination_dispatched.json", {
      source: "test-bridge", type: "coordination_dispatched", content: "Dispatched a worker.",
      context: { work_kind: "task", work_id: "T-1", lease_id: "123e4567-e89b-12d3-a456-426614174000", executor_id: "codex-worker-gpt-6-luna", attempt: 1, reasoning_effort: "maximum" },
    }).length).toBeGreaterThan(0);
  });

  test("reuses one immutable process-wide schema registry", () => {
    expect(createValidationService()).toBe(validation);
    expect(Object.isFrozen(validation)).toBe(true);
    expect(Reflect.set(validation, "validateAgainst", () => [])).toBe(false);
  });

  test("schema errors share a 422 formatter with explicit path conventions", () => {
    const errors = [{
      path: "/context/status",
      message: "must be equal to one of the allowed values",
      detail: { keyword: "enum", allowedValues: ["created", "completed"] },
    }];

    const dotted = toSchemaValidationConfigurationError(errors, {
      extraDetail: { remediation_kind: "invalid_status" },
    });
    expect(dotted).toMatchObject({
      message: errors[0]?.message,
      status: 422,
      detail: {
        field: "context.status",
        errors: [{
          path: "/context/status",
          message: errors[0]?.message,
          keyword: "enum",
          allowedValues: ["created", "completed"],
        }],
        remediation_kind: "invalid_status",
      },
    });

    const pointer = toSchemaValidationConfigurationError(errors, {
      fieldPathFormat: "json-pointer",
    });
    expect(pointer.detail?.field).toBe("/context/status");
    expect(validationFieldFromPath("/context/status")).toBe("context.status");
    expect(validationFieldFromPath("")).toBeUndefined();
    expect(firstSchemaValidationError([])).toEqual({
      path: "",
      message: "Validation failed.",
    });
  });

  test("accepts a well-formed note event", () => {
    const errors = validation.validateAgainst("event-schemas/note.json", {
      source: "test",
      type: "note",
      content: "hello",
    });
    expect(errors).toEqual([]);
  });

  test("accepts normalized memory context on memory-bearing events", () => {
    const errors = validation.validateAgainst("event-schemas/session_briefing.json", {
      source: "codex",
      type: "session_briefing",
      content: "Summarized useful implementation context for the next session.",
      context: {
        artifact_paths: ["services/runtime/src/features/context/service.ts"],
        compression_source: "worker",
        content_hash: "mem-20260502-abc123",
        memory_kind: "session_briefing",
        origin_client: "claude-code",
        origin_session_id: "claude-session-1",
        phase: "implementation",
        redaction_state: "redacted",
        summary_of_event_ids: ["123e4567-e89b-12d3-a456-426614174000"],
        task_id: "mem-1",
        worker_session_event_id: "123e4567-e89b-12d3-a456-426614174001",
      },
    });
    expect(errors).toEqual([]);
  });

  test("accepts legacy compatibility provenance on memory-bearing events", () => {
    const errors = validation.validateAgainst("event-schemas/decision.json", {
      source: "claude-desktop",
      type: "decision",
      content: "Keep the runtime surface narrow during dogfooding migration",
      context: {
        import_meta: {
          original_event_id: "123e4567-e89b-12d3-a456-426614174000",
          original_source: "claude.ai",
          original_timestamp: "2026-04-01T00:00:00.000Z",
          original_type: "decision",
          project_source: "top_level",
          snapshot_kind: "legacy",
        },
        legacy_tool: "save_decision",
        legacy_type: "decision",
        rationale: "Compatibility belongs in the migration layer, not the product contract.",
        task_id: "DCR-DF4",
      },
    });
    expect(errors).toEqual([]);
  });

  test("accepts operator detail and loose tags on memory-bearing events", () => {
    const errors = validation.validateAgainst("event-schemas/decision.json", {
      source: "test",
      type: "decision",
      content: "Record projection-compatible metadata.",
      context: {
        detail: "support-bundle marker",
        tags: ["payments", "retry", "", 7],
      },
    });
    expect(errors).toEqual([]);
  });

  test("rejects memory context fields outside the published profile", () => {
    const errors = validation.validateAgainst("event-schemas/conversation.json", {
      source: "claude-code",
      type: "conversation",
      content: "Captured observation.",
      context: {
        memory_kind: "observation",
        raw_transcript: "unbounded transcript content must not become contract shape",
      },
    });
    expect(errors.some((e) => e.path === "/context/raw_transcript")).toBe(true);
  });

  test("rejects invalid memory lifecycle phases", () => {
    const errors = validation.validateAgainst("event-schemas/note.json", {
      source: "claude-code",
      type: "note",
      content: "Captured observation.",
      context: {
        memory_kind: "observation",
        phase: "problem",
      },
    });
    expect(errors.some((e) => e.path === "/context/phase")).toBe(true);
  });

  test("rejects a note event with wrong type const", () => {
    const errors = validation.validateAgainst("event-schemas/note.json", {
      source: "test",
      type: "decision",
      content: "hello",
    });
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0]?.path).toBe("/type");
  });

  test("rejects unknown top-level fields (additionalProperties: false)", () => {
    const errors = validation.validateAgainst("event-schemas/note.json", {
      source: "test",
      type: "note",
      content: "hello",
      unknown_field: "x",
    });
    expect(errors.some((e) => e.path === "/unknown_field")).toBe(true);
  });

  test("rejects a task_start event whose context.status is outside the enum", () => {
    const errors = validation.validateAgainst("event-schemas/task_start.json", {
      source: "test",
      type: "task_start",
      content: "start",
      context: {
        task_id: "t-1",
        status: "not_a_real_status",
      },
    });
    expect(errors.some((e) => e.path === "/context/status")).toBe(true);
  });

  test("accepts a task_start event with valid status via $ref resolution", () => {
    const errors = validation.validateAgainst("event-schemas/task_start.json", {
      source: "test",
      project: "validation-test",
      type: "task_start",
      content: "start",
      context: {
        task_id: "t-1",
        status: "in_progress",
      },
    });
    expect(errors).toEqual([]);
  });

  test("accepts lifecycle phase, linkage, and evidence fields on task context", () => {
    const errors = validation.validateAgainst("event-schemas/task_start.json", {
      source: "test",
      project: "validation-test",
      type: "task_start",
      content: "start",
      context: {
        task_id: "t-1",
        status: "created",
        phase: "implementation",
        parent_task_id: "t-parent",
        depends_on: ["t-foundation"],
        decision_ref: "ADR-123",
        required_evidence: ["diff_link", "review_note"],
      },
    });
    expect(errors).toEqual([]);
  });

  test("loads the shared task-context schema and rejects unknown context keys", () => {
    const errors = validation.validateAgainst("event-schemas/task_start.json", {
      source: "test",
      project: "validation-test",
      type: "task_start",
      content: "start",
      context: {
        task_id: "t-1",
        phase: "decision",
        caller_hint: "must be under metadata",
      },
    });
    expect(errors.some((error) =>
      error.path === "/context/caller_hint" && error.message.includes("additional properties")
    )).toBe(true);
  });

  test("accepts authenticated identity fields on task context", () => {
    const errors = validation.validateAgainst("event-schemas/task_start.json", {
      source: "test",
      project: "validation-test",
      type: "task_start",
      content: "start",
      context: {
        task_id: "t-1",
        status: "created",
        auth_mode: "agent_token",
        authenticated_agent_id: "claude-code-proof",
      },
    });
    expect(errors).toEqual([]);
  });

  test("accepts caller-owned metadata on memory and task contexts", () => {
    const noteErrors = validation.validateAgainst("event-schemas/note.json", {
      source: "test",
      project: "validation-test",
      type: "note",
      content: "custom front-door note",
      context: {
        memory_kind: "manual_note",
        metadata: {
          live_seat_blocker: "read_path_stall",
          retry_count: 2,
        },
      },
    });
    expect(noteErrors).toEqual([]);

    const taskErrors = validation.validateAgainst("event-schemas/task_update.json", {
      source: "test",
      project: "validation-test",
      type: "task_update",
      content: "worker progress",
      context: {
        task_id: "t-1",
        status: "in_progress",
        phase: "review",
        review_for: "source-task-1",
        executor_profile_id: "codex-gpt-5.4",
        launch_workspace: "/Users/example/project-a",
        host_bridge_log_path: "/Users/example/.datacore-local/host-worker-bridge/runs/worker.log",
        metadata: {
          proof: "auto-workflow-local-edition",
        },
      },
    });
    expect(taskErrors).toEqual([]);
  });

  test("accepts authenticated identity fields on task_action_request context", () => {
    const errors = validation.validateAgainst("event-schemas/task_action_request.json", {
      source: "test",
      project: "validation-test",
      type: "task_action_request",
      content: "delegate this task",
      context: {
        action: "delegate",
        status: "created",
        summary: "Front-door delegated routing proof",
        task_id: "t-1",
        auth_mode: "agent_token",
        authenticated_agent_id: "claude-code-proof",
      },
    });
    expect(errors).toEqual([]);
  });

  test("accepts a worker_session event with the published continuity fields", () => {
    const errors = validation.validateAgainst("event-schemas/worker_session.json", {
      source: "codex",
      type: "worker_session",
      content: "Codex resumed worker session codex-thread-1 for task impl-1.",
      context: {
        authenticated_agent_id: "codex",
        auth_mode: "agent_token",
        external_session_id: "codex-thread-1",
        last_resumed_at: "2026-04-30T12:00:00.000Z",
        last_used_at: "2026-04-30T12:00:00.000Z",
        opened_at: "2026-04-30T11:00:00.000Z",
        resume_supported: true,
        state: "active",
        task_id: "impl-1",
        tool: "codex",
      },
    });
    expect(errors).toEqual([]);
  });

  test("rejects a worker_session event with an invalid continuity state", () => {
    const errors = validation.validateAgainst("event-schemas/worker_session.json", {
      source: "codex",
      type: "worker_session",
      content: "Broken worker session.",
      context: {
        external_session_id: "codex-thread-1",
        last_used_at: "2026-04-30T12:00:00.000Z",
        opened_at: "2026-04-30T11:00:00.000Z",
        resume_supported: true,
        state: "paused",
        tool: "codex",
      },
    });
    expect(errors.some((e) => e.path === "/context/state")).toBe(true);
  });

  test("accepts a task_review_verdict event with explicit verdict and evidence", () => {
    const errors = validation.validateAgainst("event-schemas/task_review_verdict.json", {
      source: "reviewer",
      project: "validation-test",
      type: "task_review_verdict",
      content: "Approved with audit evidence.",
      context: {
        evidence: ["review_note", "diff_link"],
        phase: "review",
        review_for: "impl-1",
        review_verdict: "approved",
        status: "in_progress",
        summary: "Review the implementation",
        task_id: "review-1",
      },
    });
    expect(errors).toEqual([]);
  });

  test("rejects a task_review_verdict event when review_verdict is missing", () => {
    const errors = validation.validateAgainst("event-schemas/task_review_verdict.json", {
      source: "reviewer",
      type: "task_review_verdict",
      content: "Verdict omitted.",
      context: {
        phase: "review",
        review_for: "impl-1",
        status: "in_progress",
        summary: "Review the implementation",
        task_id: "review-1",
      },
    });
    expect(errors.length).toBeGreaterThan(0);
    expect(
      errors.some(
        (e) => e.path === "/context" || e.path === "/context/review_verdict" || e.message.includes("review_verdict"),
      ),
    ).toBe(true);
  });

  test("rejects invalid lifecycle phase values", () => {
    const errors = validation.validateAgainst("event-schemas/task_update.json", {
      source: "test",
      type: "task_update",
      content: "progress",
      context: {
        task_id: "t-1",
        phase: "problem",
        status: "in_progress",
      },
    });
    expect(errors.some((e) => e.path === "/context/phase")).toBe(true);
  });

  test("rejects review-phase task context when review_for is missing", () => {
    const errors = validation.validateAgainst("event-schemas/task_update.json", {
      source: "test",
      type: "task_update",
      content: "review requested",
      context: {
        task_id: "t-1",
        phase: "review",
        status: "in_progress",
      },
    });
    expect(errors.some((e) => e.path === "/context")).toBe(true);
  });

  test("rejects task event missing context entirely when required", () => {
    const errors = validation.validateAgainst("event-schemas/task_start.json", {
      source: "test",
      type: "task_start",
      content: "start",
    });
    expect(errors.some((e) => e.path === "/context")).toBe(true);
  });

  test("rejects minLength violations on strings", () => {
    const errors = validation.validateAgainst("event-schemas/note.json", {
      source: "",
      type: "note",
      content: "hello",
    });
    expect(errors.some((e) => e.path === "/source")).toBe(true);
  });

  test("accepts planning ledger create/revise/link/close events", () => {
    const createErrors = validation.validateAgainst("event-schemas/ledger_create.json", {
      source: "front-door",
      type: "ledger_create",
      content: "Create planning ledger for script architecture cleanup.",
      context: {
        goal: "Refactor script architecture without breaking product health.",
        items: [
          {
            item_id: "item-1",
            status: "open",
            summary: "Define ledger contracts.",
          },
        ],
        ledger_id: "LEDGER-1",
        ledger_status: "open",
        revision: 1,
      },
    });
    expect(createErrors).toEqual([]);

    const reviseErrors = validation.validateAgainst("event-schemas/ledger_revise.json", {
      source: "front-door",
      type: "ledger_revise",
      content: "Revise planning ledger after contract review.",
      context: {
        ledger_id: "LEDGER-1",
        rationale: "Split contracts before adding projection.",
        revision: 2,
      },
    });
    expect(reviseErrors).toEqual([]);

    const linkErrors = validation.validateAgainst("event-schemas/ledger_link.json", {
      source: "front-door",
      type: "ledger_link",
      content: "Link ledger item to implementation task.",
      context: {
        ledger_id: "LEDGER-1",
        link: {
          item_id: "item-1",
          link_type: "task",
          target_id: "DCP-LEDGER1-2",
        },
        revision: 3,
      },
    });
    expect(linkErrors).toEqual([]);

    const closeErrors = validation.validateAgainst("event-schemas/ledger_close.json", {
      source: "front-door",
      type: "ledger_close",
      content: "Close planning ledger.",
      context: {
        ledger_id: "LEDGER-1",
        ledger_status: "closed",
        rationale: "Linked tasks closed with evidence.",
        revision: 4,
      },
    });
    expect(closeErrors).toEqual([]);
  });

  test("rejects invalid planning ledger state and links", () => {
    const invalidStatus = validation.validateAgainst("event-schemas/ledger_create.json", {
      source: "front-door",
      type: "ledger_create",
      content: "Create planning ledger.",
      context: {
        goal: "Plan work.",
        ledger_id: "LEDGER-1",
        ledger_status: "blocked",
        revision: 1,
      },
    });
    expect(invalidStatus.some((e) => e.path === "/context/ledger_status")).toBe(true);

    const invalidLink = validation.validateAgainst("event-schemas/ledger_link.json", {
      source: "front-door",
      type: "ledger_link",
      content: "Link to unsupported target.",
      context: {
        ledger_id: "LEDGER-1",
        link: {
          item_id: "item-1",
          link_type: "pull_request",
          target_id: "123",
        },
        revision: 2,
      },
    });
    expect(invalidLink.some((e) => e.path === "/context/link/link_type")).toBe(true);
  });

  test("has() reports which schema keys are loaded", () => {
    expect(validation.has("event-schemas/note.json")).toBe(true);
    expect(validation.has("event-schemas/ledger_create.json")).toBe(true);
    expect(validation.has("event-schemas/ledger_revise.json")).toBe(true);
    expect(validation.has("event-schemas/ledger_link.json")).toBe(true);
    expect(validation.has("event-schemas/ledger_close.json")).toBe(true);
    expect(validation.has("event-schemas/coordination_claimed.json")).toBe(
      true,
    );
    expect(validation.has("http/_auth.json")).toBe(true);
    expect(validation.has("event-schemas/does-not-exist.json")).toBe(false);
  });

  test("accepts a shared platform audit schema via the legacy event-schemas key", () => {
    const errors = validation.validateAgainst(
      "event-schemas/coordination_claimed.json",
      {
        source: "coordinator",
        type: "coordination_claimed",
        content: "claimed task-1",
        context: {
          work_kind: "task",
          work_id: "task-1",
          lease_id: "123e4567-e89b-12d3-a456-426614174000",
          attempt: 1,
        },
      },
    );
    expect(errors).toEqual([]);
  });

  // Regression (found 2026-09-25 by the full-platform proof on 504c1fd): the
  // Coordinator's three watchdogs wrote their requeue audit events as
  // coordination_escalated (which requires a lease they may not have) or as
  // coordination_recovered (which had no schema and was not a supported type),
  // so the Runtime refused every one and no watchdog ever forked a retry.
  test("accepts each watchdog's coordination_recovered event as it is written", () => {
    const events = [
      // Escalation watchdog.
      {
        datacore_escalation_attempt: 1,
        datacore_escalation_reason: "capability_ceiling",
        datacore_escalation_requested_by_watchdog: true,
        recovery_reason: "capability_ceiling",
        target_agent: "worker-main",
        task_complexity: "complex",
        work_id: "task-1",
        work_kind: "task",
      },
      // Recovery watchdog.
      {
        datacore_recovery_actual_failure_class: "project_workspace_mapping_missing",
        datacore_recovery_attempt: 1,
        datacore_recovery_expected_failure_class: "project_workspace_mapping_missing",
        datacore_recovery_requested_by_watchdog: true,
        target_agent: "worker-main",
        work_id: "task-2",
        work_kind: "task",
      },
      // Worker-session watchdog.
      {
        datacore_recovery_attempt: 1,
        datacore_recovery_continue_prompt: "Continue the interrupted task.",
        datacore_recovery_external_session_id: "codex-thread-1",
        datacore_recovery_reason: "stale_worker_session",
        datacore_recovery_requested: true,
        datacore_recovery_worker_session_event_id: "123e4567-e89b-12d3-a456-426614174001",
        datacore_recovery_worker_tool: "codex",
        recovery_reason: "stale_worker_session",
        target_agent: "worker-main",
        work_id: "task-3",
        work_kind: "task",
      },
    ];
    for (const context of events) {
      expect(validation.validateAgainst("event-schemas/coordination_recovered.json", {
        content: "watchdog forked a retry",
        context,
        source: "coordinator",
        type: "coordination_recovered",
      })).toEqual([]);
    }
  });

  test("coordination_escalated still requires the claimed lease, which a watchdog requeue may lack", () => {
    const errors = validation.validateAgainst("event-schemas/coordination_escalated.json", {
      content: "escalated",
      context: { escalation_reason: "capability_ceiling", work_id: "task-1", work_kind: "task" },
      source: "coordinator",
      type: "coordination_escalated",
    });
    expect(errors.length).toBeGreaterThan(0);
  });
});
