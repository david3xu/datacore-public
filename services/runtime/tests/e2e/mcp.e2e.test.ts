import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { IMPLEMENTATION_DEFAULT_REQUIRED_EVIDENCE } from "@datacore/lifecycle-vocabulary";
import {
  AGY_CLI_MODEL_ALIASES,
  defaultProfileAiWorkerProfiles,
} from "@datacore/platform-contracts/ai-worker-catalog";
import { ROLE_GUIDANCE_CONTRACT } from "../../src/features/memory/access-patterns.ts";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { Pool } from "pg";
import {
  MCP_TOOL_GET_WORKERS,
  RUNTIME_MCP_TOOLS_ALL,
} from "@datacore/runtime-contracts/runtime-mcp";

import { startRuntimeServer, type RunningServer } from "../../src/app/server.ts";

const databaseUrl = process.env.DATACORE_TEST_DATABASE_URL;
const apiKey = "mcp-test-api-key";
const encryptionKey = "mcp-test-encryption-key";
const defaultProject = `mcp-default-${randomUUID().slice(0, 8)}`;
let serverPort = 0; // OS-assigned; read back from the started server
const searchPhrase = `mcp search proof ${Date.now()}`;
const decisionSummary = `mcp decision ${Date.now()}`;
const agent = "claude-code";

// The same rule the front-door briefing uses (agentIdForPhase in
// features/front-door/briefing.ts): the first registry worker that declares the
// phase. Deriving it here keeps the assertions valid when the catalog's default
// families change, instead of pinning names that have since been retired.
function phaseAgentId(phase: string): string {
  const worker = defaultProfileAiWorkerProfiles().find((entry) =>
    entry.phases.some((declaredPhase) => declaredPhase === phase)
  );
  if (!worker) throw new Error(`AI worker default profile has no worker for phase "${phase}".`);
  return worker.agent_id;
}

let runtime: RunningServer | undefined;
let pool: Pool | undefined;
let workerDataDir: string | undefined;

async function mcpRequest(
  body: Record<string, unknown>,
  headers?: Record<string, string>,
): Promise<Response> {
  return fetch(`http://127.0.0.1:${serverPort}/mcp`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      ...(headers ?? {}),
    },
    body: JSON.stringify(body),
  });
}

describe("POST /mcp", () => {
  beforeAll(async () => {
    if (!databaseUrl) {
      throw new Error(
        "DATACORE_TEST_DATABASE_URL is required for Slice 6 e2e coverage.",
      );
    }

    pool = new Pool({ connectionString: databaseUrl });
    workerDataDir = mkdtempSync(join(tmpdir(), "datacore-workers-"));
    writeFileSync(
      join(workerDataDir, "worker-registry.json"),
      JSON.stringify(
        {
          server_name: "datacore",
          workers: [
            {
              agent_id: "codex-worker@gpt-6-luna",
              cli: "codex",
              model_alias: "gpt-6-luna",
              phases: ["implementation", "rework"],
            },
            {
              agent_id: "codex-review@gpt-6.1-sol",
              cli: "codex",
              model_alias: "gpt-6.1-sol",
              phases: ["review"],
            },
          ],
        },
        null,
        2,
      ) + "\n",
    );
    writeFileSync(
      join(workerDataDir, "worker-presence.json"),
      JSON.stringify(
        {
          contract: "launcher_session_best_effort_v1",
          workers: [
            {
              agent_id: "codex-worker@gpt-6-luna",
              cli: "codex",
              launcher: "codex",
              live_session_started_at: "2026-04-29T12:00:00Z",
              model_alias: "gpt-6-luna",
            },
          ],
        },
        null,
        2,
      ) + "\n",
    );
    runtime = await startRuntimeServer({
      databaseUrl,
      defaultProject,
      encryptionKey,
      httpApiKey: apiKey,
      httpPort: 0,
      searchBackend: "postgres",
      storageBackend: "postgres",
      workerPresencePath: join(workerDataDir, "worker-presence.json"),
      workerRegistryPath: join(workerDataDir, "worker-registry.json"),
    });
    serverPort = runtime.port;
  });

  afterAll(async () => {
    if (pool) {
      await pool.query("DELETE FROM projected_facts WHERE project = $1", [defaultProject]);
      await pool.query("SET datacore.allow_event_mutation = 'on'");
      await pool.query("DELETE FROM events WHERE project = $1", [defaultProject]);
      await pool.query("RESET datacore.allow_event_mutation");
    }
    await runtime?.shutdown();
    await pool?.end();
    if (workerDataDir) {
      rmSync(workerDataDir, { force: true, recursive: true });
    }
  });

  test("initializes and exposes proven feature services through MCP", async () => {
    const taskId = `mcp-task-${randomUUID().slice(0, 8)}`;
    const implementationTaskId = `mcp-impl-${randomUUID().slice(0, 8)}`;
    const reviewTaskId = `mcp-review-${randomUUID().slice(0, 8)}`;

    const unauthorized = await fetch(`http://127.0.0.1:${serverPort}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
      }),
    });

    expect(unauthorized.status).toBe(401);

    const initialize = await mcpRequest({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        clientInfo: {
          name: "bun-test",
          version: "0.0.0",
        },
        protocolVersion: "2024-11-05",
      },
    });

    expect(initialize.status).toBe(200);
    const initializePayload = (await initialize.json()) as {
      result: {
        protocolVersion: string;
        serverInfo: { name: string; version: string };
        capabilities: { tools: { listChanged: boolean } };
      };
    };
    expect(initializePayload.result.protocolVersion).toBe("2024-11-05");
    expect(initializePayload.result.serverInfo.name).toBe("datacore");
    expect(initializePayload.result.capabilities.tools.listChanged).toBe(false);

    const toolList = await mcpRequest({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
    });
    expect(toolList.status).toBe(200);
    const toolListPayload = (await toolList.json()) as {
      result: { tools: Array<{ name: string }> };
    };
    expect(toolListPayload.result.tools.map((tool) => tool.name).sort()).toEqual([
      ...RUNTIME_MCP_TOOLS_ALL,
    ].sort());

    const workers = await mcpRequest({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: {
        name: MCP_TOOL_GET_WORKERS,
        arguments: {
          state: "live",
        },
      },
    });
    expect(workers.status).toBe(200);
    const workersPayload = (await workers.json()) as {
      result: {
        structuredContent: {
          count: number;
          presence_source: { contract: string; live_count: number; status: string };
          registry_source: { status: string; worker_count: number };
          state_filter: string;
          worker_summary: {
            live_count: number;
            registered_count: number;
            total: number;
          };
          workers: Array<{
            agent_id: string;
            launcher?: string;
            live: boolean;
            liveness_reason: string;
            liveness_state: string;
            registered: boolean;
          }>;
        };
      };
    };
    expect(workersPayload.result.structuredContent.count).toBe(1);
    expect(workersPayload.result.structuredContent.state_filter).toBe("live");
    expect(workersPayload.result.structuredContent.registry_source.worker_count).toBe(2);
    expect(workersPayload.result.structuredContent.registry_source.status).toBe("loaded");
    expect(workersPayload.result.structuredContent.presence_source.contract).toBe(
      "launcher_session_best_effort_v1",
    );
    expect(workersPayload.result.structuredContent.presence_source.live_count).toBe(1);
    expect(workersPayload.result.structuredContent.presence_source.status).toBe("loaded");
    expect(workersPayload.result.structuredContent.worker_summary).toMatchObject({
      live_count: 1,
      registered_count: 2,
      total: 1,
    });
    expect(workersPayload.result.structuredContent.workers).toEqual([
      expect.objectContaining({
        agent_id: "codex-worker@gpt-6-luna",
        launcher: "codex",
        live: true,
        liveness_state: "launcher_hint",
        registered: true,
      }),
    ]);

    const noteWrite = await mcpRequest({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: {
        name: "log_event",
        arguments: {
          project: defaultProject,
          source: agent,
          type: "note",
          content: searchPhrase,
        },
      },
    });
    expect(noteWrite.status).toBe(200);
    const notePayload = (await noteWrite.json()) as {
      result: { structuredContent: { project: string; content: string } };
    };
    expect(notePayload.result.structuredContent.project).toBe(defaultProject);
    expect(notePayload.result.structuredContent.content).toBe(searchPhrase);

    const decisionWrite = await mcpRequest({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: {
        name: "log_event",
        arguments: {
          project: defaultProject,
          source: "tech-lead",
          type: "decision",
          content: decisionSummary,
        },
      },
    });
    expect(decisionWrite.status).toBe(200);

    const startedTask = await mcpRequest({
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: {
        name: "start_task",
        arguments: {
          assigned_to: agent,
          project: defaultProject,
          source: agent,
          summary: "Investigate MCP task parity",
          task_id: taskId,
          task_type: "review",
        },
      },
    });
    expect(startedTask.status).toBe(200);
    const startedTaskPayload = (await startedTask.json()) as {
      result: { structuredContent: { type: string } };
    };
    expect(startedTaskPayload.result.structuredContent.type).toBe("task_start");

    const requestedAction = await mcpRequest({
      jsonrpc: "2.0",
      id: 6.5,
      method: "tools/call",
      params: {
        name: "request_task_action",
        arguments: {
          action: "continue",
          project: defaultProject,
          source: agent,
          task_id: taskId,
        },
      },
    });
    expect(requestedAction.status).toBe(200);
    const requestedActionPayload = (await requestedAction.json()) as {
      result: {
        structuredContent: {
          accepted_action: string;
          current_status: string;
          event: { type: string };
          task_id: string;
        };
      };
    };
    expect(requestedActionPayload.result.structuredContent.accepted_action).toBe("continue");
    expect(requestedActionPayload.result.structuredContent.current_status).toBe("created");
    expect(requestedActionPayload.result.structuredContent.event.type).toBe(
      "task_action_request",
    );
    expect(requestedActionPayload.result.structuredContent.task_id).toBe(taskId);

    const startedImplementationTask = await mcpRequest({
      jsonrpc: "2.0",
      id: 6.6,
      method: "tools/call",
      params: {
        name: "start_task",
        arguments: {
          assigned_to: "codex-worker@gpt-6-luna",
          project: defaultProject,
          source: agent,
          summary: "Implement runtime review verdict support",
          task_id: implementationTaskId,
          context: {
            decision_ref: "ADR-mcp-review-verdict",
            phase: "implementation",
          },
        },
      },
    });
    expect(startedImplementationTask.status).toBe(200);

    const startedReviewTask = await mcpRequest({
      jsonrpc: "2.0",
      id: 6.7,
      method: "tools/call",
      params: {
        name: "start_task",
        arguments: {
          assigned_to: "codex-review@gpt-6.1-sol",
          project: defaultProject,
          source: agent,
          summary: "Review runtime review verdict support",
          task_id: reviewTaskId,
          context: {
            phase: "review",
            review_for: implementationTaskId,
          },
        },
      },
    });
    expect(startedReviewTask.status).toBe(200);

    const reviewVerdict = await mcpRequest({
      jsonrpc: "2.0",
      id: 6.8,
      method: "tools/call",
      params: {
        name: "record_review_verdict",
        arguments: {
          content: "Retry coverage is still missing before approval.",
          evidence: ["review_note", "diff_link"],
          project: defaultProject,
          source: "codex-review@gpt-6.1-sol",
          task_id: reviewTaskId,
          verdict: "rework_requested",
        },
      },
    });
    expect(reviewVerdict.status).toBe(200);
    const reviewVerdictPayload = (await reviewVerdict.json()) as {
      result: {
        structuredContent: {
          accepted_verdict: string;
          current_status: string;
          event: { type: string };
          review_for: string;
          task_id: string;
        };
      };
    };
    expect(reviewVerdictPayload.result.structuredContent.accepted_verdict).toBe(
      "rework_requested",
    );
    expect(reviewVerdictPayload.result.structuredContent.current_status).toBe("created");
    expect(reviewVerdictPayload.result.structuredContent.event.type).toBe(
      "task_review_verdict",
    );
    expect(reviewVerdictPayload.result.structuredContent.review_for).toBe(
      implementationTaskId,
    );
    expect(reviewVerdictPayload.result.structuredContent.task_id).toBe(reviewTaskId);

    const reviewTeamState = await mcpRequest({
      jsonrpc: "2.0",
      id: 6.9,
      method: "tools/call",
      params: {
        name: "get_task_team_state",
        arguments: {
          project: defaultProject,
          task_id: reviewTaskId,
        },
      },
    });
    expect(reviewTeamState.status).toBe(200);
    const reviewTeamStatePayload = (await reviewTeamState.json()) as {
      result: {
        structuredContent: {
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
            source: string;
            verdict: string;
          } | null;
          review_for: string | null;
        };
      };
    };
    expect(reviewTeamStatePayload.result.structuredContent.review_for).toBe(
      implementationTaskId,
    );
    expect(reviewTeamStatePayload.result.structuredContent.lifecycle_readiness).toEqual({
      blockers: [],
      ready: true,
      summary: "Review can proceed from the current Runtime state.",
    });
    expect(reviewTeamStatePayload.result.structuredContent.latest_review_verdict).toEqual(
      expect.objectContaining({
        content: "Retry coverage is still missing before approval.",
        evidence: ["review_note", "diff_link"],
        source: "codex-review@gpt-6.1-sol",
        verdict: "rework_requested",
      }),
    );


    const wakeWorker = await mcpRequest({
      jsonrpc: "2.0",
      id: 6.92,
      method: "tools/call",
      params: {
        name: "wake_worker",
        arguments: {
          project: defaultProject,
          requested_assigned_to: "codex-worker@gpt-6-luna",
          source: agent,
          task_id: implementationTaskId,
        },
      },
    });
    expect(wakeWorker.status).toBe(200);
    const wakeWorkerPayload = (await wakeWorker.json()) as {
      result: {
        structuredContent: {
          action_request: {
            accepted_action: string;
            requested_assigned_to: string | null;
            task_id: string;
          };
          front_door_action: string;
          task_team_state: { latest_action_request: { action: string } | null; task_id: string };
        };
      };
    };
    expect(wakeWorkerPayload.result.structuredContent.front_door_action).toBe(
      "wake_worker",
    );
    expect(wakeWorkerPayload.result.structuredContent.action_request).toEqual(
      expect.objectContaining({
        accepted_action: "delegate",
        requested_assigned_to: "codex-worker@gpt-6-luna",
        task_id: implementationTaskId,
      }),
    );
    expect(
      wakeWorkerPayload.result.structuredContent.task_team_state.latest_action_request
        ?.action,
    ).toBe("delegate");

    const reworkRequest = await mcpRequest({
      jsonrpc: "2.0",
      id: 6.93,
      method: "tools/call",
      params: {
        name: "request_rework",
        arguments: {
          content: "Front-door wrapper confirms rework is needed.",
          evidence: ["wrapper_review_note"],
          project: defaultProject,
          source: "codex-review@gpt-6.1-sol",
          task_id: reviewTaskId,
        },
      },
    });
    expect(reworkRequest.status).toBe(200);
    const reworkRequestPayload = (await reworkRequest.json()) as {
      result: {
        structuredContent: {
          front_door_action: string;
          review_task_team_state: { task_id: string };
          review_verdict: { accepted_verdict: string; review_for: string; task_id: string };
          reviewed_task_team_state: { task_id: string };
        };
      };
    };
    expect(reworkRequestPayload.result.structuredContent.front_door_action).toBe(
      "request_rework",
    );
    expect(reworkRequestPayload.result.structuredContent.review_verdict).toEqual(
      expect.objectContaining({
        accepted_verdict: "rework_requested",
        review_for: implementationTaskId,
        task_id: reviewTaskId,
      }),
    );
    expect(reworkRequestPayload.result.structuredContent.review_task_team_state.task_id).toBe(
      reviewTaskId,
    );
    expect(reworkRequestPayload.result.structuredContent.reviewed_task_team_state.task_id).toBe(
      implementationTaskId,
    );

    const healthOf = await mcpRequest({
      jsonrpc: "2.0",
      id: 6.94,
      method: "tools/call",
      params: {
        name: "front_door_health_of",
        arguments: {
          project: defaultProject,
          task_id: implementationTaskId,
        },
      },
    });
    expect(healthOf.status).toBe(200);
    const healthOfPayload = (await healthOf.json()) as {
      result: {
        structuredContent: {
          front_door_action: string;
          task_team_state: {
            latest_action_request: { action: string } | null;
            task_id: string;
          };
        };
      };
    };
    expect(healthOfPayload.result.structuredContent.front_door_action).toBe(
      "front_door_health_of",
    );
    expect(healthOfPayload.result.structuredContent.task_team_state.task_id).toBe(
      implementationTaskId,
    );
    expect(
      healthOfPayload.result.structuredContent.task_team_state.latest_action_request
        ?.action,
    ).toBe("delegate");

    const nextActionOf = await mcpRequest({
      jsonrpc: "2.0",
      id: 6.95,
      method: "tools/call",
      params: {
        name: "front_door_next_action_of",
        arguments: {
          project: defaultProject,
          task_id: implementationTaskId,
        },
      },
    });
    expect(nextActionOf.status).toBe(200);
    const nextActionPayload = (await nextActionOf.json()) as {
      result: {
        structuredContent: {
          allowed_actions: Array<{ action: string; reason: string }>;
          disallowed_actions: Array<{ action: string; reason: string }>;
          front_door_action: string;
          recommended_next_action: { action: string; reason: string };
          recommended_next_actor: { agent_id?: string; kind: string };
          task_id: string;
        };
      };
    };
    expect(nextActionPayload.result.structuredContent.front_door_action).toBe(
      "front_door_next_action_of",
    );
    expect(nextActionPayload.result.structuredContent.task_id).toBe(
      implementationTaskId,
    );
    expect(nextActionPayload.result.structuredContent.recommended_next_action.action).toBe(
      "wake_worker",
    );
    expect(nextActionPayload.result.structuredContent.recommended_next_actor.kind).toBe(
      "worker",
    );
    expect(nextActionPayload.result.structuredContent.allowed_actions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ action: "wake_worker" }),
      ]),
    );

    // send_to_review requires the implementation task to be completed
    // (isReviewHandoffReady: phase implementation/rework + status
    // completed + lifecycle ready). Complete it before the handoff.
    // Satisfy the graph-backed code_graph_updated default: declare-only
    // is not enough — a task-linked code_node/code_edge event must
    // exist (gap-6 graph-backed semantics). Log one the way a worker
    // records a code-graph update.
    const codeGraphEvent = await mcpRequest({
      jsonrpc: "2.0",
      id: 6.904,
      method: "tools/call",
      params: {
        name: "log_event",
        arguments: {
          content: "Implementation updated the code graph for the proven-services flow.",
          context: {
            kind: "module",
            node_id: `code:services/proof/${implementationTaskId}.ts`,
            task_id: implementationTaskId,
          },
          project: defaultProject,
          source: agent,
          type: "code_node",
        },
      },
    });
    expect(codeGraphEvent.status).toBe(200);

    const completedImplementation = await mcpRequest({
      jsonrpc: "2.0",
      id: 6.905,
      method: "tools/call",
      params: {
        name: "update_task",
        arguments: {
          content: "Implementation finished; ready for review handoff.",
          // Declare the Gap-3 creation-time evidence default on
          // completion: since Gap 10, a completed implementation task
          // with unmet declared evidence blocks lifecycle readiness,
          // and the front door stops recommending send_to_review.
          // Each key carries a detail: the substantiation gate rejects
          // the six bare category keys (the shape that once passed with
          // no commit behind it), so bare keys leave readiness false and
          // send_to_review refuses the handoff. This is the realistic
          // worker happy path.
          context: {
            evidence: IMPLEMENTATION_DEFAULT_REQUIRED_EVIDENCE.map(
              (key) => `${key}: proven-services flow for ${implementationTaskId}`,
            ),
            phase: "implementation",
          },
          project: defaultProject,
          source: agent,
          status: "completed",
          task_id: implementationTaskId,
        },
      },
    });
    expect(completedImplementation.status).toBe(200);
    const completedImplementationPayload = (await completedImplementation.json()) as {
      result: { structuredContent: { type: string } };
    };
    expect(completedImplementationPayload.result.structuredContent.type).toBe("task_complete");

    const sendToReview = await mcpRequest({
      jsonrpc: "2.0",
      id: 6.91,
      method: "tools/call",
      params: {
        name: "send_to_review",
        arguments: {
          project: defaultProject,
          requested_reviewer: "codex-review@gpt-6.1-sol",
          source: agent,
          task_id: implementationTaskId,
        },
      },
    });
    expect(sendToReview.status).toBe(200);
    const sendToReviewPayload = (await sendToReview.json()) as {
      result: {
        structuredContent: {
          action_request: {
            accepted_action: string;
            requested_assigned_to: string | null;
            task_id: string;
          };
          front_door_action: string;
          review_task_created: boolean;
          review_task_id: string;
          task_team_state: { latest_action_request: { action: string } | null; task_id: string };
        };
      };
    };
    expect(sendToReviewPayload.result.structuredContent.front_door_action).toBe(
      "send_to_review",
    );
    expect(sendToReviewPayload.result.structuredContent.action_request).toEqual(
      expect.objectContaining({
        accepted_action: "review",
        requested_assigned_to: "codex-review@gpt-6.1-sol",
        task_id: implementationTaskId,
      }),
    );
    expect(sendToReviewPayload.result.structuredContent.task_team_state.task_id).toBe(
      implementationTaskId,
    );
    // The pre-created review task already carries a recorded verdict and
    // is terminal; send_to_review starts the next review cycle as a new
    // task (ensureReviewTask sequence 2).
    expect(sendToReviewPayload.result.structuredContent.review_task_created).toBe(true);
    expect(sendToReviewPayload.result.structuredContent.review_task_id).toBe(
      `${implementationTaskId}-review-2`,
    );
    // The task_team_state in the response is snapshotted BEFORE the
    // review action request is appended (actions.ts reads teamState for
    // the readiness gate, then appends the action), so the latest action
    // it reflects is the preceding wake_worker delegate.
    expect(
      sendToReviewPayload.result.structuredContent.task_team_state.latest_action_request
        ?.action,
    ).toBe("delegate");

    const completedTask = await mcpRequest({
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: {
        name: "update_task",
        arguments: {
          content: "MCP task parity verified",
          project: defaultProject,
          source: agent,
          status: "completed",
          task_id: taskId,
        },
      },
    });
    expect(completedTask.status).toBe(200);
    const completedTaskPayload = (await completedTask.json()) as {
      result: { structuredContent: { type: string } };
    };
    expect(completedTaskPayload.result.structuredContent.type).toBe("task_complete");

    const search = await mcpRequest({
      jsonrpc: "2.0",
      id: 8,
      method: "tools/call",
      params: {
        name: "search",
        arguments: {
          project: defaultProject,
          query: searchPhrase,
        },
      },
    });
    expect(search.status).toBe(200);
    const searchPayload = (await search.json()) as {
      result: {
        structuredContent: {
          count: number;
          project: string;
          results: Array<{ content: string; project: string }>;
        };
      };
    };
    expect(searchPayload.result.structuredContent.project).toBe(defaultProject);
    expect(searchPayload.result.structuredContent.count).toBe(1);
    expect(searchPayload.result.structuredContent.results[0]?.content).toContain(
      searchPhrase,
    );

    const warmStart = await mcpRequest({
      jsonrpc: "2.0",
      id: 9,
      method: "tools/call",
      params: {
        name: "warm_start",
        arguments: {
          agent,
          project: defaultProject,
        },
      },
    });
    expect(warmStart.status).toBe(200);
    const warmStartPayload = (await warmStart.json()) as {
      result: {
        structuredContent: {
          project: string;
          preamble: string;
          layers_included: string[];
        };
      };
    };
    expect(warmStartPayload.result.structuredContent.project).toBe(defaultProject);
    expect(warmStartPayload.result.structuredContent.layers_included).toContain("L0");
    expect(warmStartPayload.result.structuredContent.preamble).toContain(searchPhrase);
    expect(warmStartPayload.result.structuredContent.preamble).toContain(
      decisionSummary,
    );

    const tasks = await mcpRequest({
      jsonrpc: "2.0",
      id: 9,
      method: "tools/call",
      params: {
        name: "get_tasks",
        arguments: {
          project: defaultProject,
          status: "completed",
        },
      },
    });
    expect(tasks.status).toBe(200);
    const tasksPayload = (await tasks.json()) as {
      result: {
        structuredContent: {
          count: number;
          project: string;
          tasks: Array<{ status: string; task_id: string }>;
        };
      };
    };
    expect(tasksPayload.result.structuredContent.project).toBe(defaultProject);
    // Three tasks complete in this proof: the parity task (explicit
    // update), the implementation task (completed before review
    // handoff), and the first review task (terminal once its verdict
    // was recorded).
    expect(tasksPayload.result.structuredContent.count).toBe(3);
    expect(
      tasksPayload.result.structuredContent.tasks.map((task) => task.task_id).sort(),
    ).toEqual([implementationTaskId, taskId, reviewTaskId].sort());
    expect(
      tasksPayload.result.structuredContent.tasks.every((task) => task.status === "completed"),
    ).toBe(true);

    const facts = await mcpRequest({
      jsonrpc: "2.0",
      id: 10,
      method: "tools/call",
      params: {
        name: "get_facts",
        arguments: {
          limit: 10,
          project: defaultProject,
        },
      },
    });
    expect(facts.status).toBe(200);
    const factsPayload = (await facts.json()) as {
      result: {
        structuredContent: {
          count: number;
          project: string;
          facts: Array<{ summary: string; type: string }>;
        };
      };
    };
    expect(factsPayload.result.structuredContent.project).toBe(defaultProject);
    expect(factsPayload.result.structuredContent.count).toBe(1);
    expect(factsPayload.result.structuredContent.facts[0]?.summary).toBe(
      decisionSummary,
    );
    expect(factsPayload.result.structuredContent.facts[0]?.type).toBe("decision");

    const questionThreadId = `q-${taskId}`;
    const askedQuestion = await mcpRequest({
      jsonrpc: "2.0",
      id: 11,
      method: "tools/call",
      params: {
        name: "log_event",
        arguments: {
          content: "Should the runtime expose get_questions before read cutover?",
          context: {
            asked_by: agent,
            directed_to: "claude-desktop",
            status: "open",
            task_id: taskId,
            thread_id: questionThreadId,
          },
          project: defaultProject,
          source: agent,
          type: "question",
        },
      },
    });
    expect(askedQuestion.status).toBe(200);

    const answeredQuestion = await mcpRequest({
      jsonrpc: "2.0",
      id: 12,
      method: "tools/call",
      params: {
        name: "log_event",
        arguments: {
          content: "Yes. Startup discipline depends on it even if deep_search stays deferred.",
          context: {
            answered_by: "claude-desktop",
            status: "answered",
            thread_id: questionThreadId,
          },
          project: defaultProject,
          source: "claude-desktop",
          type: "answer",
        },
      },
    });
    expect(answeredQuestion.status).toBe(200);

    const getQuestions = await mcpRequest({
      jsonrpc: "2.0",
      id: 13,
      method: "tools/call",
      params: {
        name: "get_questions",
        arguments: {
          directed_to: "claude-desktop",
          project: defaultProject,
          status: "answered",
          task_id: taskId,
        },
      },
    });
    expect(getQuestions.status).toBe(200);
    const getQuestionsPayload = (await getQuestions.json()) as {
      result: {
        structuredContent: {
          count: number;
          project: string;
          questions: Array<{
            answer?: { content: string };
            directed_to?: string;
            question: { content: string; type: string };
            status: string;
            task_id?: string;
            thread_id: string;
          }>;
          status_filter: string;
        };
      };
    };
    expect(getQuestionsPayload.result.structuredContent.project).toBe(defaultProject);
    expect(getQuestionsPayload.result.structuredContent.status_filter).toBe("answered");
    expect(getQuestionsPayload.result.structuredContent.count).toBe(1);
    expect(
      getQuestionsPayload.result.structuredContent.questions[0]?.thread_id,
    ).toBe(questionThreadId);
    expect(
      getQuestionsPayload.result.structuredContent.questions[0]?.directed_to,
    ).toBe("claude-desktop");
    expect(
      getQuestionsPayload.result.structuredContent.questions[0]?.task_id,
    ).toBe(taskId);
    expect(
      getQuestionsPayload.result.structuredContent.questions[0]?.question.type,
    ).toBe("question");
    expect(
      getQuestionsPayload.result.structuredContent.questions[0]?.status,
    ).toBe("answered");
    expect(
      getQuestionsPayload.result.structuredContent.questions[0]?.answer?.content,
    ).toContain("Startup discipline depends on it");

    const frontDoorBriefing = await mcpRequest({
      jsonrpc: "2.0",
      id: 14,
      method: "tools/call",
      params: {
        name: "front_door_briefing",
        arguments: {
          decisions_limit: 10,
          lessons_limit: 10,
          project: defaultProject,
          task_limit: 10,
        },
      },
    });
    expect(frontDoorBriefing.status).toBe(200);
    const frontDoorBriefingPayload = (await frontDoorBriefing.json()) as {
      result: {
        structuredContent: {
          active_tasks_by_phase: Record<string, Array<{ task_id: string }>>;
          next_steps: Array<{ hint: string; task_id: string }>;
          project_context: { project: string; scoped_to_task_id?: string; source: string };
          recent_decisions: Array<{ summary: string }>;
          role_guidance: {
            contract: string;
            assignment_patterns: { implementation: string; review: string; design: string };
            role_boundaries: string[];
            worker_catalog: Array<{
              cli: string;
              default_model_alias?: string;
              default_worker_pattern?: string;
              model_aliases: string[];
              lifecycle_slices: string[];
              phases: string[];
              primary_use: string;
              known_issue: string;
              handling_rule: string;
              support_status: string;
            }>;
          };
          task_team_states: Array<{ task_id: string; lifecycle_readiness: { ready: boolean } }>;
          workers: Array<{ agent_id: string; live: boolean; registered: boolean }>;
        };
      };
    };
    expect(frontDoorBriefingPayload.result.structuredContent.project_context).toEqual(
      expect.objectContaining({
        project: defaultProject,
        source: "explicit_argument",
      }),
    );
    // The implementation task is completed by this point; the active
    // surface is the second-cycle review task spawned by send_to_review.
    const activeReviewTaskId = `${implementationTaskId}-review-2`;
    expect(
      Object.values(frontDoorBriefingPayload.result.structuredContent.active_tasks_by_phase)
        .flat()
        .map((task) => task.task_id),
    ).toContain(activeReviewTaskId);
    expect(
      frontDoorBriefingPayload.result.structuredContent.next_steps.map((step) => step.task_id),
    ).toContain(activeReviewTaskId);
    expect(
      frontDoorBriefingPayload.result.structuredContent.task_team_states.map((task) => task.task_id),
    ).toContain(activeReviewTaskId);
    expect(frontDoorBriefingPayload.result.structuredContent.recent_decisions[0]?.summary).toBe(
      decisionSummary,
    );
    expect(frontDoorBriefingPayload.result.structuredContent.role_guidance).toEqual(
      expect.objectContaining({
        contract: ROLE_GUIDANCE_CONTRACT,
        assignment_patterns: expect.objectContaining({
          design: expect.stringContaining("linked review task"),
          implementation: phaseAgentId("implementation"),
          rework: phaseAgentId("rework"),
          review: `${phaseAgentId("review")} with phase=review`,
        }),
      }),
    );
    expect(frontDoorBriefingPayload.result.structuredContent.role_guidance.role_boundaries).toContain(
      `Do not treat ${phaseAgentId("review")} as the team coordinator; it is a review worker today.`,
    );
    expect(frontDoorBriefingPayload.result.structuredContent.role_guidance.role_boundaries).toContain(
      "Do not assign design-phase or implementation-phase tasks directly to a review worker; route them through a linked review task.",
    );
    expect(frontDoorBriefingPayload.result.structuredContent.role_guidance.worker_catalog).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          lifecycle_slices: expect.arrayContaining(["direct_implementation_tight_edit_test"]),
          phases: expect.arrayContaining(["implementation", "rework"]),
          support_status: "product-owned",
        }),
        expect.objectContaining({
          lifecycle_slices: ["review_and_critique"],
          phases: ["review"],
          support_status: "product-owned",
        }),
      ]),
    );
    const agyCatalog = frontDoorBriefingPayload.result.structuredContent.role_guidance.worker_catalog;
    for (const worker of agyCatalog) {
      expect(worker).not.toHaveProperty("fallback_cli");
      expect(worker).not.toHaveProperty("recommended_mode");
      expect(worker).not.toHaveProperty("lean_wrapper_candidate");
    }
    const agyImplementation = agyCatalog.find((worker) => worker.cli === "agy" && worker.phases.includes("implementation"));
    const agyReview = agyCatalog.find((worker) => worker.cli === "agy" && worker.phases.includes("review"));
    expect(agyImplementation?.model_aliases).toEqual(AGY_CLI_MODEL_ALIASES);
    expect(agyReview?.model_aliases).toEqual(agyImplementation?.model_aliases);
    expect(agyImplementation).not.toHaveProperty("default_model_alias");
    expect(agyReview).not.toHaveProperty("default_model_alias");
    expect(
      frontDoorBriefingPayload.result.structuredContent.workers.filter((worker) => worker.live),
    ).toHaveLength(1);
    expect(
      frontDoorBriefingPayload.result.structuredContent.workers.filter((worker) => worker.registered),
    ).toHaveLength(2);
  });

  test("keeps an authenticated streamable HTTP channel open on GET /mcp", async () => {
    const unauthorized = await fetch(`http://127.0.0.1:${serverPort}/mcp`, {
      method: "GET",
      headers: {
        Accept: "text/event-stream",
      },
    });
    expect(unauthorized.status).toBe(401);

    const streamResponse = await fetch(`http://127.0.0.1:${serverPort}/mcp`, {
      method: "GET",
      headers: {
        Accept: "text/event-stream",
        Authorization: `Bearer ${apiKey}`,
      },
    });
    expect(streamResponse.status).toBe(200);
    expect(streamResponse.headers.get("content-type")).toContain("text/event-stream");

    const reader = streamResponse.body?.getReader();
    expect(reader).toBeDefined();
    const firstChunk = await reader!.read();
    expect(firstChunk.done).toBe(false);
    expect(new TextDecoder().decode(firstChunk.value)).toContain(": connected");
    await reader!.cancel();
  });

  test("returns tool errors for closed-schema violations and null project values", async () => {
    const unknownField = await mcpRequest({
      jsonrpc: "2.0",
      id: 21,
      method: "tools/call",
      params: {
        name: "search",
        arguments: {
          query: searchPhrase,
          unexpected: true,
        },
      },
    });
    expect(unknownField.status).toBe(200);
    const unknownFieldPayload = (await unknownField.json()) as {
      result: { isError: boolean; structuredContent: { error: { detail?: { field?: string } } } };
    };
    // Closed-schema violations are tool errors (isError), not JSON-RPC protocol
    // errors: the caller -- often a model -- must be able to read the reason.
    expect(unknownFieldPayload.result.isError).toBe(true);
    expect(unknownFieldPayload.result.structuredContent.error.detail?.field).toBe("unexpected");

    const nullProject = await mcpRequest({
      jsonrpc: "2.0",
      id: 22,
      method: "tools/call",
      params: {
        name: "log_event",
        arguments: {
          content: "null project should fail",
          project: null,
          source: agent,
          type: "note",
        },
      },
    });
    expect(nullProject.status).toBe(200);
    const nullProjectPayload = (await nullProject.json()) as {
      result: { isError: boolean; structuredContent: { error: { detail?: { field?: string } } } };
    };
    expect(nullProjectPayload.result.isError).toBe(true);
    expect(nullProjectPayload.result.structuredContent.error.detail?.field).toBe("project");

    const whitespaceTaskId = await mcpRequest({
      jsonrpc: "2.0",
      id: 23,
      method: "tools/call",
      params: {
        name: "log_event",
        arguments: {
          content: "progress update",
          context: {
            status: " in_progress ",
            task_id: "   ",
          },
          project: defaultProject,
          source: agent,
          type: "task_update",
        },
      },
    });
    expect(whitespaceTaskId.status).toBe(200);
    const whitespaceTaskIdPayload = (await whitespaceTaskId.json()) as {
      result: {
        isError: boolean;
        structuredContent: {
          error: { detail?: { field?: string } };
        };
      };
    };
    expect(whitespaceTaskIdPayload.result.isError).toBe(true);
    expect(
      whitespaceTaskIdPayload.result.structuredContent.error.detail?.field,
    ).toBe("context.task_id");

    const whitespaceProject = await mcpRequest({
      jsonrpc: "2.0",
      id: 24,
      method: "tools/call",
      params: {
        name: "warm_start",
        arguments: {
          agent,
          project: "   ",
        },
      },
    });
    expect(whitespaceProject.status).toBe(200);
    const whitespaceProjectPayload = (await whitespaceProject.json()) as {
      result: { isError: boolean; structuredContent: { error: { detail?: { field?: string } } } };
    };
    expect(whitespaceProjectPayload.result.isError).toBe(true);
    expect(whitespaceProjectPayload.result.structuredContent.error.detail?.field).toBe("project");
  });
});
