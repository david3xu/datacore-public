// Advertises configured worker CLIs through the local presence file.
import { clearWorker, heartbeatWorker, upsertWorker } from "../../../local-edition/support/update-worker-presence";
import { createComponentLogger } from "@datacore/workspace-tooling/structured-log";
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { defaultConfig, type BridgeConfig } from "../config/bridge";
import { resolveCommand, resolveWorkerBinary, resolveWorkerIdentity } from "./cli-resolver";
import { publishFleetStateSnapshot, readWorkerRegistry } from "./fleet-state";

const presenceLog = createComponentLogger("host-worker-bridge");

export function launcherPresenceIdentity(agentId: string): readonly [launcher: string, cli: string, modelAlias: string] | undefined {
  if (agentId.includes("lifecycle-operator") || agentId.includes("recovery-operator")) {
    if (!resolveCommand(process.env.DATACORE_CLAUDE_CODE_BIN || "", "claude")) {
      return undefined;
    }
    return ["claude-code", "claude-code", "lifecycle_operator"] as const;
  }
  try {
    const { family, modelAlias, tool } = resolveWorkerIdentity(agentId);
    if (!resolveWorkerBinary(family, tool)) {
      return undefined;
    }
    return [tool, tool, modelAlias] as const;
  } catch {
    return undefined;
  }
}

export function advertiseLauncherPresence(config = defaultConfig): readonly string[] {
  const advertised: string[] = [];
  const staleAfter = Number.isInteger(config.presenceStaleAfterSeconds) && config.presenceStaleAfterSeconds > 0
    ? config.presenceStaleAfterSeconds
    : 120;

  for (const worker of readWorkerRegistry(config.workerRegistryPath)) {
    const identity = launcherPresenceIdentity(worker.agent_id);
    if (!identity) {
      continue;
    }
    const [launcher, cli, modelAlias] = identity;
    upsertWorker(
      config.presencePath,
      worker.agent_id,
      launcher,
      cli,
      modelAlias,
      String(process.pid),
      undefined,
      staleAfter,
    );
    advertised.push(worker.agent_id);
  }
  return advertised;
}

export function startLauncherPresenceHeartbeat(config = defaultConfig): () => void {
  const advertised = new Set<string>();
  const heartbeat = () => {
    try {
      for (const agentId of advertiseLauncherPresence(config)) {
        advertised.add(agentId);
        heartbeatWorker(config.presencePath, agentId, String(process.pid), undefined, config.presenceStaleAfterSeconds);
      }
      // File first, then Runtime: the file is what keeps a local install working
      // if the publish fails, and the publish is what a hosted Runtime has
      // instead of a filesystem. Deliberately not awaited -- the heartbeat runs
      // on a ten second timer and must not be held open by a slow network.
      void publishFleetStateSnapshot(config);
    } catch (error) {
      presenceLog.warn("launcher_presence_heartbeat_failed", {
        detail: errorMessage(error),
      });
    }
  };

  heartbeat();
  const intervalSeconds = Number.isInteger(config.presenceHeartbeatIntervalSeconds) && config.presenceHeartbeatIntervalSeconds > 0
    ? config.presenceHeartbeatIntervalSeconds
    : 10;
  const timer = setInterval(heartbeat, intervalSeconds * 1000);
  timer.unref();
  return () => {
    clearInterval(timer);
    for (const agentId of advertised) {
      try {
        clearWorker(config.presencePath, agentId, String(process.pid));
      } catch {
        // Best-effort cleanup only; stale heartbeat expiry is the authoritative fallback.
      }
    }
  };
}
