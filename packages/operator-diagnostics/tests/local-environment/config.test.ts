import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { extractStringField } from "../../src/json.ts";
import {
  COORDINATOR_ENV_TEMPLATE_DEFAULT_EXECUTOR_CONFIG_PATH,
  COORDINATOR_ENV_TEMPLATE_DEFAULT_PROJECT_SCOPE,
} from "../../src/local-environment/constants.ts";
import { setEnvValueContent } from "../../src/local-environment/env-setter.ts";
import { prepareRootEnvContent } from "../../src/local-environment/root-env.ts";
import {
  renderCoordinatorEnv,
  renderGatewayEnv,
} from "../../src/local-environment/service-env.ts";
import {
  workerRegistryPayload,
  writeWorkerFiles,
} from "../../src/local-environment/workers.ts";

function tempDir(): string {
  const dir = join(tmpdir(), `datacore-local-environment-${crypto.randomUUID()}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

describe("local environment config helpers", () => {
  test("extracts a string field from JSON", () => {
    expect(extractStringField({ token: "abc" }, "token")).toBe("abc");
    expect(() => extractStringField({ token: 123 }, "token")).toThrow("Missing string field");
  });

  test("prepares root env with secrets, canonical defaults, and derived values", () => {
    const envPath = "/tmp/datacore-platform/.env";
    let counter = 0;
    const content = [
      "# comment",
      "DATACORE_HTTP_API_KEY=change-me-api",
      "POSTGRES_PASSWORD=change-me-postgres",
      "DATACORE_ENCRYPTION_KEY=existing-secret",
      "DATACORE_RUNTIME_SOURCE_DIR=../datacore-runtime",
      "",
    ].join("\n");

    const prepared = prepareRootEnvContent(content, envPath, () => `secret-${counter++}`);

    expect(prepared).toContain("DATACORE_HTTP_API_KEY=secret-0");
    expect(prepared).toContain("POSTGRES_PASSWORD=secret-1");
    expect(prepared).toContain("PROVIDER_STUB_API_KEY=secret-2");
    expect(prepared).toContain("DATACORE_WORKER_BRIDGE_TOKEN=secret-3");
    expect(prepared).toContain("DATACORE_ENCRYPTION_KEY=existing-secret");
    expect(prepared).not.toContain("DATACORE_DEFAULT_PROJECT=");
    expect(prepared).toContain("DATACORE_RUNTIME_SOURCE_DIR=services/runtime");
    expect(prepared).toContain("DATACORE_DATABASE_URL=postgres://datacore:secret-1@postgres:5432/datacore");
    expect(prepared).toContain(`DATACORE_RUNTIME_DATA_DIR=${resolve("/tmp/datacore-platform/deploy/compose/runtime-data")}`);
  });

  test("writes worker registry and presence files", () => {
    const root = tempDir();
    try {
      const registryPath = join(root, "worker-registry.json");
      const presencePath = join(root, "worker-presence.json");
      writeWorkerFiles(registryPath, presencePath);
      expect(JSON.parse(readFileSync(registryPath, "utf8"))).toEqual(workerRegistryPayload());
      expect(JSON.parse(readFileSync(presencePath, "utf8"))).toEqual({
        contract: "launcher_session_best_effort_v1",
        workers: [],
      });
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("sets env values while preserving other lines", () => {
    expect(setEnvValueContent("A=1\nB=2\n", "B", "3")).toBe("A=1\nB=3\n");
    expect(setEnvValueContent("A=1\n", "B", "2")).toBe("A=1\nB=2\n");
  });

  test("renders coordinator env for host bridge executor", () => {
    const template = [
      "DATACORE_RUNTIME_URL=http://runtime:43123",
      "DATACORE_COORDINATOR_AGENT_ID=",
      "DATACORE_RUNTIME_BEARER_TOKEN=",
      "DATACORE_HTTP_PORT=44110",
      "WORKER_RUNTIME_URL=http://runtime:43123",
      "WORKER_RUNTIME_TOKEN=",
      `DATACORE_EXECUTOR_CONFIG_PATH=${COORDINATOR_ENV_TEMPLATE_DEFAULT_EXECUTOR_CONFIG_PATH}`,
      `DATACORE_COORDINATOR_PROJECT_SCOPE=${COORDINATOR_ENV_TEMPLATE_DEFAULT_PROJECT_SCOPE}`,
      "DATACORE_WORKER_BRIDGE_URL=",
      "DATACORE_WORKER_BRIDGE_TOKEN=",
    ].join("\n");

    const rendered = renderCoordinatorEnv(template, {
      runtimePort: "53123",
      coordinatorPort: "54110",
      coordinatorAgentId: "coordinator@test",
      coordinatorToken: "coord-token",
      workerToken: "worker-token",
      workerBridgePort: "60198",
      workerBridgeToken: "bridge-token",
      projectScope: "operator-selected-project",
      executorConfigPath: "deploy/operator/executors.json",
    });

    expect(rendered).toContain("DATACORE_RUNTIME_URL=http://runtime:53123");
    expect(rendered).toContain("DATACORE_COORDINATOR_AGENT_ID=coordinator@test");
    expect(rendered).toContain("DATACORE_RUNTIME_BEARER_TOKEN=coord-token");
    expect(rendered).toContain("DATACORE_HTTP_PORT=54110");
    expect(rendered).toContain("WORKER_RUNTIME_TOKEN=worker-token");
    expect(rendered).toContain("DATACORE_EXECUTOR_CONFIG_PATH=deploy/operator/executors.json");
    expect(rendered).toContain("DATACORE_COORDINATOR_PROJECT_SCOPE=operator-selected-project");
    expect(rendered).toContain("DATACORE_WORKER_BRIDGE_URL=http://host.docker.internal:60198");
  });

  test("renders coordinator env for explicit operator project", () => {
    const template = [
      "DATACORE_RUNTIME_URL=http://runtime:43123",
      "DATACORE_COORDINATOR_AGENT_ID=",
      "DATACORE_RUNTIME_BEARER_TOKEN=",
      "DATACORE_HTTP_PORT=44110",
      "WORKER_RUNTIME_URL=http://runtime:43123",
      "WORKER_RUNTIME_TOKEN=",
      `DATACORE_EXECUTOR_CONFIG_PATH=${COORDINATOR_ENV_TEMPLATE_DEFAULT_EXECUTOR_CONFIG_PATH}`,
      `DATACORE_COORDINATOR_PROJECT_SCOPE=${COORDINATOR_ENV_TEMPLATE_DEFAULT_PROJECT_SCOPE}`,
      "DATACORE_WORKER_BRIDGE_URL=",
      "DATACORE_WORKER_BRIDGE_TOKEN=",
    ].join("\n");

    const rendered = renderCoordinatorEnv(template, {
      runtimePort: "53123",
      coordinatorPort: "54110",
      coordinatorAgentId: "coordinator@test",
      coordinatorToken: "coord-token",
      workerToken: "worker-token",
      workerBridgePort: "60198",
      workerBridgeToken: "bridge-token",
      projectScope: "operator-project",
      executorConfigPath: "deploy/operator/second-executors.json",
    });

    expect(rendered).toContain("DATACORE_EXECUTOR_CONFIG_PATH=deploy/operator/second-executors.json");
    expect(rendered).toContain("DATACORE_COORDINATOR_PROJECT_SCOPE=operator-project");
  });

  test("review auto-dispatch stays off unless the bootstrap opts in (real template)", () => {
    // Reads the shipped template, not an inline copy, so losing the
    // placeholder there fails here instead of silently leaving it off.
    const template = readFileSync(
      join(import.meta.dir, "../../../../deploy/compose/coordinator.env.example"),
      "utf8",
    );
    const base = {
      coordinatorAgentId: "coordinator@test",
      coordinatorPort: "54110",
      coordinatorToken: "coord-token",
      executorConfigPath: "deploy/operator/executors.json",
      projectScope: "operator-project",
      runtimePort: "53123",
      workerBridgePort: "60198",
      workerBridgeToken: "bridge-token",
      workerToken: "worker-token",
    };

    const defaultRender = renderCoordinatorEnv(template, base);
    expect(defaultRender).toContain("DATACORE_REVIEW_AUTO_DISPATCHER_ENABLED=false");
    expect(defaultRender).not.toContain("DATACORE_REVIEW_AUTO_DISPATCHER_ENABLED=true");

    const optedIn = renderCoordinatorEnv(template, { ...base, reviewAutoDispatcherEnabled: true });
    expect(optedIn).toContain("DATACORE_REVIEW_AUTO_DISPATCHER_ENABLED=true");
    expect(optedIn).not.toContain("DATACORE_REVIEW_AUTO_DISPATCHER_ENABLED=false");
    expect(defaultRender).toContain("DATACORE_COORDINATION_ESCALATION_WATCHDOG_ENABLED=false");
    const watchdogOn = renderCoordinatorEnv(template, { ...base, escalationWatchdogEnabled: true });
    expect(watchdogOn).toContain("DATACORE_COORDINATION_ESCALATION_WATCHDOG_ENABLED=true");
    expect(watchdogOn).toContain("DATACORE_REVIEW_AUTO_DISPATCHER_ENABLED=false");
    expect(defaultRender).toContain("DATACORE_COORDINATION_RECOVERY_WATCHDOG_ENABLED=false");
    const recoveryOn = renderCoordinatorEnv(template, { ...base, recoveryWatchdogEnabled: true });
    expect(recoveryOn).toContain("DATACORE_COORDINATION_RECOVERY_WATCHDOG_ENABLED=true");
    expect(recoveryOn).toContain("DATACORE_COORDINATION_ESCALATION_WATCHDOG_ENABLED=false");
    expect(defaultRender).toContain("DATACORE_WORKER_SESSION_WATCHDOG_ENABLED=false");
    const workerSessionWatchdogOn = renderCoordinatorEnv(template, { ...base, workerSessionWatchdogEnabled: true });
    expect(workerSessionWatchdogOn).toContain("DATACORE_WORKER_SESSION_WATCHDOG_ENABLED=true");
    expect(workerSessionWatchdogOn).toContain("DATACORE_COORDINATION_RECOVERY_WATCHDOG_ENABLED=false");
  });

  test("writes the stand-in reviewer's own token (real template)", () => {
    const template = readFileSync(
      join(import.meta.dir, "../../../../deploy/compose/coordinator.env.example"),
      "utf8",
    );
    const rendered = renderCoordinatorEnv(template, {
      coordinatorAgentId: "coordinator@test",
      coordinatorPort: "54110",
      coordinatorToken: "coord-token",
      executorConfigPath: "deploy/operator/executors.json",
      projectScope: "operator-project",
      reviewerToken: "reviewer-token",
      runtimePort: "53123",
      workerBridgePort: "60198",
      workerBridgeToken: "bridge-token",
      workerToken: "worker-token",
    });
    expect(rendered).toContain("WORKER_RUNTIME_TOKEN=worker-token");
    expect(rendered).toContain("REVIEWER_RUNTIME_TOKEN=reviewer-token");
  });

  test("renders gateway env", () => {
    const rendered = renderGatewayEnv("DATACORE_RUNTIME_URL=http://runtime:43123\nDATACORE_RUNTIME_BEARER_TOKEN=\nDATACORE_GATEWAY_AGENT_ID=\nDATACORE_GATEWAY_POLICY_JSON=\nDATACORE_GATEWAY_PROVIDER_API_KEY=\nPROVIDER_URL=http://provider:43111\nDATACORE_HTTP_PORT=4210\n", {
      runtimePort: "53123",
      gatewayPort: "5210",
      providerPort: "53111",
      gatewayAgentId: "gateway@test",
      gatewayCallerAgentId: "caller@test",
      gatewayToken: "gateway-token",
      providerKey: "provider-key",
    });
    expect(rendered).toContain("DATACORE_RUNTIME_URL=http://runtime:53123");
    expect(rendered).toContain("DATACORE_RUNTIME_BEARER_TOKEN=gateway-token");
    expect(rendered).toContain("DATACORE_GATEWAY_AGENT_ID=gateway@test");
    expect(rendered).toContain('"agents":["caller@test"]');
    expect(rendered).toContain("DATACORE_GATEWAY_PROVIDER_API_KEY=provider-key");
    expect(rendered).toContain("PROVIDER_URL=http://provider:53111");
    expect(rendered).toContain("DATACORE_HTTP_PORT=5210");
  });
});
