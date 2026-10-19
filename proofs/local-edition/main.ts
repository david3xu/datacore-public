import { resolve } from "node:path";
import { allocatePorts as allocateReservedPorts } from "../full-platform/helpers";
import { assertClaudeCodeConfig, assertClaudeDesktopConfig } from "./client-config-assertions";
import { parseArgs, parseJsonObject, readStdin } from "./common";
import { updateEnvFile } from "./env";
import { assertMemoryBriefing, assertMemorySearch, assertWarmStart } from "./memory-assertions";
import { callMcpTool, waitForLiveWorker } from "./mcp-client";
import { assertGeneratedWorkerRegistry, assertLiveWorker, assertRegisteredWorkers, assertRuntimeWorkerRegistry, liveWorkerCount } from "./worker-assertions";

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  const [command, ...rest] = argv;
  try {
    const values = parseArgs(rest);
    if (command === "allocate-ports") {
      console.log((await allocateReservedPorts(Number.parseInt(values["--count"] ?? "4", 10))).join(" "));
      return 0;
    }
    if (command === "update-env") {
      const replacements: Record<string, string> = {
        DATACORE_HOME: values["--home"],
        DATACORE_HTTP_PORT: values["--runtime-port"],
        COORDINATOR_HTTP_PORT: values["--coordinator-port"],
        DATACORE_COORDINATOR_AGENT_ID: `${values["--project"]}-coordinator`,
        DATACORE_LOCAL_WORKER_AGENT_ID: `${values["--project"]}-worker`,
        DATACORE_GATEWAY_AGENT_ID: `${values["--project"]}-gateway`,
        DATACORE_GATEWAY_CALLER_AGENT_ID: `${values["--project"]}-gateway-caller`,
        DATACORE_CLAUDE_DESKTOP_AGENT_ID: `${values["--project"]}-claude-desktop`,
        DATACORE_CLAUDE_CODE_AGENT_ID: `${values["--project"]}-claude-code-lifecycle-operator`,
        DATACORE_MEMORY_CAPTURE_PROJECT: values["--project"],
        GATEWAY_HTTP_PORT: values["--gateway-port"],
        PROVIDER_STUB_PORT: values["--provider-port"],
      };
      if (values["--project"]) {
        replacements.DATACORE_STATUS_PROJECT = values["--project"];
      }
      if (values["--project"] && values["--workspace-root"]) {
        replacements.DATACORE_WORKER_PROJECT_WORKSPACES = JSON.stringify({
          [values["--project"]]: resolve(values["--workspace-root"]),
        });
      }
      updateEnvFile(values["--env"], {
        ...replacements,
      });
      return 0;
    }
    if (command === "mcp-tool-call") {
      console.log(JSON.stringify(await callMcpTool({
        arguments: parseJsonObject(values["--arguments-json"]),
        id: values["--id"],
        runtimeUrl: values["--runtime-url"],
        token: values["--token"],
        toolName: values["--tool-name"],
      })));
      return 0;
    }
    if (command === "wait-live-worker") {
      console.log(JSON.stringify(await waitForLiveWorker({
        agentId: values["--agent-id"],
        attempts: Number.parseInt(values["--attempts"] ?? "10", 10),
        intervalMs: Number.parseInt(values["--interval-ms"] ?? "1000", 10),
        runtimeUrl: values["--runtime-url"],
        token: values["--token"],
      })));
      return 0;
    }
    if (command === "assert-claude-desktop-config") assertClaudeDesktopConfig(values["--path"]);
    else if (command === "assert-generated-worker-registry") assertGeneratedWorkerRegistry(values["--path"]);
    else if (command === "assert-runtime-worker-registry") assertRuntimeWorkerRegistry(values["--generated"], values["--runtime"]);
    else if (command === "assert-registered-workers") assertRegisteredWorkers(parseJsonObject(await readStdin()));
    else if (command === "has-live-worker") return liveWorkerCount(parseJsonObject(await readStdin())) >= 1 ? 0 : 1;
    else if (command === "assert-live-worker") assertLiveWorker(parseJsonObject(await readStdin()));
    else if (command === "assert-memory-search") assertMemorySearch(parseJsonObject(await readStdin()));
    else if (command === "assert-memory-briefing") assertMemoryBriefing(parseJsonObject(await readStdin()));
    else if (command === "assert-warm-start") assertWarmStart(parseJsonObject(await readStdin()));
    else if (command === "assert-claude-code-config") assertClaudeCodeConfig(values["--path"], values["--runtime-port"], resolve(values["--cwd"]));
    else {
      console.error("Usage: proof.ts <command> [options]");
      return 2;
    }
    return 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}
