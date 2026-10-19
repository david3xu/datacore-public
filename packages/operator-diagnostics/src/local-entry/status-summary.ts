import { existsSync } from "node:fs";
import { writeJsonAndLog } from "../json.ts";
import type { JsonObject } from "../json.ts";
import type { StatusSummaryOptions } from "./status-types";

export function createStatusSummary(options: StatusSummaryOptions): JsonObject {
  const verifyLiveConfig = options.checkLiveConfig && options.liveConfigExists;
  const payload = {
    runtime: {
      mcp_url: options.runtimeMcpUrl,
      ready_url: options.runtimeReadyUrl,
      ready: options.runtimeReady,
    },
    coordinator: {
      ready_url: options.coordinatorReadyUrl,
      ready: options.coordinatorReady,
    },
    gateway: {
      ready_url: options.gatewayReadyUrl,
      ready: options.gatewayReady,
    },
    tokens: {
      path: options.tokenEnv,
      exists: existsSync(options.tokenEnv),
    },
    generated_claude_desktop_config: {
      path: options.generatedConfig,
      exists: existsSync(options.generatedConfig),
      verify_exit_code: options.generatedVerifyExit,
      verify_log: options.generatedVerifyLog,
    },
    live_claude_desktop_config: {
      path: options.liveConfig,
      exists: options.liveConfigExists,
      checked: options.checkLiveConfig,
      verify_exit_code: verifyLiveConfig ? options.liveVerifyExit : null,
      verify_log: verifyLiveConfig ? options.liveVerifyLog : null,
    },
    active_workspaces: options.activeWorkspaces ?? null,
  };

  const activeWorkspaces = payload.active_workspaces;
  const blocked =
    !payload.runtime.ready
    || !payload.coordinator.ready
    || !payload.gateway.ready
    || payload.generated_claude_desktop_config.verify_exit_code !== 0
    || !payload.tokens.exists
    || (verifyLiveConfig && payload.live_claude_desktop_config.verify_exit_code !== 0)
    || (
      activeWorkspaces !== null
      && (
        activeWorkspaces.status !== "ok"
        || activeWorkspaces.candidates.some(
          (candidate) => candidate.current_source_status !== "current-source",
        )
      )
    );

  return { status: blocked ? "blocked" : "ok", ...payload };
}

export function writeStatusSummary(options: StatusSummaryOptions): number {
  const payload = createStatusSummary(options);
  writeJsonAndLog(options.outputPath, payload);
  return payload.status === "ok" ? 0 : 2;
}
