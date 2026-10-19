import { describe, expect, test } from "bun:test";

import { ConfigurationError, isDatacoreError } from "../../src/platform/errors/index.ts";
import { buildEnvelope } from "../../src/platform/events/envelope.ts";
import {
  createToolErrorResult,
  parseToolCallParams,
} from "../../src/transport/mcp/mcp-helpers.ts";

function expectRemediation(error: unknown, remediationKind: string): void {
  expect(isDatacoreError(error)).toBe(true);
  if (!isDatacoreError(error)) {
    throw error;
  }

  expect(error.status).toBe(422);
  expect(error.detail?.remediation).toEqual(
    expect.objectContaining({
      action_required: expect.any(String),
      allowed_shape: expect.any(Object),
      example: expect.any(Object),
      remediation_kind: remediationKind,
    }),
  );
}

describe("MCP remediation error envelopes", () => {
  test("tool error results promote structured remediation beside the legacy detail", () => {
    const result = createToolErrorResult(
      new ConfigurationError("Mis-shaped tool call.", 422, {
        field: "context.evidence",
        remediation: {
          action_required: "Send context.evidence as an array of strings.",
          allowed_shape: { context: { evidence: ["string"] } },
          example: { context: { evidence: ["test_output: 0 fail"] } },
          remediation_kind: "evidence_array_strings_required",
        },
      }),
    ) as {
      readonly structuredContent: {
        readonly error: {
          readonly remediation: Record<string, unknown>;
        };
      };
    };

    expect(result.structuredContent.error.remediation).toEqual(
      expect.objectContaining({
        remediation_kind: "evidence_array_strings_required",
      }),
    );
  });

  test("strict memory context schema errors explain context.metadata for caller-owned fields", () => {
    try {
      buildEnvelope(
        {
          content: "Decision with a caller-owned top-level context key.",
          context: {
            linked_decision: "019e15d2-ce46-702c-b797-4af67e461036",
            phase: "decision",
            task_id: "front-door-error-messages-not-self-recovering",
          },
          project: "auto-workflow-evidence-gate-canary",
          source: "operator",
          type: "decision",
        },
      );
      throw new Error("Expected Datacore error.");
    } catch (error) {
      expectRemediation(error, "context_metadata_required");
    }
  });

  test("task context additionalProperties errors do not advertise memory-only keys", () => {
    try {
      buildEnvelope({
        content: "Completion carrying a memory-only context key.",
        context: {
          artifact_paths: ["services/runtime/CHANGELOG.md"],
          phase: "implementation",
          task_id: "front-door-error-messages-not-self-recovering",
        },
        project: "auto-workflow-evidence-gate-canary",
        source: "operator",
        type: "task_complete",
      });
      throw new Error("Expected Datacore error.");
    } catch (error) {
      expectRemediation(error, "context_metadata_required");
      if (!isDatacoreError(error)) throw error;
      const remediation = error.detail?.remediation as Record<string, unknown>;
      const allowedContext = (remediation.allowed_shape as Record<string, unknown>)
        .context as Record<string, unknown>;

      // artifact_paths and origin_session_id belong to _memory-context.json.
      // Advertising them on a task event is what sent callers in circles:
      // the rejection named the very key its own allowed_shape permitted.
      expect(allowedContext).not.toHaveProperty("artifact_paths");
      expect(allowedContext).not.toHaveProperty("origin_session_id");
      expect(remediation.authoritative_schema).toBe("event-schemas/task_complete.json");
      expect(remediation.task_context_note).toContain("decision_ref");
    }
  });

  test("memory context additionalProperties errors carry no task-only guidance", () => {
    try {
      buildEnvelope({
        content: "Note carrying a caller-owned top-level context key.",
        context: {
          linked_decision: "019e15d2-ce46-702c-b797-4af67e461036",
          phase: "research",
          task_id: "front-door-error-messages-not-self-recovering",
        },
        project: "auto-workflow-evidence-gate-canary",
        source: "operator",
        type: "note",
      });
      throw new Error("Expected Datacore error.");
    } catch (error) {
      expectRemediation(error, "context_metadata_required");
      if (!isDatacoreError(error)) throw error;
      const remediation = error.detail?.remediation as Record<string, unknown>;
      expect(remediation.authoritative_schema).toBe("event-schemas/note.json");
      expect(remediation).not.toHaveProperty("task_context_note");
    }
  });

  test("task context evidence schema errors explain the array-of-strings shape", () => {
    try {
      buildEnvelope(
        {
          content: "Closeout with object-shaped evidence.",
          context: {
            evidence: [{ path: "services/runtime/src/transport/mcp/mcp-helpers.ts" }],
            status: "in_progress",
            task_id: "front-door-error-messages-not-self-recovering",
          },
          project: "auto-workflow-evidence-gate-canary",
          source: "operator",
          type: "task_update",
        },
      );
      throw new Error("Expected Datacore error.");
    } catch (error) {
      expectRemediation(error, "evidence_array_strings_required");
    }
  });

  test("MCP evidence argument schema errors explain the array-of-strings shape", () => {
    try {
      parseToolCallParams({
        arguments: {
          content: "Verdict with object-shaped evidence.",
          evidence: [{ path: "services/runtime/src/platform/contracts/mcp-tools.ts" }],
          source: "reviewer",
          task_id: "front-door-error-messages-not-self-recovering-review",
          verdict: "approved",
        },
        name: "record_review_verdict",
      });
      throw new Error("Expected Datacore error.");
    } catch (error) {
      expectRemediation(error, "evidence_array_strings_required");
    }
  });

  test("create_planning_ledger wrapper rejects empty context at the MCP layer", () => {
    try {
      parseToolCallParams({
        arguments: {
          content: "Create a ledger.",
          context: {},
          source: "front-door",
        },
        name: "create_planning_ledger",
      });
      throw new Error("Expected Datacore error.");
    } catch (error) {
      expect(isDatacoreError(error)).toBe(true);
      if (!isDatacoreError(error)) throw error;
      expect(error.status).toBe(422);
      expect(error.detail?.field).toBe("context.ledger_id");
    }
  });

  test("create_planning_ledger wrapper accepts well-formed context", () => {
    const params = parseToolCallParams({
      arguments: {
        content: "Create a planning ledger for the slice.",
        context: {
          goal: "Tighten MCP wrapper schemas for planning-ledger surface.",
          ledger_id: "LEDGER-TEST-1",
          ledger_status: "open",
          revision: 1,
        },
        source: "front-door",
      },
      name: "create_planning_ledger",
    });
    expect(params.name).toBe("create_planning_ledger");
  });

  test("create_planning_ledger wrapper rejects ledger_status other than 'open'", () => {
    try {
      parseToolCallParams({
        arguments: {
          content: "Create a ledger.",
          context: {
            goal: "Test wrong status at create.",
            ledger_id: "LEDGER-TEST-2",
            ledger_status: "closed",
            revision: 1,
          },
          source: "front-door",
        },
        name: "create_planning_ledger",
      });
      throw new Error("Expected Datacore error.");
    } catch (error) {
      expect(isDatacoreError(error)).toBe(true);
      if (!isDatacoreError(error)) throw error;
      expect(error.status).toBe(422);
      expect(error.detail?.field).toBe("context.ledger_status");
    }
  });

  test("revise_planning_ledger wrapper rejects missing rationale", () => {
    try {
      parseToolCallParams({
        arguments: {
          content: "Revise the ledger.",
          context: {
            ledger_id: "LEDGER-TEST-3",
            revision: 2,
          },
          source: "front-door",
        },
        name: "revise_planning_ledger",
      });
      throw new Error("Expected Datacore error.");
    } catch (error) {
      expect(isDatacoreError(error)).toBe(true);
      if (!isDatacoreError(error)) throw error;
      expect(error.status).toBe(422);
      expect(error.detail?.field).toBe("context.rationale");
    }
  });

  test("link_planning_ledger wrapper rejects missing link object", () => {
    try {
      parseToolCallParams({
        arguments: {
          content: "Link the ledger item.",
          context: {
            ledger_id: "LEDGER-TEST-4",
            revision: 3,
          },
          source: "front-door",
        },
        name: "link_planning_ledger",
      });
      throw new Error("Expected Datacore error.");
    } catch (error) {
      expect(isDatacoreError(error)).toBe(true);
      if (!isDatacoreError(error)) throw error;
      expect(error.status).toBe(422);
      expect(error.detail?.field).toBe("context.link");
    }
  });

  test("link_planning_ledger wrapper accepts well-formed link with allowed link_type", () => {
    const params = parseToolCallParams({
      arguments: {
        content: "Link ledger item to implementation task.",
        context: {
          ledger_id: "LEDGER-TEST-5",
          link: {
            item_id: "item-1",
            link_type: "task",
            target_id: "task-implementation-1",
          },
          revision: 3,
        },
        source: "front-door",
      },
      name: "link_planning_ledger",
    });
    expect(params.name).toBe("link_planning_ledger");
  });

  test("link_planning_ledger wrapper rejects link_type outside the published enum", () => {
    try {
      parseToolCallParams({
        arguments: {
          content: "Link to unsupported target.",
          context: {
            ledger_id: "LEDGER-TEST-6",
            link: {
              item_id: "item-1",
              link_type: "pull_request",
              target_id: "PR-42",
            },
            revision: 3,
          },
          source: "front-door",
        },
        name: "link_planning_ledger",
      });
      throw new Error("Expected Datacore error.");
    } catch (error) {
      expect(isDatacoreError(error)).toBe(true);
      if (!isDatacoreError(error)) throw error;
      expect(error.status).toBe(422);
      expect(error.detail?.field).toBe("context.link.link_type");
    }
  });

  test("close_planning_ledger wrapper rejects ledger_status='open' on close", () => {
    try {
      parseToolCallParams({
        arguments: {
          content: "Close the ledger but with wrong status.",
          context: {
            ledger_id: "LEDGER-TEST-7",
            ledger_status: "open",
            rationale: "Trying to close with status=open.",
            revision: 4,
          },
          source: "front-door",
        },
        name: "close_planning_ledger",
      });
      throw new Error("Expected Datacore error.");
    } catch (error) {
      expect(isDatacoreError(error)).toBe(true);
      if (!isDatacoreError(error)) throw error;
      expect(error.status).toBe(422);
      expect(error.detail?.field).toBe("context.ledger_status");
    }
  });

  test("close_planning_ledger wrapper accepts well-formed closed status", () => {
    const params = parseToolCallParams({
      arguments: {
        content: "Close the ledger.",
        context: {
          ledger_id: "LEDGER-TEST-8",
          ledger_status: "closed",
          rationale: "All items done, evidence linked.",
          revision: 5,
        },
        source: "front-door",
      },
      name: "close_planning_ledger",
    });
    expect(params.name).toBe("close_planning_ledger");
  });

  test("create_planning_ledger wrapper preserves forward-compat for assumptions/constraints/items", () => {
    const params = parseToolCallParams({
      arguments: {
        content: "Create a planning ledger with optional fields.",
        context: {
          assumptions: ["Worker registry stays stable."],
          constraints: ["Stay within auto-workflow-evidence-gate-canary scope."],
          goal: "Verify forward-compatible context fields.",
          items: [
            {
              item_id: "item-1",
              status: "open",
              summary: "Verify forward-compat",
            },
          ],
          ledger_id: "LEDGER-TEST-9",
          ledger_status: "open",
          revision: 1,
        },
        source: "front-door",
      },
      name: "create_planning_ledger",
    });
    expect(params.name).toBe("create_planning_ledger");
  });
});
