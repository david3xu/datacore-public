import * as runtimeMcp from "@datacore/runtime-contracts/runtime-mcp";
import {
  executeCompression,
  type CompressionExecutorInput,
  type CompressionResult,
} from "../../features/memory/compression-executor.js";
import {
  evictStaleSessions,
  readRetentionDays,
  type EvictionResult,
  type SessionEvictionOptions,
} from "../../features/workers/session-eviction.js";
import type { McpHandlerDependencies, ToolCallParams } from "./tool-types.js";

interface OperatorToolHelpers {
  readonly createToolResult: (payload: unknown) => Record<string, unknown>;
  readonly readOptionalInteger: (
    payload: Record<string, unknown>,
    key: string,
  ) => number | undefined;
  readonly readOptionalString: (
    payload: Record<string, unknown>,
    key: string,
  ) => string | undefined;
}

export async function dispatchOperatorToolCall(
  params: ToolCallParams,
  dependencies: McpHandlerDependencies,
  helpers: OperatorToolHelpers,
): Promise<Record<string, unknown> | null> {
  switch (params.name) {
    case runtimeMcp.MCP_TOOL_WORKER_SESSION_EVICT_STALE: {
      const scanLimit = helpers.readOptionalInteger(params.arguments, "scan_limit");
      const retentionDays = readRetentionDays();
      const result = await evictStaleSessions(dependencies.eventStore, {
        retentionDays,
        scanLimit,
      });
      return helpers.createToolResult(result);
    }

    case runtimeMcp.MCP_TOOL_MEMORY_COMPRESS: {
      const project = helpers.readOptionalString(params.arguments, "project");
      const source = helpers.readOptionalString(params.arguments, "source");
      const type = helpers.readOptionalString(params.arguments, "type");
      const memoryKind = helpers.readOptionalString(params.arguments, "memory_kind");
      const originSessionId = helpers.readOptionalString(
        params.arguments,
        "origin_session_id",
      );
      const taskId = helpers.readOptionalString(params.arguments, "task_id");
      const phase = helpers.readOptionalString(params.arguments, "phase");
      const limit = helpers.readOptionalInteger(params.arguments, "limit");
      const redactionState = helpers.readOptionalString(
        params.arguments,
        "redaction_state",
      );

      const projects = project ? [project] : null;
      const result = await executeCompression({
        storage: dependencies.eventStore,
        limit: limit ?? 50,
        projectLabel: project ?? "all",
        projects,
        filters: {
          memory_kind: memoryKind,
          origin_session_id: originSessionId,
          phase,
          project,
          redaction_state: redactionState,
          source,
          task_id: taskId,
          type,
        },
      });

      return helpers.createToolResult({
        briefing_event_ids: result.briefingEventIds,
        emitted: result.emitted,
        empty: result.empty,
        skipped: result.skipped,
      });
    }

    default:
      return null;
  }
}
