import { readFileSync, writeFileSync } from "node:fs";

import {
  COORDINATOR_ENV_TEMPLATE_DEFAULT_EXECUTOR_CONFIG_PATH,
  COORDINATOR_ENV_TEMPLATE_DEFAULT_PROJECT_SCOPE,
} from "./constants";

export interface CoordinatorEnvOptions {
  readonly templatePath: string;
  readonly outputPath: string;
  readonly runtimePort: string;
  readonly coordinatorPort: string;
  readonly coordinatorAgentId: string;
  readonly coordinatorToken: string;
  readonly workerToken: string;
  /** Token for the compose stand-in reviewer; written as REVIEWER_RUNTIME_TOKEN. */
  readonly reviewerToken?: string;
  readonly workerBridgePort: string;
  readonly workerBridgeToken: string;
  readonly projectScope: string;
  readonly executorConfigPath: string;
  /** Turns the Coordinator's review auto-dispatcher on; the template default is off. */
  readonly reviewAutoDispatcherEnabled?: boolean;
  /** Turns the Coordinator's escalation watchdog on; the template default is off. */
  readonly escalationWatchdogEnabled?: boolean;
  /** Turns the Coordinator's recovery watchdog on; the template default is off. */
  readonly recoveryWatchdogEnabled?: boolean;
  /** Turns the Coordinator's stale worker-session watchdog on; the template default is off. */
  readonly workerSessionWatchdogEnabled?: boolean;
}

export interface GatewayEnvOptions {
  readonly templatePath: string;
  readonly outputPath: string;
  readonly runtimePort: string;
  readonly gatewayPort: string;
  readonly providerPort: string;
  readonly gatewayAgentId: string;
  readonly gatewayCallerAgentId: string;
  readonly gatewayToken: string;
  readonly providerKey: string;
}

function replaceRuntimeUrl(template: string, runtimePort: string): string {
  return template.replaceAll("http://runtime:43123", `http://runtime:${runtimePort}`);
}

function writeRenderedServiceEnv(
  templatePath: string,
  outputPath: string,
  render: (template: string) => string,
): void {
  writeFileSync(outputPath, render(readFileSync(templatePath, "utf8")), "utf8");
}

export function renderCoordinatorEnv(template: string, options: Omit<CoordinatorEnvOptions, "templatePath" | "outputPath">): string {
  const rendered = replaceRuntimeUrl(template, options.runtimePort)
    .replace("DATACORE_COORDINATOR_AGENT_ID=", `DATACORE_COORDINATOR_AGENT_ID=${options.coordinatorAgentId}`)
    .replace("DATACORE_RUNTIME_BEARER_TOKEN=", `DATACORE_RUNTIME_BEARER_TOKEN=${options.coordinatorToken}`)
    .replace("DATACORE_HTTP_PORT=44110", `DATACORE_HTTP_PORT=${options.coordinatorPort}`)
    .replace("WORKER_RUNTIME_URL=http://runtime:43123", `WORKER_RUNTIME_URL=http://runtime:${options.runtimePort}`)
    .replace("WORKER_RUNTIME_TOKEN=", `WORKER_RUNTIME_TOKEN=${options.workerToken}`)
    .replace("REVIEWER_RUNTIME_TOKEN=", `REVIEWER_RUNTIME_TOKEN=${options.reviewerToken ?? ""}`)
    .replace(
      `DATACORE_EXECUTOR_CONFIG_PATH=${COORDINATOR_ENV_TEMPLATE_DEFAULT_EXECUTOR_CONFIG_PATH}`,
      `DATACORE_EXECUTOR_CONFIG_PATH=${options.executorConfigPath}`,
    )
    .replace(
      `DATACORE_COORDINATOR_PROJECT_SCOPE=${COORDINATOR_ENV_TEMPLATE_DEFAULT_PROJECT_SCOPE}`,
      `DATACORE_COORDINATOR_PROJECT_SCOPE=${options.projectScope}`,
    )
    .replace("DATACORE_WORKER_BRIDGE_URL=", `DATACORE_WORKER_BRIDGE_URL=http://host.docker.internal:${options.workerBridgePort}`)
    .replace("DATACORE_WORKER_BRIDGE_TOKEN=", `DATACORE_WORKER_BRIDGE_TOKEN=${options.workerBridgeToken}`);
  const withReviewDispatch = options.reviewAutoDispatcherEnabled
    ? rendered.replace("DATACORE_REVIEW_AUTO_DISPATCHER_ENABLED=false", "DATACORE_REVIEW_AUTO_DISPATCHER_ENABLED=true")
    : rendered;
  const withEscalationWatchdog = options.escalationWatchdogEnabled
    ? withReviewDispatch.replace(
      "DATACORE_COORDINATION_ESCALATION_WATCHDOG_ENABLED=false",
      "DATACORE_COORDINATION_ESCALATION_WATCHDOG_ENABLED=true",
    )
    : withReviewDispatch;
  const withRecoveryWatchdog = options.recoveryWatchdogEnabled
    ? withEscalationWatchdog.replace(
      "DATACORE_COORDINATION_RECOVERY_WATCHDOG_ENABLED=false",
      "DATACORE_COORDINATION_RECOVERY_WATCHDOG_ENABLED=true",
    )
    : withEscalationWatchdog;
  return options.workerSessionWatchdogEnabled
    ? withRecoveryWatchdog.replace(
      "DATACORE_WORKER_SESSION_WATCHDOG_ENABLED=false",
      "DATACORE_WORKER_SESSION_WATCHDOG_ENABLED=true",
    )
    : withRecoveryWatchdog;
}

export function writeCoordinatorEnv(options: CoordinatorEnvOptions): void {
  const { templatePath, outputPath, ...renderOptions } = options;
  writeRenderedServiceEnv(templatePath, outputPath, (template) => renderCoordinatorEnv(template, renderOptions));
}

export function renderGatewayEnv(template: string, options: Omit<GatewayEnvOptions, "templatePath" | "outputPath">): string {
  return replaceRuntimeUrl(template, options.runtimePort)
    .replace("DATACORE_GATEWAY_AGENT_ID=", `DATACORE_GATEWAY_AGENT_ID=${options.gatewayAgentId}`)
    .replace("DATACORE_GATEWAY_POLICY_JSON=", `DATACORE_GATEWAY_POLICY_JSON=${JSON.stringify({
      default_action: "deny",
      rules: [
        {
          agents: [options.gatewayCallerAgentId],
          models: ["*"],
          providers: ["openai-compatible"],
          rule_id: "operator-supplied-caller-openai-compatible",
        },
      ],
    })}`)
    .replace("DATACORE_RUNTIME_BEARER_TOKEN=", `DATACORE_RUNTIME_BEARER_TOKEN=${options.gatewayToken}`)
    .replace("DATACORE_GATEWAY_PROVIDER_API_KEY=", `DATACORE_GATEWAY_PROVIDER_API_KEY=${options.providerKey}`)
    .replaceAll("http://provider:43111", `http://provider:${options.providerPort}`)
    .replace("DATACORE_HTTP_PORT=4210", `DATACORE_HTTP_PORT=${options.gatewayPort}`);
}

export function writeGatewayEnv(options: GatewayEnvOptions): void {
  const { templatePath, outputPath, ...renderOptions } = options;
  writeRenderedServiceEnv(templatePath, outputPath, (template) => renderGatewayEnv(template, renderOptions));
}
