import { ConfigurationError } from "../../platform/errors/index.js";
import { isPlainJsonObject as isPlainObject } from "@datacore/runtime-contracts/json";
import { readOptionalString as normalizeOptionalString } from "@datacore/lifecycle-vocabulary";
import {
  LEGACY_BRIDGE_SUPPORTED_TOOLS,
  LEGACY_BRIDGE_UNSUPPORTED_REASONS,
} from "./legacy-bridge-tools.js";
import type { ContextService } from "../../features/context/service.js";
import type { FactsService } from "../../features/facts/service.js";
import type { MemoryService } from "../../features/memory/service.js";
import type { QuestionsService } from "../../features/questions/service.js";
import type { TasksService } from "../../features/tasks/service.js";

export {
  LEGACY_BRIDGE_SUPPORTED_TOOLS,
  LEGACY_BRIDGE_UNSUPPORTED_TOOLS,
} from "./legacy-bridge-tools.js";

type BridgeTranslation = "mapped" | "passthrough" | "unsupported";

interface LegacyBridgeCallArguments {
  readonly [key: string]: unknown;
}

export interface LegacyBridgeToolCall {
  readonly arguments?: LegacyBridgeCallArguments;
  readonly tool: string;
}

interface LegacyBridgeDependencies {
  readonly contextService: Pick<ContextService, "assembleWarmStart">;
  readonly factsService: Pick<FactsService, "listFacts">;
  readonly memoryService: Pick<MemoryService, "appendEvent" | "searchEvents">;
  readonly questionsService: Pick<QuestionsService, "listQuestions">;
  readonly tasksService: Pick<TasksService, "listTasks" | "startTask" | "updateTask">;
}

interface LegacyBridgeSuccess {
  readonly legacy_tool: string;
  readonly result: unknown;
  readonly runtime_tool: string;
  readonly status: "ok";
  readonly translation: Exclude<BridgeTranslation, "unsupported">;
}

interface LegacyBridgeUnsupported {
  readonly legacy_tool: string;
  readonly reason: string;
  readonly status: "unsupported";
  readonly supported_tools: readonly string[];
  readonly translation: "unsupported";
}

export type LegacyBridgeResult = LegacyBridgeSuccess | LegacyBridgeUnsupported;

function readArguments(call: LegacyBridgeToolCall): LegacyBridgeCallArguments {
  if (call.arguments === undefined) {
    return {};
  }

  if (!isPlainObject(call.arguments)) {
    throw new ConfigurationError('"arguments" must be an object.', 422, {
      field: "arguments",
      tool: call.tool,
    });
  }

  return call.arguments;
}

function readOptionalString(
  args: LegacyBridgeCallArguments,
  ...keys: readonly string[]
): string | undefined {
  for (const key of keys) {
    const normalized = normalizeOptionalString(args[key]);
    if (normalized) {
      return normalized;
    }
  }
  return undefined;
}

function readRequiredString(
  args: LegacyBridgeCallArguments,
  keys: readonly string[],
  field: string,
  tool: string,
): string {
  const value = readOptionalString(args, ...keys);
  if (value) {
    return value;
  }

  throw new ConfigurationError(`"${field}" is required.`, 422, {
    field,
    tool,
  });
}

function readOptionalInteger(
  args: LegacyBridgeCallArguments,
  keys: readonly string[],
  field: string,
  tool: string,
): number | undefined {
  for (const key of keys) {
    const value = args[key];
    if (value === undefined) {
      continue;
    }
    if (typeof value !== "number" || !Number.isInteger(value)) {
      throw new ConfigurationError(`"${field}" must be an integer.`, 422, {
        field,
        tool,
        value,
      });
    }
    return value;
  }
  return undefined;
}

function readOptionalContext(
  args: LegacyBridgeCallArguments,
  tool: string,
): Record<string, unknown> | undefined {
  const value = args.context;
  if (value === undefined) {
    return undefined;
  }
  if (!isPlainObject(value)) {
    throw new ConfigurationError('"context" must be an object.', 422, {
      field: "context",
      tool,
    });
  }
  return value;
}

function readProject(
  args: LegacyBridgeCallArguments,
  context: Record<string, unknown> | undefined,
): string | undefined {
  const topLevel = readOptionalString(args, "project");
  if (topLevel) {
    return topLevel;
  }
  if (!context) {
    return undefined;
  }
  return normalizeOptionalString(context.project);
}

function mergeContext(
  base: Record<string, unknown> | undefined,
  additions: Record<string, unknown>,
): Record<string, unknown> | undefined {
  const merged: Record<string, unknown> = {
    ...(base ?? {}),
  };

  for (const [key, value] of Object.entries(additions)) {
    if (value !== undefined) {
      merged[key] = value;
    }
  }

  return Object.keys(merged).length > 0 ? merged : undefined;
}

const MEMORY_PROFILE_EVENT_TYPES = new Set([
  "conversation",
  "decision",
  "lesson",
  "note",
  "session_briefing",
]);

function sanitizeMemoryContext(
  base: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!base) {
    return undefined;
  }

  const next: Record<string, unknown> = {};
  const allowedKeys = [
    "artifact_paths",
    "authenticated_agent_id",
    "auth_mode",
    "compression_source",
    "content_hash",
    "directed_to",
    "forwarded_agent_id",
    "legacy_tool",
    "memory_kind",
    "origin_client",
    "origin_session_id",
    "phase",
    "rationale",
    "redaction_state",
    "summary_of_event_ids",
    "tag",
    "tags",
    "task_id",
    "thread_id",
    "worker_session_event_id",
  ] as const;

  for (const key of allowedKeys) {
    const value = base[key];
    if (value !== undefined) {
      next[key] = value;
    }
  }

  return Object.keys(next).length > 0 ? next : undefined;
}

function sanitizeTaskContext(
  base: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!base) {
    return undefined;
  }

  const next: Record<string, unknown> = {};
  const allowedKeys = [
    "assigned_to",
    "auth_mode",
    "authenticated_agent_id",
    "decision_ref",
    "depends_on",
    "evidence",
    "forwarded_agent_id",
    "parent_task_id",
    "phase",
    "required_evidence",
    "review_for",
    "review_verdict",
    "rework_of",
    "status",
    "summary",
    "task_id",
    "task_type",
  ] as const;

  for (const key of allowedKeys) {
    const value = base[key];
    if (value !== undefined) {
      next[key] = value;
    }
  }

  return Object.keys(next).length > 0 ? next : undefined;
}

function ok(
  legacyTool: string,
  runtimeTool: string,
  translation: Exclude<BridgeTranslation, "unsupported">,
  result: unknown,
): LegacyBridgeSuccess {
  return {
    legacy_tool: legacyTool,
    result,
    runtime_tool: runtimeTool,
    status: "ok",
    translation,
  };
}

function unsupported(legacyTool: string): LegacyBridgeUnsupported {
  const reason = LEGACY_BRIDGE_UNSUPPORTED_REASONS.get(legacyTool);
  if (!reason) {
    return {
      legacy_tool: legacyTool,
      reason: "The bridge does not know this legacy tool name.",
      status: "unsupported",
      supported_tools: [...LEGACY_BRIDGE_SUPPORTED_TOOLS],
      translation: "unsupported",
    };
  }

  return {
    legacy_tool: legacyTool,
    reason,
    status: "unsupported",
    supported_tools: [...LEGACY_BRIDGE_SUPPORTED_TOOLS],
    translation: "unsupported",
  };
}

function normalizedToolName(tool: string): string {
  const normalized = tool.trim();
  if (!normalized) {
    throw new ConfigurationError('"tool" is required.', 422, {
      field: "tool",
    });
  }
  return normalized;
}

export async function bridgeLegacyToolCall(
  dependencies: LegacyBridgeDependencies,
  call: LegacyBridgeToolCall,
): Promise<LegacyBridgeResult> {
  const tool = normalizedToolName(call.tool);
  const args = readArguments(call);
  const context = readOptionalContext(args, tool);
  const project = readProject(args, context);

  switch (tool) {
    case "log_event": {
      const type = readRequiredString(args, ["type"], "type", tool);
      const result = await dependencies.memoryService.appendEvent({
        content: readRequiredString(args, ["content"], "content", tool),
        context: MEMORY_PROFILE_EVENT_TYPES.has(type)
          ? sanitizeMemoryContext(context)
          : context,
        project,
        source: readRequiredString(args, ["source", "agent_id"], "source", tool),
        type,
      });
      return ok(tool, "log_event", "passthrough", result);
    }
    case "search": {
      const result = await dependencies.memoryService.searchEvents({
        limit: readOptionalInteger(args, ["limit", "max_results"], "limit", tool),
        project,
        query: readRequiredString(args, ["query", "q"], "query", tool),
        source: readOptionalString(args, "source"),
        type: readOptionalString(args, "type"),
      });
      return ok(tool, "search", "passthrough", result);
    }
    case "warm_start": {
      if (readOptionalString(args, "task_id")) {
        throw new ConfigurationError(
          'Legacy bridge warm_start does not support "task_id"; keep that lookup on legacy primary until DF6 cutover.',
          422,
          {
            field: "task_id",
            tool,
          },
        );
      }
      const result = await dependencies.contextService.assembleWarmStart({
        agent: readRequiredString(args, ["agent"], "agent", tool),
        budgetTokens: readOptionalInteger(args, ["budget_tokens", "budget"], "budget_tokens", tool),
        limit: readOptionalInteger(args, ["limit"], "limit", tool),
        project,
      });
      return ok(tool, "warm_start", "passthrough", result);
    }
    case "get_facts": {
      const result = await dependencies.factsService.listFacts({
        limit: readOptionalInteger(args, ["limit", "max_results"], "limit", tool),
        project,
        query: readOptionalString(args, "query"),
        tag: readOptionalString(args, "tag"),
        type: readOptionalString(args, "type", "entity_type"),
      });
      return ok(tool, "get_facts", "passthrough", result);
    }
    case "get_questions": {
      const result = await dependencies.questionsService.listQuestions({
        directedTo: readOptionalString(args, "directed_to"),
        limit: readOptionalInteger(args, ["limit"], "limit", tool),
        project,
        status: readOptionalString(args, "status"),
        taskId: readOptionalString(args, "task_id"),
      });
      return ok(tool, "get_questions", "passthrough", result);
    }
    case "get_tasks": {
      const result = await dependencies.tasksService.listTasks({
        assignedTo: readOptionalString(args, "assigned_to"),
        limit: readOptionalInteger(args, ["limit"], "limit", tool),
        project,
        status: readOptionalString(args, "status"),
        taskId: readOptionalString(args, "task_id"),
        taskType: readOptionalString(args, "task_type"),
      });
      return ok(tool, "get_tasks", "passthrough", result);
    }
    case "start_task": {
      const agentId = readRequiredString(args, ["agent_id", "source"], "agent_id", tool);
      const result = await dependencies.tasksService.startTask({
        assignedTo: readOptionalString(args, "assigned_to") ?? agentId,
        context: sanitizeTaskContext(context),
        project,
        source: agentId,
        status: readOptionalString(args, "status") ?? "in_progress",
        summary: readRequiredString(args, ["summary"], "summary", tool),
        taskId: readRequiredString(args, ["task_id"], "task_id", tool),
        taskType: readOptionalString(args, "task_type"),
      });
      return ok(tool, "start_task", "mapped", result);
    }
    case "update_task": {
      const agentId = readRequiredString(args, ["agent_id", "source"], "agent_id", tool);
      const result = await dependencies.tasksService.updateTask({
        assignedTo: readOptionalString(args, "assigned_to") ?? agentId,
        content: readRequiredString(args, ["content", "progress"], "content", tool),
        context: sanitizeTaskContext(context),
        project,
        source: agentId,
        status: readOptionalString(args, "status") ?? "in_progress",
        taskId: readRequiredString(args, ["task_id"], "task_id", tool),
        taskType: readOptionalString(args, "task_type"),
      });
      return ok(tool, "update_task", "mapped", result);
    }
    case "complete_task":
    case "block_task":
    case "fail_task": {
      const agentId = readRequiredString(args, ["agent_id", "source"], "agent_id", tool);
      const contentField =
        tool === "complete_task"
          ? "proof"
          : "reason";
      const result = await dependencies.tasksService.updateTask({
        assignedTo: readOptionalString(args, "assigned_to") ?? agentId,
        content: readRequiredString(args, [contentField], contentField, tool),
        context: sanitizeTaskContext(context),
        project,
        source: agentId,
        status:
          tool === "complete_task"
            ? "completed"
            : tool === "block_task"
              ? "blocked"
              : "failed",
        taskId: readRequiredString(args, ["task_id"], "task_id", tool),
        taskType: readOptionalString(args, "task_type"),
      });
      return ok(tool, "update_task", "mapped", result);
    }
    case "save_decision": {
      const result = await dependencies.memoryService.appendEvent({
        content: readRequiredString(args, ["summary"], "summary", tool),
        context: sanitizeMemoryContext(
          mergeContext(context, {
            legacy_tool: tool,
            rationale: readRequiredString(args, ["rationale"], "rationale", tool),
            task_id: readOptionalString(args, "task_id"),
          }),
        ),
        project,
        source: readRequiredString(args, ["agent_id", "source"], "agent_id", tool),
        type: "decision",
      });
      return ok(tool, "log_event", "mapped", result);
    }
    case "save_lesson": {
      const result = await dependencies.memoryService.appendEvent({
        content: readRequiredString(args, ["lesson"], "lesson", tool),
        context: sanitizeMemoryContext(
          mergeContext(context, {
            legacy_tool: tool,
            task_id: readOptionalString(args, "task_id"),
          }),
        ),
        project,
        source: readRequiredString(args, ["agent_id", "source"], "agent_id", tool),
        type: "lesson",
      });
      return ok(tool, "log_event", "mapped", result);
    }
    case "ask_team": {
      const result = await dependencies.memoryService.appendEvent({
        content: readRequiredString(args, ["question"], "question", tool),
        context: mergeContext(context, {
          directed_to: readRequiredString(args, ["directed_to"], "directed_to", tool),
          legacy_tool: tool,
          task_id: readOptionalString(args, "task_id"),
          thread_id: readOptionalString(args, "thread_id"),
        }),
        project,
        source: readRequiredString(args, ["agent_id", "source"], "agent_id", tool),
        type: "question",
      });
      return ok(tool, "log_event", "mapped", result);
    }
    default:
      return unsupported(tool);
  }
}
