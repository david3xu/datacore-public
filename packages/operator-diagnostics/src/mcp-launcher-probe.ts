#!/usr/bin/env bun
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { parsePositiveIntegerValue } from "./cli-args.ts";
import { requireValue } from "@datacore/workspace-tooling/cli-args";
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { isJsonObject } from "@datacore/runtime-contracts/json";
import { parseToolsListShape } from "./mcp/tools-list.ts";
import { buildInitializeRequest, buildToolsListRequest } from "./mcp/requests.ts";

import {
  MCP_TOOL_CLOSE_PLANNING_LEDGER,
  MCP_TOOL_CREATE_PLANNING_LEDGER,
  MCP_TOOL_CREATE_TASK_FROM_PLANNING_LEDGER,
  MCP_TOOL_FRONT_DOOR_BRIEFING,
  MCP_TOOL_FRONT_DOOR_HEALTH_OF,
  MCP_TOOL_GET_PLANNING_LEDGERS,
  MCP_TOOL_GET_TASK_TEAM_STATE,
  MCP_TOOL_LINK_PLANNING_LEDGER,
  MCP_TOOL_REQUEST_TASK_ACTION,
  MCP_TOOL_REVISE_PLANNING_LEDGER,
  MCP_TOOL_WAKE_WORKER,
  RUNTIME_MCP_JSON_RPC_VERSION,
  RUNTIME_MCP_NOTIFICATION_INITIALIZED,
  isRuntimeMcpJsonRpcMessage,
} from "@datacore/runtime-contracts/runtime-mcp";

const TOOLS_LIST_REQUEST_ID = 2;

export const AUTO_WORKFLOW_REQUIRED_TOOLS = [
  MCP_TOOL_FRONT_DOOR_BRIEFING,
  MCP_TOOL_FRONT_DOOR_HEALTH_OF,
  MCP_TOOL_GET_TASK_TEAM_STATE,
  MCP_TOOL_REQUEST_TASK_ACTION,
  MCP_TOOL_WAKE_WORKER,
  MCP_TOOL_CREATE_PLANNING_LEDGER,
  MCP_TOOL_REVISE_PLANNING_LEDGER,
  MCP_TOOL_LINK_PLANNING_LEDGER,
  MCP_TOOL_CLOSE_PLANNING_LEDGER,
  MCP_TOOL_GET_PLANNING_LEDGERS,
  MCP_TOOL_CREATE_TASK_FROM_PLANNING_LEDGER,
] as const;

interface ProbeOptions {
  readonly launcherPath: string;
  readonly requiredTools: readonly string[];
  readonly timeoutMs: number;
}

interface ProbeResult {
  readonly missingTools: readonly string[];
  readonly stderr: string;
  readonly toolNames: readonly string[];
}

function parseRequiredTools(value: string | undefined): readonly string[] {
  if (!value || value === "auto-workflow") return AUTO_WORKFLOW_REQUIRED_TOOLS;
  return value
    .split(",")
    .map((toolName) => toolName.trim())
    .filter((toolName) => toolName.length > 0);
}

export function parseOptions(argv: readonly string[]): ProbeOptions {
  let launcherPath = "";
  let requiredTools: readonly string[] = AUTO_WORKFLOW_REQUIRED_TOOLS;
  let timeoutMs = 15000;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--launcher") {
      launcherPath = requireValue(argv, index);
      index += 1;
    } else if (arg === "--required") {
      requiredTools = parseRequiredTools(requireValue(argv, index));
      index += 1;
    } else if (arg === "--timeout-ms") {
      timeoutMs = parsePositiveIntegerValue(requireValue(argv, index), "--timeout-ms");
      index += 1;
    } else {
      throw new Error(`Unexpected argument: ${arg}`);
    }
  }

  if (!launcherPath) throw new Error("--launcher is required.");
  return { launcherPath, requiredTools, timeoutMs };
}

function jsonRpcMessages(): string {
  return [
    buildInitializeRequest({ name: "datacore-local-mcp-launcher-probe", version: "1.0.0" }),
    {
      jsonrpc: RUNTIME_MCP_JSON_RPC_VERSION,
      method: RUNTIME_MCP_NOTIFICATION_INITIALIZED,
      params: {},
    },
    {
      ...buildToolsListRequest(TOOLS_LIST_REQUEST_ID),
      params: {},
    },
  ]
    .map((message) => JSON.stringify(message))
    .join("\n") + "\n";
}

function extractToolNames(line: string): readonly string[] | undefined {
  let payload: unknown;
  try {
    payload = JSON.parse(line);
  } catch {
    return undefined;
  }

  if (!isJsonObject(payload)) return undefined;
  if (payload.id !== TOOLS_LIST_REQUEST_ID) return undefined;
  if (!isRuntimeMcpJsonRpcMessage(payload)) {
    throw new Error("tools/list response had an invalid JSON-RPC version.");
  }
  if (payload.error !== undefined) throw new Error(`tools/list returned JSON-RPC error: ${JSON.stringify(payload.error)}`);

  const shape = parseToolsListShape(payload);
  if (shape.status === "missing-result") throw new Error("tools/list response missing result object.");
  if (shape.status === "missing-tools") throw new Error("tools/list response missing tools array.");

  return shape.entries
    .map((tool) => {
      if (!isJsonObject(tool)) return undefined;
      const name = tool.name;
      return typeof name === "string" && name.trim().length > 0 ? name : undefined;
    })
    .filter((toolName): toolName is string => toolName !== undefined);
}

function stopLauncher(child: ChildProcessWithoutNullStreams): void {
  if (child.exitCode !== null || child.killed) return;
  child.kill("SIGTERM");
  setTimeout(() => {
    if (child.exitCode === null && !child.killed) child.kill("SIGKILL");
  }, 1000).unref();
}

export async function probeLauncher(options: ProbeOptions): Promise<ProbeResult> {
  const child = spawn(options.launcherPath, [], {
    stdio: ["pipe", "pipe", "pipe"],
  });

  let stderr = "";
  let stdoutBuffer = "";

  return await new Promise<ProbeResult>((resolve, reject) => {
    const timeout = setTimeout(() => {
      stopLauncher(child);
      reject(new Error(`Timed out after ${options.timeoutMs}ms waiting for launcher tools/list response.${stderr.trim() ? ` stderr=${stderr.trim()}` : ""}`));
    }, options.timeoutMs);

    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });

    child.stdout.on("data", (chunk: Buffer) => {
      stdoutBuffer += chunk.toString("utf8");
      const lines = stdoutBuffer.split(/\r?\n/);
      stdoutBuffer = lines.pop() ?? "";
      for (const line of lines) {
        const toolNames = extractToolNames(line);
        if (!toolNames) continue;
        clearTimeout(timeout);
        const knownTools = new Set(toolNames);
        const missingTools = options.requiredTools.filter((toolName) => !knownTools.has(toolName));
        stopLauncher(child);
        resolve({ missingTools, stderr, toolNames });
        return;
      }
    });

    child.on("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });

    child.on("exit", (code, signal) => {
      if (code === 0 || signal === "SIGTERM") return;
      clearTimeout(timeout);
      reject(new Error(`Launcher exited before tools/list response: code=${code ?? "null"} signal=${signal ?? "null"}${stderr ? ` stderr=${stderr.trim()}` : ""}`));
    });

    child.stdin.write(jsonRpcMessages());
  });
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  try {
    const options = parseOptions(argv);
    const result = await probeLauncher(options);
    if (result.missingTools.length > 0) {
      console.error(`Datacore MCP launcher probe: missing required tools: ${result.missingTools.join(", ")}`);
      console.error(`Launcher exposed ${result.toolNames.length} tools: ${result.toolNames.join(", ")}`);
      return 1;
    }
    console.log(`Datacore MCP launcher probe: ok (${result.toolNames.length} tools; required AUTO workflow tools present).`);
    return 0;
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}

if (import.meta.main) process.exit(await main());
