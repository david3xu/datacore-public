import { join } from "node:path";
import { readShellEnvFileOrEmpty } from "@datacore/workspace-tooling/env-file";
import { defaultRunner, type CommandRunner } from "../local-process";
import type { CheckResult } from "./types";
import { isExecutableFile, safeEnvValue } from "./helpers";

// ───────────────────────────────────────────────────────────────────
// Executor binary resolution
// ───────────────────────────────────────────────────────────────────

export function checkExecutorBinaries(spec: {
  readonly coordinatorEnvFile: string;
  readonly coordinatorContainerName: string;
  readonly runner: CommandRunner;
}): readonly CheckResult[] {
  const results: CheckResult[] = [];

  const configPath = safeEnvValue(spec.coordinatorEnvFile, "DATACORE_EXECUTOR_CONFIG_PATH");
  if (!configPath) {
    results.push({
      name: "executor_config:path_set",
      status: "fail",
      detail: `DATACORE_EXECUTOR_CONFIG_PATH missing from ${spec.coordinatorEnvFile}`,
      remediation: "re-run install-datacore-local.sh",
    });
    return results;
  }
  results.push({
    name: "executor_config:path_set",
    status: "ok",
    detail: `DATACORE_EXECUTOR_CONFIG_PATH=${configPath}`,
  });

  const catResult = spec.runner(
    "docker",
    ["exec", spec.coordinatorContainerName, "sh", "-c", `cat "$DATACORE_EXECUTOR_CONFIG_PATH"`],
    { capture: true },
  );
  if (catResult.status !== 0) {
    results.push({
      name: "executor_config:file_present",
      status: "fail",
      detail: `cannot read ${configPath} inside ${spec.coordinatorContainerName}: ${(catResult.stderr ?? "").trim().slice(0, 200)}`,
      remediation: "verify the config file ships in the runtime image",
    });
    return results;
  }

  let entries: unknown;
  try {
    entries = JSON.parse(catResult.stdout ?? "");
  } catch (error) {
    results.push({
      name: "executor_config:file_parses",
      status: "fail",
      detail: `${configPath} is not valid JSON: ${(error as Error).message}`,
      remediation: "fix the executor config JSON syntax",
    });
    return results;
  }
  if (!Array.isArray(entries) || entries.length === 0) {
    results.push({
      name: "executor_config:has_entries",
      status: "fail",
      detail: `${configPath} has zero executor entries (loaded ${Array.isArray(entries) ? entries.length : "non-array"})`,
      remediation: "verify the config file is the one with real entries (e.g. executors.host-bridge.example.json), not an empty placeholder",
    });
    return results;
  }
  results.push({
    name: "executor_config:has_entries",
    status: "ok",
    detail: `${entries.length} executor entries declared`,
  });

  const uniqueCommands = new Set<string>();
  for (const entry of entries) {
    if (typeof entry !== "object" || entry === null) continue;
    const command = (entry as { command?: unknown }).command;
    if (!Array.isArray(command) || command.length === 0) continue;
    if (typeof command[0] !== "string") continue;
    uniqueCommands.add(command[0]);
  }

  for (const cmd of [...uniqueCommands].sort()) {
    if (!cmd.startsWith("/")) {
      results.push({
        name: `executor_command:${cmd}`,
        status: "skip",
        detail: `non-absolute command[0]=${cmd}; resolution depends on bridge PATH (roadmap Bug #9 work)`,
      });
      continue;
    }
    const testResult = spec.runner(
      "docker",
      [
        "exec",
        spec.coordinatorContainerName,
        "sh",
        "-c",
        `test -x "${cmd.replace(/"/g, '\\"')}" && echo OK || echo MISSING`,
      ],
      { capture: true },
    );
    const stdout = (testResult.stdout ?? "").trim();
    if (testResult.status !== 0 || stdout !== "OK") {
      results.push({
        name: `executor_command:${cmd}`,
        status: "fail",
        detail: `command[0]=${cmd} is not an executable file in ${spec.coordinatorContainerName}`,
        remediation: `verify ${cmd} ships in the bundle and is mounted into the coordinator container`,
      });
      continue;
    }
    results.push({
      name: `executor_command:${cmd}`,
      status: "ok",
      detail: `${cmd} is executable inside ${spec.coordinatorContainerName}`,
    });
  }
  return results;
}

/**
 * G4: Foundry model probe (docs/archive/operations/azure-workload-plan.md).
 *
 * litellm_health:reachability only confirms the proxy process answers
 * /health/liveliness -- it makes no Azure round trip at all, so it cannot
 * tell a broken deployment from an idle day. This check sends one minimal
 * real completion through the proxy for each configured alias and
 * classifies the result, matching the five failure modes the spec names:
 * auth rejected, alias unresolved, deployment absent, quota exhausted,
 * malformed response.
 *
 * Deliberately goes through the LiteLLM proxy (DATACORE_LITELLM_BASE_URL),
 * the same surface litellm_health checks and the same surface every real
 * worker call goes through -- not directly to Azure. A probe that bypassed
 * the proxy could pass while the proxy itself was misconfigured.
 *
 * One CheckResult per alias rather than one aggregate result, so a single
 * broken deployment is visible by name instead of collapsing the whole
 * probe to a single fail.
 */

/**
 * Can this install actually dispatch work?
 *
 * Every one of these failed silently on a fresh install: the poller off by
 * default while every executor profile ships as pull, the bridge identity and
 * bearer token blank, the Runtime URL blank, and the agent CLI paths unresolved.
 * The instance came up with containers healthy, thirteen workers registered and
 * doctor fully green -- and could not dispatch a single task. Intents were
 * recorded and never claimed; the coordinator escalated with
 * worker_launcher_not_live because the bridge could not resolve the agent binary
 * from its own PATH and so advertised no launcher for that family.
 *
 * Nothing reported any of it. This check exists so "green" means "can work".
 */
export function checkBridgeDispatchReadiness(spec: {
  readonly bundleDir: string;
  readonly runner?: CommandRunner;
}): readonly CheckResult[] {
  const env = readShellEnvFileOrEmpty(join(spec.bundleDir, ".env"));
  const results: CheckResult[] = [];

  const missing = ([
    ["DATACORE_WORKER_BRIDGE_AGENT_ID", "the identity the bridge authors outcome events as"],
    ["DATACORE_RUNTIME_URL", "the Runtime the bridge polls for dispatch intents"],
    ["DATACORE_RUNTIME_BEARER_TOKEN", "the credential that identity presents"],
  ] as const).filter(([key]) => !(env[key] ?? "").trim());

  const pollEnabled = (env.DATACORE_WORKER_BRIDGE_POLL_ENABLED ?? "").trim() === "true";
  if (!pollEnabled) {
    results.push({
      name: "bridge_dispatch:poller",
      status: "fail",
      detail: "DATACORE_WORKER_BRIDGE_POLL_ENABLED is not true, so dispatch intents are recorded and never claimed.",
      remediation: "Set DATACORE_WORKER_BRIDGE_POLL_ENABLED=true in the bundle .env and restart the bridge.",
    });
  } else if (missing.length > 0) {
    results.push({
      name: "bridge_dispatch:poller",
      status: "fail",
      detail: `The poller is enabled but ${missing.map(([key]) => key).join(", ")} is unset, so it cannot poll.`,
      remediation: "Re-run install, which mints the bridge token and pins the Runtime URL and identity together.",
    });
  } else {
    results.push({ name: "bridge_dispatch:poller", status: "ok", detail: "Poller enabled with identity, Runtime URL and token set." });
  }

  // A worker family whose CLI cannot be resolved is dropped from presence, and
  // the only symptom is worker_launcher_not_live at dispatch time.
  const runner = spec.runner ?? defaultRunner;
  for (const [variable, binary] of [
    ["DATACORE_CLAUDE_CODE_BIN", "claude"],
    ["DATACORE_CODEX_BIN", "codex"],
  ] as const) {
    const pinned = (env[variable] ?? "").trim();
    const resolved = pinned || ((runner("sh", ["-lc", `command -v ${binary} || true`], { capture: true }).stdout ?? "").trim().split("\n")[0] ?? "");
    if (!resolved) {
      results.push({
        name: `bridge_dispatch:launcher:${binary}`,
        status: "fail",
        detail: `${binary} is not resolvable, so every ${binary} worker will be absent from presence and dispatch will escalate with worker_launcher_not_live.`,
        remediation: `Install ${binary} and set ${variable} to its absolute path in the bundle .env.`,
      });
    } else if (!isExecutableFile(resolved)) {
      results.push({
        name: `bridge_dispatch:launcher:${binary}`,
        status: "fail",
        detail: `${variable} resolves to ${resolved}, which is missing or not executable.`,
        remediation: `Correct ${variable} in the bundle .env to the absolute path of ${binary}.`,
      });
    } else {
      results.push({ name: `bridge_dispatch:launcher:${binary}`, status: "ok", detail: resolved });
    }
  }

  return results;
}
