import { describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import {
  MCP_TOOL_FRONT_DOOR_BRIEFING,
  MCP_TOOL_GET_TASK_TEAM_STATE,
  MCP_TOOL_LOG_EVENT,
  MCP_TOOL_RECORD_REVIEW_VERDICT,
  MCP_TOOL_START_TASK,
  MCP_TOOL_UPDATE_TASK,
  MCP_TOOL_WAKE_WORKER,
} from "@datacore/runtime-contracts/runtime-mcp";
import {
  assertCloseHandoff,
  assertProjectWorkflowStory,
  assertResumeReworkFlow,
  assertReviewHandoffEvidence,
  parseRunOptions,
  runHumanAiTeamFlow,
  validateHumanAiTeamFlow,
} from "./proof";

function tempRoot(): string {
  const root = join(tmpdir(), `datacore-human-ai-team-flow-${crypto.randomUUID()}`);
  mkdirSync(join(root, ".tmp", "front-door-proof"), { recursive: true });
  return root;
}

function writeJson(path: string, payload: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
}

function rpc(structuredContent: Record<string, unknown>): Record<string, unknown> {
  return { result: { structuredContent } };
}

function setupProof(root: string): string {
  const artifactDir = join(root, ".tmp", "front-door-proof");
  const paths = {
    config: join(artifactDir, "mcp-config.json"),
    tools: join(artifactDir, "tools.json"),
    positiveState: join(artifactDir, "positive-state.json"),
    positiveUpdate: join(artifactDir, "positive-update.json"),
    blockedState: join(artifactDir, "blocked-state.json"),
    reworkRelease: join(artifactDir, "rework-release.json"),
    reworkVerdict: join(artifactDir, "rework-verdict.json"),
    reworkReturn: join(artifactDir, "rework-return.json"),
    approveVerdict: join(artifactDir, "approve-verdict.json"),
    approveClose: join(artifactDir, "approve-close.json"),
    gateway: join(artifactDir, "gateway.json"),
  };

  writeJson(paths.config, { mcpServers: { datacore: { command: "bridge" } } });
  writeJson(paths.tools, { result: { tools: [MCP_TOOL_FRONT_DOOR_BRIEFING, MCP_TOOL_GET_TASK_TEAM_STATE, MCP_TOOL_START_TASK, MCP_TOOL_UPDATE_TASK, MCP_TOOL_WAKE_WORKER, MCP_TOOL_RECORD_REVIEW_VERDICT, MCP_TOOL_LOG_EVENT].map((name) => ({ name })) } });
  writeJson(paths.positiveState, rpc({ task_id: "TASK-POS" }));
  writeJson(paths.positiveUpdate, rpc({ event: { task_id: "TASK-POS" } }));
  writeJson(paths.blockedState, rpc({ lifecycle_readiness: { blockers: [{ category: "missing_decision_readiness" }] } }));
  writeJson(paths.reworkRelease, rpc({ task_id: "TASK-REWORK" }));
  writeJson(paths.reworkVerdict, rpc({ accepted_verdict: "rework_requested" }));
  writeJson(paths.reworkReturn, rpc({ context: { task_id: "TASK-REWORK" } }));
  writeJson(paths.approveVerdict, rpc({ accepted_verdict: "approved" }));
  writeJson(paths.approveClose, rpc({ task_id: "TASK-APPROVE" }));
  writeJson(paths.gateway, {
    request_id: "GW-1",
    provider: "openai-compatible",
    model: "gpt-4o-mini",
    output_text: "stub:gpt-4o-mini:ok",
    usage: { input_tokens: 1, output_tokens: 2, total_tokens: 3 },
  });

  const frontSummaryPath = join(artifactDir, "summary.json");
  writeJson(frontSummaryPath, {
    status: "ok",
    project: "project-a",
    positive_task_id: "TASK-POS",
    lifecycle_rework_task_id: "TASK-REWORK",
    lifecycle_rework_review_task_id: "TASK-REWORK-REVIEW",
    lifecycle_approve_task_id: "TASK-APPROVE",
    lifecycle_approve_review_task_id: "TASK-APPROVE-REVIEW",
    gateway_request_id: "GW-1",
    front_door_mcp_config_path: relative(root, paths.config),
    mcp_tools_list_path: relative(root, paths.tools),
    positive_get_task_team_state_path: relative(root, paths.positiveState),
    positive_update_task_path: relative(root, paths.positiveUpdate),
    lifecycle_blocked_get_task_team_state_path: relative(root, paths.blockedState),
    lifecycle_rework_implementation_release_task_path: relative(root, paths.reworkRelease),
    lifecycle_rework_record_review_verdict_path: relative(root, paths.reworkVerdict),
    lifecycle_rework_return_to_implementation_path: relative(root, paths.reworkReturn),
    lifecycle_approve_record_review_verdict_path: relative(root, paths.approveVerdict),
    lifecycle_approve_close_task_path: relative(root, paths.approveClose),
    gateway_allow_response_path: relative(root, paths.gateway),
  });
  return frontSummaryPath;
}

describe("human-to-AI-team flow proof validator", () => {
  test("keeps human-ai-team-flow proof export surface explicit and stable", async () => {
    const mod = await import("./proof.ts");
    expect(Object.keys(mod).sort()).toEqual([
      "REQUIRED_SUMMARY_FIELDS",
      "REQUIRED_TOOLS",
      "assertBlockedLifecycleState",
      "assertCloseHandoff",
      "assertGatewayResponse",
      "assertMcpConfig",
      "assertProjectWorkflowStory",
      "assertRequiredTools",
      "assertResumeReworkFlow",
      "assertReviewHandoffEvidence",
      "createSummary",
      "expectTaskId",
      "jsonRpcStructuredContent",
      "main",
      "parseArgs",
      "parseRunOptions",
      "readArtifact",
      "readJsonObject",
      "resolveArtifact",
      "resolvePath",
      "runHumanAiTeamFlow",
      "stringField",
      "taskIdFromPayload",
      "validateHumanAiTeamFlow",
    ]);
  });

  test("validates front-door proof artifacts and writes a summary", () => {
    const root = tempRoot();
    try {
      const frontSummaryPath = setupProof(root);
      const summary = validateHumanAiTeamFlow({ frontDoorSummaryPath: frontSummaryPath, summaryPath: join(root, ".tmp", "human-flow", "summary.json") });
      expect(summary.status).toBe("ok");
      expect(summary.project).toBe("project-a");
      expect(summary.sample_tasks).toEqual({
        front_door_delegated_task_id: "TASK-POS",
        decision_gated_implementation_task_id: "TASK-REWORK",
        rework_review_task_id: "TASK-REWORK-REVIEW",
        approval_implementation_task_id: "TASK-APPROVE",
        approval_review_task_id: "TASK-APPROVE-REVIEW",
      });
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("fails when a required MCP tool is absent", () => {
    const root = tempRoot();
    try {
      const frontSummaryPath = setupProof(root);
      writeJson(join(root, ".tmp", "front-door-proof", "tools.json"), { result: { tools: [{ name: MCP_TOOL_START_TASK }] } });
      expect(() => validateHumanAiTeamFlow({ frontDoorSummaryPath: frontSummaryPath, summaryPath: join(root, "summary.json") })).toThrow("missing human-to-AI-team tools");
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("run command reuses existing front-door artifacts when requested", () => {
    const root = tempRoot();
    try {
      const frontSummaryPath = setupProof(root);
      const outputDir = join(root, ".tmp", "human-flow");
      const options = parseRunOptions([
        "--skip-front-door-proof",
        "--output-dir",
        outputDir,
      ], {
        DATACORE_FRONT_DOOR_PROOF_ARTIFACT_DIR: dirname(frontSummaryPath),
      });
      const commands: readonly string[][] = [];

      const summary = runHumanAiTeamFlow(options, {
        run(command) {
          commands.push([...command]);
          return 0;
        },
      });

      expect(commands).toEqual([]);
      expect(summary.status).toBe("ok");
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("run command invokes the front-door proof by default", () => {
    const root = tempRoot();
    try {
      setupProof(root);
      const options = parseRunOptions([], {
        DATACORE_FRONT_DOOR_PROOF_ARTIFACT_DIR: join(root, ".tmp", "front-door-proof"),
        DATACORE_HUMAN_AI_TEAM_FLOW_ARTIFACT_DIR: join(root, ".tmp", "human-flow"),
      });
      const commands: readonly string[][] = [];

      runHumanAiTeamFlow(options, {
        run(command) {
          commands.push([...command]);
          return 0;
        },
      });

      expect(commands).toEqual([
        ["bash", `${options.platformRoot}/proofs/front-door/run.sh`, "--target", "local"],
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("workflow story assertions validate review, rework, close, and project queue readbacks", () => {
    assertReviewHandoffEvidence({
      review_handoff_evidence: {
        evidence_coverage: {
          missing_required_evidence: ["review_note"],
          required_evidence: ["diff_link", "review_note"],
          satisfied_required_evidence: ["diff_link"],
        },
        review_ready: false,
        review_ready_reason: "Missing required evidence: review_note",
      },
    } as any);

    assertResumeReworkFlow({
      execution_transition: {
        front_door_action: "prepare_execution_transition",
      },
      recommended_next_action: {
        action: "wake_worker",
        reason: "Rework can resume through execution transition.",
      },
      rework_ready: true,
    } as any);

    assertCloseHandoff({
      close_handoff: {
        close_ready: false,
        close_ready_reason: "Missing close requirements: linked lesson capture",
        evidence_coverage: {
          missing_required_evidence: ["lesson_link"],
          required_evidence: ["diff_link", "lesson_link"],
          satisfied_required_evidence: ["diff_link"],
        },
        missing_close_requirements: ["linked lesson capture"],
      },
    } as any);

    assertProjectWorkflowStory({
      blocked_summary: {
        total_blocked_count: 1,
      },
      front_door_action: "project_next_work_set",
      recommended_tasks: [
        {
          task_id: "task-1",
        },
      ],
    } as any);
  });
});
