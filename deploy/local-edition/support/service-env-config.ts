// Renders Coordinator and Gateway env files while preserving operator values.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { readEnvFileWithOrderOrEmpty } from "@datacore/workspace-tooling/env-file";
import { buildLocalDockerProviderBaseUrl, buildLocalDockerRuntimeUrl, DEFAULT_COORDINATOR_HTTP_PORT, DEFAULT_GATEWAY_HTTP_PORT } from "./local-defaults";

export function renderCoordinatorEnv(
  templatePath: string,
  outputPath: string,
  runtimePort: string,
  coordinatorPort: string,
  coordinatorToken: string,
  workerToken: string,
  workerBridgePort: string,
  workerBridgeToken: string,
  coordinatorAgentId: string,
  projectWorkspaces: string,
): void {
  // projectWorkspaces is the canonical JSON object string from the bundle
  // .env DATACORE_WORKER_PROJECT_WORKSPACES. Mirror it into the
  // coordinator container's env so the coordinator's host-bridge
  // dispatch preflight (executor-registry.ts -> dispatch/service.ts)
  // resolves the same project map as the host-worker-bridge process.
  // Without this, every dispatch fails task_workspace_unconfigured
  // before the bridge ever gets the call.
  //
  // Empty string is accepted (matches the bundle pre-edit state) so
  // first-install before the operator has chosen workspaces still
  // produces a renderable file. The runtime-side guards in
  // services/coordinator and deploy/host-worker-bridge surface the
  // actionable error when an operator tries to dispatch into a project
  // with no mapping.
  const content = readFileSync(templatePath, "utf8")
    .replaceAll(buildLocalDockerRuntimeUrl(), buildLocalDockerRuntimeUrl(runtimePort))
    .replace("DATACORE_COORDINATOR_AGENT_ID=", `DATACORE_COORDINATOR_AGENT_ID=${coordinatorAgentId}`)
    .replace("DATACORE_RUNTIME_BEARER_TOKEN=", `DATACORE_RUNTIME_BEARER_TOKEN=${coordinatorToken}`)
    .replace(`DATACORE_HTTP_PORT=${DEFAULT_COORDINATOR_HTTP_PORT}`, `DATACORE_HTTP_PORT=${coordinatorPort}`)
    .replace(`WORKER_RUNTIME_URL=${buildLocalDockerRuntimeUrl()}`, `WORKER_RUNTIME_URL=${buildLocalDockerRuntimeUrl(runtimePort)}`)
    .replace("WORKER_RUNTIME_TOKEN=", `WORKER_RUNTIME_TOKEN=${workerToken}`)
    .replace("DATACORE_WORKER_BRIDGE_URL=", `DATACORE_WORKER_BRIDGE_URL=http://host.docker.internal:${workerBridgePort}`)
    .replace("DATACORE_WORKER_BRIDGE_TOKEN=", `DATACORE_WORKER_BRIDGE_TOKEN=${workerBridgeToken}`)
    .replace(
      // Anchor on a line-start match so we replace ONLY the slot we own,
      // not any accidental substring (the JSON value itself may contain
      // arbitrary characters from operator-supplied paths).
      /^DATACORE_WORKER_PROJECT_WORKSPACES=.*$/m,
      `DATACORE_WORKER_PROJECT_WORKSPACES=${projectWorkspaces}`,
    );
  writeFileSync(outputPath, preserveOperatorEnvValues(content, outputPath, COORDINATOR_RENDERER_OWNED_KEYS), "utf8");
}

export function renderGatewayEnv(templatePath: string, outputPath: string, runtimePort: string, gatewayPort: string, providerPort: string, gatewayToken: string, providerKey: string, gatewayAgentId: string, gatewayCallerAgentId: string): void {
  const content = readFileSync(templatePath, "utf8")
    .replaceAll(buildLocalDockerRuntimeUrl(), buildLocalDockerRuntimeUrl(runtimePort))
    .replace("DATACORE_GATEWAY_AGENT_ID=", `DATACORE_GATEWAY_AGENT_ID=${gatewayAgentId}`)
    .replace("DATACORE_GATEWAY_POLICY_JSON=", `DATACORE_GATEWAY_POLICY_JSON=${JSON.stringify({
      default_action: "deny",
      rules: [
        {
          agents: [gatewayCallerAgentId],
          models: ["*"],
          providers: ["openai-compatible"],
          rule_id: "operator-supplied-caller-openai-compatible",
        },
      ],
    })}`)
    .replace("DATACORE_RUNTIME_BEARER_TOKEN=", `DATACORE_RUNTIME_BEARER_TOKEN=${gatewayToken}`)
    .replace("DATACORE_GATEWAY_PROVIDER_API_KEY=", `DATACORE_GATEWAY_PROVIDER_API_KEY=${providerKey}`)
    .replace(buildLocalDockerProviderBaseUrl(), buildLocalDockerProviderBaseUrl(providerPort))
    .replace(`DATACORE_HTTP_PORT=${DEFAULT_GATEWAY_HTTP_PORT}`, `DATACORE_HTTP_PORT=${gatewayPort}`);
  writeFileSync(outputPath, preserveOperatorEnvValues(content, outputPath, GATEWAY_RENDERER_OWNED_KEYS), "utf8");
}

/**
 * Keys each renderer computes for itself and must therefore always win over
 * whatever a prior install left behind: ports, tokens, agent ids, the runtime
 * and provider URLs, and the project-workspace map. Preserving a stale token or
 * port across an upgrade would be worse than resetting an operator toggle.
 *
 * These are not configuration values, they are the names of the output slots the
 * function above writes, one per parameter it takes. Anything NOT listed here is
 * operator-tunable and survives an upgrade.
 *
 * DATACORE_RUNTIME_URL and WORKER_RUNTIME_URL are owned via the replaceAll of
 * buildLocalDockerRuntimeUrl(), not a named .replace(), so they are easy to miss
 * when reading the renderer. Same for DATACORE_GATEWAY_PROVIDER_BASE_URL.
 */
const COORDINATOR_RENDERER_OWNED_KEYS = [
  "DATACORE_COORDINATOR_AGENT_ID",
  "DATACORE_HTTP_PORT",
  "DATACORE_RUNTIME_BEARER_TOKEN",
  "DATACORE_RUNTIME_URL",
  "DATACORE_WORKER_BRIDGE_TOKEN",
  "DATACORE_WORKER_BRIDGE_URL",
  "DATACORE_WORKER_PROJECT_WORKSPACES",
  "WORKER_RUNTIME_TOKEN",
  "WORKER_RUNTIME_URL",
] as const;

const GATEWAY_RENDERER_OWNED_KEYS = [
  "DATACORE_GATEWAY_AGENT_ID",
  "DATACORE_GATEWAY_POLICY_JSON",
  "DATACORE_GATEWAY_PROVIDER_API_KEY",
  "DATACORE_GATEWAY_PROVIDER_BASE_URL",
  "DATACORE_HTTP_PORT",
  "DATACORE_RUNTIME_BEARER_TOKEN",
  "DATACORE_RUNTIME_URL",
] as const;

function escapeEnvKeyForRegExp(key: string): string {
  return key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Overlays operator-set values from an existing generated env file onto freshly
 * rendered template output.
 *
 * Why this exists: generated/* is rebuilt from templates on every install, and
 * update-datacore-local.ts copies the prior coordinator.env and gateway.env
 * forward via PRESERVED_GENERATED_FILES BEFORE calling install. The renderers
 * then overwrote that preserved copy with pure template content, so the
 * preservation was real but immediately undone. That is why
 * DATACORE_REVIEW_AUTO_DISPATCHER_ENABLED reverted to the template's `false` on
 * two consecutive upgrades even though the file was on the preserved list.
 *
 * The merge is field-level rather than a whole-file copy on purpose, mirroring
 * fillMissingFromTemplate/inheritOperatorState for the top-level .env: a
 * whole-file copy would freeze the operator's old file and stop new template
 * keys from ever arriving, which is the problem the B7 upgrade-merge test
 * guards against.
 */
function preserveOperatorEnvValues(
  renderedContent: string,
  outputPath: string,
  rendererOwnedKeys: readonly string[],
): string {
  // First install: there is no prior operator state, so the output must be pure
  // template content. Returning early rather than merging an empty map keeps
  // that path byte-identical to the pre-change behaviour.
  if (!existsSync(outputPath)) return renderedContent;

  const owned = new Set(rendererOwnedKeys);
  const prior = readEnvFileWithOrderOrEmpty(outputPath).values;
  let merged = renderedContent;

  for (const [key, value] of Object.entries(prior)) {
    if (owned.has(key)) continue;
    if (value === undefined || value === "") continue;
    if (value.startsWith("change-me-")) continue;

    const slot = new RegExp(`^${escapeEnvKeyForRegExp(key)}=.*$`, "m");
    // A key the new template no longer ships stays dropped. Re-adding it would
    // resurrect configuration the release deliberately removed.
    if (!slot.test(merged)) continue;

    merged = merged.replace(slot, `${key}=${value}`);
  }

  return merged;
}

export function upsertEnvValue(path: string, key: string, value: string): void {
  const lines = existsSync(path) ? readFileSync(path, "utf8").split(/\r?\n/) : [];
  let replaced = false;
  const updated = lines.filter((line, index) => line.length > 0 || index < lines.length - 1).map((line) => {
    if (line.startsWith(`${key}=`)) {
      replaced = true;
      return `${key}=${value}`;
    }
    return line;
  });
  if (!replaced) updated.push(`${key}=${value}`);
  writeFileSync(path, `${updated.join("\n")}\n`, "utf8");
}
