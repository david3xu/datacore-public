import { afterEach, beforeEach, describe, expect, test, afterAll} from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  checkAgentTokenConsistency,
  checkBridgeHealth,
  checkBridgeRunningIdentity,
  checkBundleWorkspaceFileConsistency,
  checkContainerEnvToken,
  checkExecutorBinaries,
  checkFoundryModelProbe,
  checkImageConsistency,
  checkLitellmHealth,
  checkRuntimeImageConsistency,
  formatDoctorReport,
  type DoctorReport,
  type HttpFetch,
  checkBridgeDispatchReadiness,
} from "./doctor";
import { COORDINATOR_TOKEN_SCOPES } from "./install-token-scopes";
import type { CommandRunner } from "./local-process";

// Mock CommandRunner factory. Records every invocation, returns
// scripted results based on the command args.
function mockRunner(scripts: ReadonlyMap<string, { status: number; stdout?: string; stderr?: string }>) {
  const calls: Array<{ command: string; args: readonly string[] }> = [];
  const runner = (command: string, args: readonly string[]) => {
    calls.push({ command, args });
    // Match by joined args — tests script the args they expect.
    const key = `${command} ${args.join(" ")}`;
    for (const [pattern, result] of scripts) {
      if (key.includes(pattern)) {
        return { status: result.status, stdout: result.stdout, stderr: result.stderr };
      }
    }
    return { status: 127, stdout: "", stderr: `no mock for: ${key}` };
  };
  return { runner, calls };
}

function sha256Hex(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

describe("doctor checks", () => {

  /**
     * LiteLLM sits behind an opt-in compose profile that is OFF by default, so
     * both LiteLLM-facing checks skip unless a bundle opts in. A test exercising
     * those checks has to enable it, exactly as an operator would.
     */
    function enableLitellmProfile(bundle: string): void {
      writeFileSync(join(bundle, ".env"), "DATACORE_LOCAL_ENABLE_LITELLM=1\n", "utf8");
    }
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "doctor-test-"));
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  describe("checkAgentTokenConsistency", () => {
    function makeHttpFetch(handlers: Map<string, (token: string) => { status: number; body: string }>): HttpFetch {
      return async (url, init) => {
        const handler = handlers.get(url);
        if (!handler) return { status: 404, body: "no mock for url" };
        const auth = init?.headers?.Authorization ?? "";
        const token = auth.replace(/^Bearer /, "");
        return handler(token);
      };
    }

    test("ok when token file has token AND runtime accepts it with matching scopes", async () => {
      const tokenFile = join(root, "coordinator.env");
      const token = "dc_coordinator-main_abcdef0123";
      writeFileSync(tokenFile, `DATACORE_RUNTIME_BEARER_TOKEN=${token}\n`, "utf8");
      const url = "http://127.0.0.1:53123/api/v1/auth/resolve";
      const httpFetch = makeHttpFetch(new Map([
        [url, (t) => t === token
          ? { status: 200, body: JSON.stringify({ authenticated_agent_id: "coordinator-main", scopes: ["events:read", "events:write", "tasks:read", "tasks:write", "forward_identity"] }) }
          : { status: 401, body: "wrong token" },
        ],
      ]));
      const results = await checkAgentTokenConsistency({
        agentId: "coordinator-main",
        expectedScopes: COORDINATOR_TOKEN_SCOPES,
        tokenFile,
        tokenKey: "DATACORE_RUNTIME_BEARER_TOKEN",
        runtimeAuthResolveUrl: url,
        httpFetch,
      });
      expect(results.map((r) => r.status)).toEqual(["ok", "ok"]);
    });

    test("fails on token_file when env file does not exist", async () => {
      const httpFetch: HttpFetch = async () => ({ status: 200, body: "" });
      const results = await checkAgentTokenConsistency({
        agentId: "coordinator-main",
        expectedScopes: COORDINATOR_TOKEN_SCOPES,
        tokenFile: join(root, "nonexistent.env"),
        tokenKey: "DATACORE_RUNTIME_BEARER_TOKEN",
        runtimeAuthResolveUrl: "http://127.0.0.1:53123/api/v1/auth/resolve",
        httpFetch,
      });
      expect(results).toHaveLength(1);
      expect(results[0]?.status).toBe("fail");
      expect(results[0]?.name).toBe("coordinator-main:token_file");
    });

    test("fails on token_runtime when runtime returns 401 (token rotated out of postgres)", async () => {
      const tokenFile = join(root, "coordinator.env");
      writeFileSync(tokenFile, "DATACORE_RUNTIME_BEARER_TOKEN=dc_stale_token\n", "utf8");
      const url = "http://127.0.0.1:53123/api/v1/auth/resolve";
      const httpFetch: HttpFetch = async () => ({ status: 401, body: "unauthorized" });
      const results = await checkAgentTokenConsistency({
        agentId: "coordinator-main",
        expectedScopes: COORDINATOR_TOKEN_SCOPES,
        tokenFile,
        tokenKey: "DATACORE_RUNTIME_BEARER_TOKEN",
        runtimeAuthResolveUrl: url,
        httpFetch,
      });
      expect(results.map((r) => r.status)).toEqual(["ok", "fail"]);
      expect(results[1]?.name).toBe("coordinator-main:token_runtime");
      expect(results[1]?.detail).toContain("401");
      expect(results[1]?.remediation).toContain("install-datacore-local.sh");
    });

    test("fails on token_agent_id when runtime resolves to a different agent", async () => {
      const tokenFile = join(root, "coordinator.env");
      writeFileSync(tokenFile, "DATACORE_RUNTIME_BEARER_TOKEN=dc_wrong_agents_token\n", "utf8");
      const url = "http://127.0.0.1:53123/api/v1/auth/resolve";
      const httpFetch: HttpFetch = async () => ({
        status: 200,
        body: JSON.stringify({ authenticated_agent_id: "local-worker", scopes: ["events:read", "events:write", "facts:read", "tasks:read", "tasks:write"] }),
      });
      const results = await checkAgentTokenConsistency({
        agentId: "coordinator-main",
        expectedScopes: COORDINATOR_TOKEN_SCOPES,
        tokenFile,
        tokenKey: "DATACORE_RUNTIME_BEARER_TOKEN",
        runtimeAuthResolveUrl: url,
        httpFetch,
      });
      expect(results.map((r) => r.status)).toEqual(["ok", "fail"]);
      expect(results[1]?.name).toBe("coordinator-main:token_agent_id");
      expect(results[1]?.detail).toContain("local-worker");
    });

    test("fails on token_scopes when runtime returns wrong scopes (the Bug #2-redo shape)", async () => {
      const tokenFile = join(root, "coordinator.env");
      writeFileSync(tokenFile, "DATACORE_RUNTIME_BEARER_TOKEN=dc_active_but_underscoped\n", "utf8");
      const url = "http://127.0.0.1:53123/api/v1/auth/resolve";
      const httpFetch: HttpFetch = async () => ({
        status: 200,
        body: JSON.stringify({
          authenticated_agent_id: "coordinator-main",
          // OLD under-scoped set (no events:write).
          scopes: ["events:read", "tasks:read", "tasks:write", "forward_identity"],
        }),
      });
      const results = await checkAgentTokenConsistency({
        agentId: "coordinator-main",
        expectedScopes: COORDINATOR_TOKEN_SCOPES,
        tokenFile,
        tokenKey: "DATACORE_RUNTIME_BEARER_TOKEN",
        runtimeAuthResolveUrl: url,
        httpFetch,
      });
      expect(results.map((r) => r.status)).toEqual(["ok", "fail"]);
      expect(results[1]?.name).toBe("coordinator-main:token_scopes");
      expect(results[1]?.detail).toContain("events:write");
    });
  });

  describe("checkContainerEnvToken", () => {
    test("ok when container env matches file", () => {
      const tokenFile = join(root, "coordinator.env");
      const token = "dc_coord_xyz";
      writeFileSync(tokenFile, `DATACORE_RUNTIME_BEARER_TOKEN=${token}\n`, "utf8");
      const { runner } = mockRunner(new Map([
        [`exec datacore-local-coordinator-1`, { status: 0, stdout: `${token}\n` }],
      ]));
      const result = checkContainerEnvToken({
        containerName: "datacore-local-coordinator-1",
        envVarName: "DATACORE_RUNTIME_BEARER_TOKEN",
        expectedTokenFile: tokenFile,
        tokenKey: "DATACORE_RUNTIME_BEARER_TOKEN",
        runner,
      });
      expect(result.status).toBe("ok");
    });

    test("fails with the Bug #8 desync message when container has stale token", () => {
      const tokenFile = join(root, "coordinator.env");
      writeFileSync(tokenFile, `DATACORE_RUNTIME_BEARER_TOKEN=dc_fresh_token_value\n`, "utf8");
      const { runner } = mockRunner(new Map([
        [`exec datacore-local-coordinator-1`, { status: 0, stdout: `dc_stale_token_value_from_yesterday\n` }],
      ]));
      const result = checkContainerEnvToken({
        containerName: "datacore-local-coordinator-1",
        envVarName: "DATACORE_RUNTIME_BEARER_TOKEN",
        expectedTokenFile: tokenFile,
        tokenKey: "DATACORE_RUNTIME_BEARER_TOKEN",
        runner,
      });
      expect(result.status).toBe("fail");
      expect(result.detail).toContain("container has");
      expect(result.detail).toContain("but env file has");
      expect(result.remediation).toContain("docker compose stop coordinator");
    });
  });

  describe("checkExecutorBinaries", () => {
    test("ok when config path is set, file parses, all command[0] entries are executable", () => {
      const coordEnv = join(root, "coordinator.env");
      writeFileSync(coordEnv, "DATACORE_EXECUTOR_CONFIG_PATH=deploy/ai-team/executors.host-bridge.example.json\n", "utf8");
      const configJson = JSON.stringify([
        { executor_id: "codex-azure-gpt-5.4", command: ["/opt/datacore-platform/deploy/workers/compose/dispatch-via-host-bridge.sh", "--worker", "codex"] },
        { executor_id: "copilot-azure-gpt-5.4", command: ["/opt/datacore-platform/deploy/workers/compose/dispatch-via-host-bridge.sh", "--worker", "copilot"] },
      ]);
      const { runner } = mockRunner(new Map([
        [`cat "$DATACORE_EXECUTOR_CONFIG_PATH"`, { status: 0, stdout: configJson }],
        [`test -x "/opt/datacore-platform/deploy/workers/compose/dispatch-via-host-bridge.sh"`, { status: 0, stdout: "OK\n" }],
      ]));
      const results = checkExecutorBinaries({
        coordinatorEnvFile: coordEnv,
        coordinatorContainerName: "datacore-local-coordinator-1",
        runner,
      });
      const statuses = results.map((r) => r.status);
      expect(statuses).not.toContain("fail");
      const okResults = results.filter((r) => r.status === "ok");
      expect(okResults.length).toBeGreaterThanOrEqual(3); // path_set + has_entries + 1 command
    });

    test("fails when config has zero entries (the Bug #10 stub config shape)", () => {
      const coordEnv = join(root, "coordinator.env");
      writeFileSync(coordEnv, "DATACORE_EXECUTOR_CONFIG_PATH=deploy/ai-team/executors.empty.example.json\n", "utf8");
      const { runner } = mockRunner(new Map([
        [`cat "$DATACORE_EXECUTOR_CONFIG_PATH"`, { status: 0, stdout: "[]" }],
      ]));
      const results = checkExecutorBinaries({
        coordinatorEnvFile: coordEnv,
        coordinatorContainerName: "datacore-local-coordinator-1",
        runner,
      });
      const failed = results.filter((r) => r.status === "fail");
      expect(failed).toHaveLength(1);
      expect(failed[0]?.name).toBe("executor_config:has_entries");
      expect(failed[0]?.remediation).toContain("executors.host-bridge");
    });

    test("fails when a command[0] does not exist in the coordinator container", () => {
      const coordEnv = join(root, "coordinator.env");
      writeFileSync(coordEnv, "DATACORE_EXECUTOR_CONFIG_PATH=deploy/ai-team/executors.host-bridge.example.json\n", "utf8");
      const configJson = JSON.stringify([
        { executor_id: "codex-azure-gpt-5.4", command: ["/opt/datacore-platform/deploy/workers/compose/missing-script.sh"] },
      ]);
      const { runner } = mockRunner(new Map([
        [`cat "$DATACORE_EXECUTOR_CONFIG_PATH"`, { status: 0, stdout: configJson }],
        [`test -x "/opt/datacore-platform/deploy/workers/compose/missing-script.sh"`, { status: 0, stdout: "MISSING\n" }],
      ]));
      const results = checkExecutorBinaries({
        coordinatorEnvFile: coordEnv,
        coordinatorContainerName: "datacore-local-coordinator-1",
        runner,
      });
      const failedCmd = results.find((r) => r.name.startsWith("executor_command:"));
      expect(failedCmd?.status).toBe("fail");
      expect(failedCmd?.detail).toContain("not an executable file");
    });
  });

  describe("checkBridgeHealth", () => {
    test("ok when bridge returns 200", async () => {
      const httpFetch: HttpFetch = async () => ({ status: 200, body: "OK" });
      const result = await checkBridgeHealth({ bridgeHealthUrl: "http://127.0.0.1:43196/health", httpFetch });
      expect(result.status).toBe("ok");
    });
    test("fails when bridge is unreachable", async () => {
      const httpFetch: HttpFetch = async () => {
        throw new Error("ECONNREFUSED");
      };
      const result = await checkBridgeHealth({ bridgeHealthUrl: "http://127.0.0.1:43196/health", httpFetch });
      expect(result.status).toBe("fail");
      expect(result.detail).toContain("ECONNREFUSED");
      expect(result.remediation).toContain("start-host-worker-bridge");
    });
    test("fails when bridge returns non-200", async () => {
      const httpFetch: HttpFetch = async () => ({ status: 503, body: "" });
      const result = await checkBridgeHealth({ bridgeHealthUrl: "http://127.0.0.1:43196/health", httpFetch });
      expect(result.status).toBe("fail");
      expect(result.detail).toContain("503");
    });
  });

  describe("checkBundleWorkspaceFileConsistency", () => {
    test("ok when bundle and workspace generated/ files are identical", () => {
      const bundle = join(root, "bundle");
      const workspace = join(root, "workspace");
      mkdirSync(join(bundle, "generated"), { recursive: true });
      mkdirSync(join(workspace, "generated"), { recursive: true });
      const content = "DATACORE_RUNTIME_BEARER_TOKEN=dc_match\nDATACORE_HTTP_PORT=44110\n";
      writeFileSync(join(bundle, "generated", "coordinator.env"), content, "utf8");
      writeFileSync(join(workspace, "generated", "coordinator.env"), content, "utf8");
      const results = checkBundleWorkspaceFileConsistency({ bundleDir: bundle, composeWorkspaceDir: workspace });
      expect(results).toHaveLength(1);
      expect(results[0]?.status).toBe("ok");
    });

    test("fails when files differ (the Bug #8 desync shape)", () => {
      const bundle = join(root, "bundle");
      const workspace = join(root, "workspace");
      mkdirSync(join(bundle, "generated"), { recursive: true });
      mkdirSync(join(workspace, "generated"), { recursive: true });
      writeFileSync(join(bundle, "generated", "coordinator.env"), "DATACORE_RUNTIME_BEARER_TOKEN=dc_fresh\n", "utf8");
      writeFileSync(join(workspace, "generated", "coordinator.env"), "DATACORE_RUNTIME_BEARER_TOKEN=dc_stale\n", "utf8");
      const results = checkBundleWorkspaceFileConsistency({ bundleDir: bundle, composeWorkspaceDir: workspace });
      expect(results).toHaveLength(1);
      expect(results[0]?.status).toBe("fail");
      expect(results[0]?.detail).toContain("differ");
      expect(results[0]?.remediation).toContain("cp ");
    });

    test("skips when no compose-workspace dir is provided", () => {
      const bundle = join(root, "bundle");
      mkdirSync(join(bundle, "generated"), { recursive: true });
      const results = checkBundleWorkspaceFileConsistency({ bundleDir: bundle, composeWorkspaceDir: undefined });
      expect(results).toHaveLength(1);
      expect(results[0]?.status).toBe("skip");
    });
  });

  describe("checkRuntimeImageConsistency", () => {
    test("ok when bundle .env and running container agree", () => {
      const bundle = join(root, "bundle");
      mkdirSync(bundle, { recursive: true });
      writeFileSync(join(bundle, ".env"), "DATACORE_RUNTIME_IMAGE=datacore-local-runtime:0.1.30\n", "utf8");
      const { runner } = mockRunner(new Map([
        [`inspect --format`, { status: 0, stdout: "datacore-local-runtime:0.1.30\n" }],
      ]));
      const result = checkRuntimeImageConsistency({
        bundleDir: bundle,
        composeWorkspaceDir: undefined,
        runtimeContainerName: "datacore-local-runtime-1",
        runner,
      });
      expect(result.status).toBe("ok");
    });

    test("fails when bundle .env and running container disagree (the Bug #7 shape)", () => {
      const bundle = join(root, "bundle");
      mkdirSync(bundle, { recursive: true });
      writeFileSync(join(bundle, ".env"), "DATACORE_RUNTIME_IMAGE=datacore-local-runtime:0.1.30\n", "utf8");
      const { runner } = mockRunner(new Map([
        [`inspect --format`, { status: 0, stdout: "datacore-local-runtime:0.1.29\n" }],
      ]));
      const result = checkRuntimeImageConsistency({
        bundleDir: bundle,
        composeWorkspaceDir: undefined,
        runtimeContainerName: "datacore-local-runtime-1",
        runner,
      });
      expect(result.status).toBe("fail");
      expect(result.detail).toContain("0.1.30");
      expect(result.detail).toContain("0.1.29");
      expect(result.remediation).toContain("docker compose");
    });
  });

  describe("checkImageConsistency (generic — added 0.1.38 for coordinator + gateway)", () => {
    test("coordinator: ok when bundle .env and running container agree", () => {
      const bundle = join(root, "bundle");
      mkdirSync(bundle, { recursive: true });
      writeFileSync(join(bundle, ".env"), "DATACORE_COORDINATOR_IMAGE=datacore-local-coordinator:0.1.38\n", "utf8");
      const { runner } = mockRunner(new Map([
        [`inspect --format`, { status: 0, stdout: "datacore-local-coordinator:0.1.38\n" }],
      ]));
      const result = checkImageConsistency({
        bundleDir: bundle,
        composeWorkspaceDir: undefined,
        serviceLabel: "coordinator",
        imageEnvKey: "DATACORE_COORDINATOR_IMAGE",
        containerName: "datacore-local-coordinator-1",
        composeService: "coordinator",
        runner,
      });
      expect(result.status).toBe("ok");
      expect(result.name).toBe("coordinator_image:consistency");
    });

    test("gateway: fail surfaces the right remediation (compose stop/rm/up gateway)", () => {
      // Bug #13 + recurring upgrade pattern: image tag drifts. Pin
      // that the check id uses the service label and the remediation
      // names the right compose service.
      const bundle = join(root, "bundle");
      mkdirSync(bundle, { recursive: true });
      writeFileSync(join(bundle, ".env"), "DATACORE_GATEWAY_IMAGE=datacore-local-gateway:0.1.38\n", "utf8");
      const { runner } = mockRunner(new Map([
        [`inspect --format`, { status: 0, stdout: "datacore-local-gateway:0.1.37\n" }],
      ]));
      const result = checkImageConsistency({
        bundleDir: bundle,
        composeWorkspaceDir: undefined,
        serviceLabel: "gateway",
        imageEnvKey: "DATACORE_GATEWAY_IMAGE",
        containerName: "datacore-local-gateway-1",
        composeService: "gateway",
        runner,
      });
      expect(result.status).toBe("fail");
      expect(result.name).toBe("gateway_image:consistency");
      expect(result.detail).toContain("0.1.38");
      expect(result.detail).toContain("0.1.37");
      expect(result.remediation).toContain("docker compose stop gateway");
      expect(result.remediation).toContain("up -d gateway");
    });

    test("skip when bundle .env has no value for the requested image key", () => {
      const bundle = join(root, "bundle");
      mkdirSync(bundle, { recursive: true });
      writeFileSync(join(bundle, ".env"), "OTHER_KEY=x\n", "utf8");
      const { runner } = mockRunner(new Map());
      const result = checkImageConsistency({
        bundleDir: bundle,
        composeWorkspaceDir: undefined,
        serviceLabel: "coordinator",
        imageEnvKey: "DATACORE_COORDINATOR_IMAGE",
        containerName: "datacore-local-coordinator-1",
        composeService: "coordinator",
        runner,
      });
      expect(result.status).toBe("skip");
      expect(result.detail).toContain("DATACORE_COORDINATOR_IMAGE");
    });
  });

  describe("checkLitellmHealth (Phase C.2)", () => {
    test("skips when DATACORE_LITELLM_BASE_URL is empty (opt-in posture)", () => {
      const bundle = join(root, "bundle");
      mkdirSync(join(bundle, "generated"), { recursive: true });
      writeFileSync(join(bundle, "generated/azure-cli.env"), "DATACORE_LITELLM_BASE_URL=\n", "utf8");
      enableLitellmProfile(bundle);
      enableLitellmProfile(bundle);
      const { runner } = mockRunner(new Map());
      const result = checkLitellmHealth({ bundleDir: bundle, runner });
      expect(result.status).toBe("skip");
      expect(result.detail).toContain("DATACORE_LITELLM_BASE_URL");
    });

    test("skips when generated/azure-cli.env is missing (install has not run yet)", () => {
      const bundle = join(root, "bundle-no-env");
      mkdirSync(bundle, { recursive: true });
      enableLitellmProfile(bundle);
      const { runner } = mockRunner(new Map());
      const result = checkLitellmHealth({ bundleDir: bundle, runner });
      expect(result.status).toBe("skip");
      expect(result.detail).toContain("ensureAzureCliEnv");
    });

    test("ok when curl returns 0 (LiteLLM /health/liveliness reachable)", () => {
      const bundle = join(root, "bundle-live");
      mkdirSync(join(bundle, "generated"), { recursive: true });
      writeFileSync(join(bundle, "generated/azure-cli.env"), "DATACORE_LITELLM_BASE_URL=http://127.0.0.1:44000\n", "utf8");
      enableLitellmProfile(bundle);
      enableLitellmProfile(bundle);
      const { runner } = mockRunner(new Map([
        ["curl -fsS --max-time 3 http://127.0.0.1:44000/health/liveliness", { status: 0, stdout: '{"status":"healthy"}' }],
      ]));
      const result = checkLitellmHealth({ bundleDir: bundle, runner });
      expect(result.status).toBe("ok");
      expect(result.detail).toContain("responded");
    });

    test("fails when curl returns non-zero (LiteLLM unreachable)", () => {
      const bundle = join(root, "bundle-dead");
      mkdirSync(join(bundle, "generated"), { recursive: true });
      writeFileSync(join(bundle, "generated/azure-cli.env"), "DATACORE_LITELLM_BASE_URL=http://127.0.0.1:44000\n", "utf8");
      enableLitellmProfile(bundle);
      enableLitellmProfile(bundle);
      const { runner } = mockRunner(new Map([
        ["curl -fsS --max-time 3 http://127.0.0.1:44000/health/liveliness", { status: 7, stderr: "connection refused" }],
      ]));
      const result = checkLitellmHealth({ bundleDir: bundle, runner });
      expect(result.status).toBe("fail");
      expect(result.detail).toContain("curl exit 7");
    });
  });

  describe("checkFoundryModelProbe (G4)", () => {
    test("skips when generated/azure-cli.env is missing (install has not run yet)", async () => {
      const bundle = join(root, "foundry-no-env");
      mkdirSync(bundle, { recursive: true });
      enableLitellmProfile(bundle);
      const results = await checkFoundryModelProbe({ bundleDir: bundle });
      expect(results).toHaveLength(1);
      expect(results[0]?.status).toBe("skip");
      expect(results[0]?.detail).toContain("ensureAzureCliEnv");
    });

    test("skips when DATACORE_LITELLM_BASE_URL is empty (opt-in posture)", async () => {
      const bundle = join(root, "foundry-no-base-url");
      mkdirSync(join(bundle, "generated"), { recursive: true });
      writeFileSync(join(bundle, "generated/azure-cli.env"), "DATACORE_LITELLM_BASE_URL=\n", "utf8");
      enableLitellmProfile(bundle);
      enableLitellmProfile(bundle);
      const results = await checkFoundryModelProbe({ bundleDir: bundle });
      expect(results).toHaveLength(1);
      expect(results[0]?.status).toBe("skip");
      expect(results[0]?.detail).toContain("DATACORE_LITELLM_BASE_URL");
    });

    test("fails only when neither credential name is present", async () => {
      const bundle = join(root, "foundry-no-master-key");
      mkdirSync(join(bundle, "generated"), { recursive: true });
      writeFileSync(join(bundle, "generated/azure-cli.env"), "DATACORE_LITELLM_BASE_URL=http://127.0.0.1:44000\n", "utf8");
      enableLitellmProfile(bundle);
      enableLitellmProfile(bundle);
      const results = await checkFoundryModelProbe({ bundleDir: bundle });
      expect(results).toHaveLength(1);
      expect(results[0]?.status).toBe("fail");
      expect(results[0]?.detail).toContain("DATACORE_LITELLM_API_KEY");
    });

    test("accepts DATACORE_LITELLM_API_KEY, the name ensureAzureCliEnv actually writes", async () => {
      // The live defect: azure-cli.env only ever carries _API_KEY, so reading
      // _MASTER_KEY alone made this check red on every install. Reaching the
      // probe at all (rather than the credential guard) is the assertion.
      const bundle = join(root, "foundry-api-key-name");
      mkdirSync(join(bundle, "generated"), { recursive: true });
      writeFileSync(
        join(bundle, "generated/azure-cli.env"),
        "DATACORE_LITELLM_BASE_URL=http://127.0.0.1:44000\nDATACORE_LITELLM_API_KEY=test-master-key\nDATACORE_FOUNDRY_PROBE_ALIASES=probe-alias\n",
        "utf8",
      );
      enableLitellmProfile(bundle);
      let seenAuth = "";
      const results = await checkFoundryModelProbe({
        bundleDir: bundle,
        httpFetch: async (_url, init) => {
          seenAuth = String((init?.headers as Record<string, string>)?.Authorization ?? "");
          return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), { status: 200 });
        },
      });
      expect(results).toHaveLength(1);
      expect(results[0]?.detail ?? "").not.toContain("cannot authenticate");
      expect(seenAuth).toContain("test-master-key");
    });

    function foundryBundle(name: string): string {
      const bundle = join(root, name);
      mkdirSync(join(bundle, "generated"), { recursive: true });
      writeFileSync(
        join(bundle, "generated/azure-cli.env"),
        "DATACORE_LITELLM_BASE_URL=http://127.0.0.1:44000\nDATACORE_LITELLM_MASTER_KEY=test-master-key\n",
        "utf8",
      );
      enableLitellmProfile(bundle);
      enableLitellmProfile(bundle);
      return bundle;
    }

    test("one ok result per alias when every completion is well-formed", async () => {
      const httpFetch: HttpFetch = async () => ({
        status: 200,
        body: JSON.stringify({ choices: [{ message: { content: "ok" } }] }),
      });
      const results = await checkFoundryModelProbe({
        bundleDir: foundryBundle("foundry-ok"),
        aliases: ["azure-gpt-5.6-sol", "azure-kimi-k2.6"],
        httpFetch,
      });
      expect(results).toHaveLength(2);
      expect(results.map((r) => r.name)).toEqual(["foundry_model_probe:azure-gpt-5.6-sol", "foundry_model_probe:azure-kimi-k2.6"]);
      expect(results.every((r) => r.status === "ok")).toBe(true);
    });

    test("sends the alias, a minimal prompt, and the master key as bearer auth", async () => {
      const calls: Array<{ url: string; init: Parameters<HttpFetch>[1] }> = [];
      const httpFetch: HttpFetch = async (url, init) => {
        calls.push({ url, init });
        return { status: 200, body: JSON.stringify({ choices: [{ message: { content: "ok" } }] }) };
      };
      await checkFoundryModelProbe({ bundleDir: foundryBundle("foundry-request-shape"), aliases: ["azure-gpt-5.6-sol"], httpFetch });
      expect(calls).toHaveLength(1);
      expect(calls[0]?.url).toBe("http://127.0.0.1:44000/v1/chat/completions");
      expect(calls[0]?.init?.method).toBe("POST");
      expect(calls[0]?.init?.headers?.Authorization).toBe("Bearer test-master-key");
      const body = JSON.parse(calls[0]?.init?.body ?? "{}");
      expect(body.model).toBe("azure-gpt-5.6-sol");
      expect(typeof body.messages[0].content).toBe("string");
    });

    test("fails with an auth-rejected detail on 401", async () => {
      const httpFetch: HttpFetch = async () => ({ status: 401, body: '{"error":{"message":"invalid subscription key"}}' });
      const results = await checkFoundryModelProbe({ bundleDir: foundryBundle("foundry-401"), aliases: ["azure-gpt-5.6-sol"], httpFetch });
      expect(results[0]?.status).toBe("fail");
      expect(results[0]?.detail).toContain("auth rejected");
      expect(results[0]?.remediation).toContain("DATACORE_LITELLM_MASTER_KEY");
    });

    test("fails with an unresolved-alias detail on 404", async () => {
      const httpFetch: HttpFetch = async () => ({ status: 404, body: '{"error":{"code":"DeploymentNotFound"}}' });
      const results = await checkFoundryModelProbe({ bundleDir: foundryBundle("foundry-404"), aliases: ["azure-gpt-5.4"], httpFetch });
      expect(results[0]?.status).toBe("fail");
      expect(results[0]?.detail).toContain("did not resolve");
      expect(results[0]?.remediation).toContain("deployment list");
    });

    test("fails with a quota-exhausted detail on 429", async () => {
      const httpFetch: HttpFetch = async () => ({ status: 429, body: '{"error":{"message":"rate limit"}}' });
      const results = await checkFoundryModelProbe({ bundleDir: foundryBundle("foundry-429"), aliases: ["azure-gpt-5.6-sol"], httpFetch });
      expect(results[0]?.status).toBe("fail");
      expect(results[0]?.detail).toContain("quota exhausted");
    });

    test("fails on a malformed 200 response (missing choices[0].message.content)", async () => {
      const httpFetch: HttpFetch = async () => ({ status: 200, body: JSON.stringify({ choices: [] }) });
      const results = await checkFoundryModelProbe({ bundleDir: foundryBundle("foundry-malformed"), aliases: ["azure-gpt-5.6-sol"], httpFetch });
      expect(results[0]?.status).toBe("fail");
      expect(results[0]?.detail).toContain("not a well-formed chat completion");
    });

    test("fails on a 200 response that is not valid JSON", async () => {
      const httpFetch: HttpFetch = async () => ({ status: 200, body: "not json" });
      const results = await checkFoundryModelProbe({ bundleDir: foundryBundle("foundry-not-json"), aliases: ["azure-gpt-5.6-sol"], httpFetch });
      expect(results[0]?.status).toBe("fail");
      expect(results[0]?.detail).toContain("not valid JSON");
    });

    test("fails when the request throws before a response arrives", async () => {
      const httpFetch: HttpFetch = async () => {
        throw new Error("ECONNREFUSED");
      };
      const results = await checkFoundryModelProbe({ bundleDir: foundryBundle("foundry-unreachable"), aliases: ["azure-gpt-5.6-sol"], httpFetch });
      expect(results[0]?.status).toBe("fail");
      expect(results[0]?.detail).toContain("ECONNREFUSED");
    });

    test("DATACORE_FOUNDRY_PROBE_ALIASES narrows the probed set when no explicit override is passed", async () => {
      const bundle = join(root, "foundry-narrowed");
      mkdirSync(join(bundle, "generated"), { recursive: true });
      writeFileSync(
        join(bundle, "generated/azure-cli.env"),
        "DATACORE_LITELLM_BASE_URL=http://127.0.0.1:44000\nDATACORE_LITELLM_MASTER_KEY=test-master-key\nDATACORE_FOUNDRY_PROBE_ALIASES=azure-kimi-k2.6\n",
        "utf8",
      );
      enableLitellmProfile(bundle);
      const httpFetch: HttpFetch = async () => ({ status: 200, body: JSON.stringify({ choices: [{ message: { content: "ok" } }] }) });
      const results = await checkFoundryModelProbe({ bundleDir: bundle, httpFetch });
      expect(results).toHaveLength(1);
      expect(results[0]?.name).toBe("foundry_model_probe:azure-kimi-k2.6");
    });

    test("defaults to the full catalog when neither an explicit override nor the env var is set", async () => {
      const httpFetch: HttpFetch = async () => ({ status: 200, body: JSON.stringify({ choices: [{ message: { content: "ok" } }] }) });
      const results = await checkFoundryModelProbe({ bundleDir: foundryBundle("foundry-default-set"), httpFetch });
      expect(results.map((r) => r.name)).toEqual(["foundry_model_probe:azure-gpt-5.6-sol", "foundry_model_probe:azure-kimi-k2.6"]);
    });
  });

  describe("formatDoctorReport", () => {
    test("exits 0 when no failures", () => {
      const report: DoctorReport = {
        results: [{ name: "x", status: "ok" }],
        ok: 1, fail: 0, skip: 0,
      };
      const { text, exitCode } = formatDoctorReport(report);
      expect(exitCode).toBe(0);
      expect(text).toContain("1 ok, 0 fail");
    });
    test("exits 1 when there are failures", () => {
      const report: DoctorReport = {
        results: [{ name: "x", status: "fail", detail: "broken", remediation: "fix it" }],
        ok: 0, fail: 1, skip: 0,
      };
      const { text, exitCode } = formatDoctorReport(report);
      expect(exitCode).toBe(1);
      expect(text).toContain("✗ FAIL");
      expect(text).toContain("remediation: fix it");
    });
  });
});

describe("checkBridgeDispatchReadiness", () => {
  const bridgeRoot = mkdtempSync(join(tmpdir(), "doctor-bridge-"));
  afterAll(() => rmSync(bridgeRoot, { force: true, recursive: true }));

  function bundle(name: string, env: Record<string, string>): string {
    const dir = join(bridgeRoot, name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, ".env"), Object.entries(env).map(([k, v]) => `${k}=${v}`).join("\n") + "\n", "utf8");
    return dir;
  }
  const found: CommandRunner = () => ({ status: 0, stdout: "/bin/sh\n" });
  const notFound: CommandRunner = () => ({ status: 0, stdout: "\n" });

  test("fails when the poller is off, which is how a fresh install shipped", () => {
    // Every executor profile is dispatch_mode: pull, so with the poller off the
    // instance records intents nothing claims -- while looking entirely healthy.
    const dir = bundle("bridge-poll-off", { DATACORE_WORKER_BRIDGE_POLL_ENABLED: "false" });
    const poller = checkBridgeDispatchReadiness({ bundleDir: dir, runner: found })
      .find((r) => r.name === "bridge_dispatch:poller");
    expect(poller?.status).toBe("fail");
    expect(String(poller?.detail)).toContain("never claimed");
  });

  test("fails when the poller is on but its identity or credential is missing", () => {
    const dir = bundle("bridge-poll-half", { DATACORE_WORKER_BRIDGE_POLL_ENABLED: "true" });
    const poller = checkBridgeDispatchReadiness({ bundleDir: dir, runner: found })
      .find((r) => r.name === "bridge_dispatch:poller");
    expect(poller?.status).toBe("fail");
    expect(String(poller?.detail)).toContain("DATACORE_RUNTIME_URL");
  });

  test("passes once all four values are present", () => {
    const dir = bundle("bridge-ok", {
      DATACORE_WORKER_BRIDGE_POLL_ENABLED: "true",
      DATACORE_WORKER_BRIDGE_AGENT_ID: "host-worker-bridge",
      DATACORE_RUNTIME_URL: "http://127.0.0.1:53123",
      DATACORE_RUNTIME_BEARER_TOKEN: "dc_x",
    });
    const poller = checkBridgeDispatchReadiness({ bundleDir: dir, runner: found })
      .find((r) => r.name === "bridge_dispatch:poller");
    expect(poller?.status).toBe("ok");
  });

  test("fails a launcher that cannot be resolved, naming the symptom it causes", () => {
    // An unresolvable CLI drops that whole worker family from presence, and the
    // only visible symptom is worker_launcher_not_live at dispatch time.
    const dir = bundle("bridge-no-cli", { DATACORE_WORKER_BRIDGE_POLL_ENABLED: "true" });
    const claude = checkBridgeDispatchReadiness({ bundleDir: dir, runner: notFound })
      .find((r) => r.name === "bridge_dispatch:launcher:claude");
    expect(claude?.status).toBe("fail");
    expect(String(claude?.detail)).toContain("worker_launcher_not_live");
  });

  test("fails a pinned path that does not exist", () => {
    const dir = bundle("bridge-bad-pin", {
      DATACORE_WORKER_BRIDGE_POLL_ENABLED: "true",
      DATACORE_CLAUDE_CODE_BIN: "/definitely/not/here/claude",
    });
    const claude = checkBridgeDispatchReadiness({ bundleDir: dir, runner: found })
      .find((r) => r.name === "bridge_dispatch:launcher:claude");
    expect(claude?.status).toBe("fail");
    expect(String(claude?.detail)).toContain("missing or not executable");
  });

  test("fails a pinned path that exists but is not executable", () => {
    const pinned = join(bridgeRoot, "not-executable-claude");
    writeFileSync(pinned, "#!/bin/sh\n", "utf8");
    const dir = bundle("bridge-non-executable-pin", {
      DATACORE_WORKER_BRIDGE_POLL_ENABLED: "true",
      DATACORE_CLAUDE_CODE_BIN: pinned,
    });
    const claude = checkBridgeDispatchReadiness({ bundleDir: dir, runner: found })
      .find((r) => r.name === "bridge_dispatch:launcher:claude");
    expect(claude?.status).toBe("fail");
    expect(String(claude?.detail)).toContain("not executable");
  });
});

describe("checkBridgeRunningIdentity", () => {
  // A bridge left over from a previous install answers /health with 200 while
  // holding credentials that install rotated away. It claims no dispatch intent,
  // and the symptoms are indistinguishable from an idle fleet. bridge:health only
  // proves something is listening; host-worker-bridge:token_runtime only proves
  // the credential in the FILE is good. Neither proves the RUNNING process is the
  // one this bundle configured. This check closes that gap.
  const url = "http://127.0.0.1:43196/health";

  function bundle(agentId: string | undefined): string {
    const dir = mkdtempSync(join(tmpdir(), "doctor-bridge-identity-"));
    writeFileSync(join(dir, ".env"),
      agentId === undefined ? "OTHER=1\n" : `DATACORE_WORKER_BRIDGE_AGENT_ID=${agentId}\n`, "utf8");
    return dir;
  }

  function health(body: unknown): HttpFetch {
    return (async () => ({ status: 200, body: JSON.stringify(body) })) as HttpFetch;
  }

  test("passes when the running bridge is the one the bundle configured", async () => {
    const result = await checkBridgeRunningIdentity({
      bridgeHealthUrl: url, bundleDir: bundle("host-worker-bridge"),
      httpFetch: health({ ok: true, agent_id: "host-worker-bridge" }),
    });
    expect(result.status).toBe("ok");
  });

  test("fails when a stale process reports a different identity", async () => {
    const result = await checkBridgeRunningIdentity({
      bridgeHealthUrl: url, bundleDir: bundle("host-worker-bridge"),
      httpFetch: health({ ok: true, agent_id: "host-worker-bridge-old" }),
    });
    expect(result.status).toBe("fail");
    expect(result.detail).toContain("host-worker-bridge-old");
    expect(result.remediation).toContain("start-host-worker-bridge.sh");
  });

  test("fails when the bridge reports no identity at all", async () => {
    // A build predating the agent_id field. It cannot be vouched for, so it is
    // not silently accepted.
    const result = await checkBridgeRunningIdentity({
      bridgeHealthUrl: url, bundleDir: bundle("host-worker-bridge"),
      httpFetch: health({ ok: true, service: "host-worker-bridge" }),
    });
    expect(result.status).toBe("fail");
    expect(result.detail).toContain("predates this bundle");
  });

  test("defers to bridge:health rather than double-reporting an unreachable bridge", async () => {
    const result = await checkBridgeRunningIdentity({
      bridgeHealthUrl: url, bundleDir: bundle("host-worker-bridge"),
      httpFetch: (async () => ({ status: 503, body: "" })) as HttpFetch,
    });
    expect(result.status).toBe("skip");
  });

  test("skips when no identity is configured, which bridge_dispatch:poller already reports", async () => {
    const result = await checkBridgeRunningIdentity({
      bridgeHealthUrl: url, bundleDir: bundle(undefined),
      httpFetch: health({ ok: true, agent_id: "host-worker-bridge" }),
    });
    expect(result.status).toBe("skip");
  });
});
