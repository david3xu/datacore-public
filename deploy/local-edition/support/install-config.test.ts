import { describe, expect, test } from "bun:test";
import { registryAiWorkerProfiles } from "@datacore/platform-contracts/ai-worker-catalog";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  MCP_TOOL_BUNDLE_FRONT_DOOR,
  MCP_TOOL_BUNDLE_LIFECYCLE_OPERATOR,
  mcpToolBundlesForDatacoreRoleAgent,
} from "@datacore/runtime-contracts/role-skills";
import {
  buildLocalDockerProviderBaseUrl,
  buildLocalDockerRuntimeUrl,
  DEFAULT_COORDINATOR_HTTP_PORT,
  DEFAULT_GATEWAY_HTTP_PORT,
} from "./local-defaults";
import { ensureAzureCliEnv } from "./azure-cli-env";
import { ensureLocalEnv, envValue, inheritOperatorState, inheritOperatorStateFiles } from "./install-env-config";
import { jsonFieldFromText } from "./local-process";
import { renderCoordinatorEnv, renderGatewayEnv, upsertEnvValue } from "./service-env-config";
import {
  copyPrivateFile,
  ensureWorkerPresence,
  missingWorkerTokenAgentIds,
  setWorkerToken,
  upsertLifecycleOperatorWorker,
  writeAzureWorkerRegistry,
} from "./worker-registry-config";

function tempDir(): string {
  const dir = join(tmpdir(), `datacore-install-config-${crypto.randomUUID()}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

describe("Local Edition install config helpers", () => {
  test("ensures local env secrets and template-pinned images", () => {
    const root = tempDir();
    try {
      const envPath = join(root, ".env");
      const templatePath = join(root, ".env.example");
      writeFileSync(envPath, "DATACORE_HOME=change-me-home\nPOSTGRES_PASSWORD=change-me-generate-a-password\n", "utf8");
      writeFileSync(templatePath, "DATACORE_RUNTIME_IMAGE=runtime:test\nPOSTGRES_IMAGE=postgres:test\nDATACORE_COORDINATOR_PROJECT_SCOPE=*\n", "utf8");

      ensureLocalEnv(envPath, templatePath, "/tmp/datacore-home");
      const text = readFileSync(envPath, "utf8");
      expect(text).toContain("DATACORE_HOME=/tmp/datacore-home");
      expect(text).toContain("DATACORE_RUNTIME_IMAGE=runtime:test");
      expect(text).toContain("POSTGRES_IMAGE=postgres:test");
      expect(text).toContain("DATACORE_COORDINATOR_PROJECT_SCOPE=*");
      expect(text).toContain("DATACORE_DATABASE_URL=postgres://datacore:");
      expect(text).not.toContain("change-me-generate-a-password");
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("generated agent ids resolve to the bundles their roles require", () => {
    // This asserts resolution, not string shape. The bug it guards was invisible at
    // the string level: DATACORE_CLAUDE_CODE_AGENT_ID defaulted to
    // claude-code-local-<date>, which looks entirely reasonable, but role-skills
    // grants lifecycle_operator via targetAgentContains(["lifecycle-operator", ...]).
    // Without that segment the id fell through to front_door, so NO identity
    // anywhere held lifecycle_operator -- which meant stuck reviews could not
    // receive a verdict and abandoned in_progress tasks could not be recovered,
    // with no actor permitted to do either. Asserting the id text alone would not
    // have caught it; asserting the resolved bundle does.
    const root = tempDir();
    try {
      const envPath = join(root, ".env");
      const templatePath = join(root, ".env.example");
      writeFileSync(envPath, "DATACORE_HOME=change-me-home\nPOSTGRES_PASSWORD=change-me-generate-a-password\n", "utf8");
      writeFileSync(templatePath, "", "utf8");

      ensureLocalEnv(envPath, templatePath, "/tmp/datacore-home");
      const values = Object.fromEntries(
        readFileSync(envPath, "utf8")
          .split("\n")
          .filter((line) => line.includes("="))
          .map((line) => {
            const index = line.indexOf("=");
            return [line.slice(0, index), line.slice(index + 1)];
          }),
      );

      const codeAgentId = values.DATACORE_CLAUDE_CODE_AGENT_ID;
      const desktopAgentId = values.DATACORE_CLAUDE_DESKTOP_AGENT_ID;
      expect(codeAgentId).toBeTruthy();
      expect(desktopAgentId).toBeTruthy();

      // The Claude Code slot is the lifecycle-operator identity.
      expect(mcpToolBundlesForDatacoreRoleAgent(codeAgentId)).toEqual([
        MCP_TOOL_BUNDLE_LIFECYCLE_OPERATOR,
      ]);

      // Claude Desktop stays front_door. role-skills resolves by FIRST match and
      // lifecycle_operator sits ahead of front_door, so an id that accidentally
      // gained the segment would be silently swapped off front_door and lose the
      // orchestration surface. Pinning both sides makes that visible.
      expect(mcpToolBundlesForDatacoreRoleAgent(desktopAgentId)).toEqual([
        MCP_TOOL_BUNDLE_FRONT_DOOR,
      ]);
      expect(desktopAgentId).not.toContain("lifecycle-operator");
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("drops legacy project env without promoting it to service scope", () => {
    const root = tempDir();
    const originalWarn = console.warn;
    const warnings: string[] = [];
    console.warn = (message?: unknown) => {
      warnings.push(String(message));
    };
    try {
      const envPath = join(root, ".env");
      const templatePath = join(root, ".env.example");
      writeFileSync(envPath, "DATACORE_DEFAULT_PROJECT=legacy-project\n", "utf8");
      writeFileSync(templatePath, "DATACORE_RUNTIME_PROJECT=\n", "utf8");

      ensureLocalEnv(envPath, templatePath, "/tmp/datacore-home");
      const text = readFileSync(envPath, "utf8");
      expect(text).not.toContain("DATACORE_DEFAULT_PROJECT=");
      expect(text).not.toContain("DATACORE_RUNTIME_PROJECT=legacy-project");
      expect(text).not.toContain("DATACORE_RUNTIME_PROJECT=");
      expect(warnings.join("\n")).toContain("Project identity must be selected at the task/event boundary");
    } finally {
      console.warn = originalWarn;
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("reads env values and JSON fields", () => {
    const root = tempDir();
    try {
      const envPath = join(root, "coordinator.env");
      writeFileSync(envPath, "TOKEN=abc\n", "utf8");
      expect(envValue(envPath, "TOKEN")).toBe("abc");
      expect(jsonFieldFromText('{"token":"xyz"}', "token")).toBe("xyz");
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("renders Azure CLI env with optional separate GPT-5.5 resource", async () => {
    const root = tempDir();
    try {
      const azureEnvPath = join(root, "azure-cli.env");
      await ensureAzureCliEnv(azureEnvPath, {
        DATACORE_AZURE_OPENAI_ENDPOINT: "https://syntion.example.com/",
        DATACORE_AZURE_OPENAI_API_KEY: "primary-key",
        DATACORE_AZURE_OPENAI_API_VERSION: "2025-04-01-preview",
        DATACORE_AZURE_OPENAI_GPT55_ENDPOINT: "https://gpt55.example.com/",
        DATACORE_AZURE_OPENAI_GPT55_API_KEY: "gpt55-key",
        DATACORE_AZURE_MCP_SERVER_NAME: "datacore-test",
        // Phase C.2: ensureAzureCliEnv now derives LITELLM endpoint + key
        // from these .env-shaped values; the real install populates them
        // from .env.example + the secret-rotation pass.
        DATACORE_LITELLM_PORT: "44000",
        DATACORE_LITELLM_MASTER_KEY: "litellm-test-master-key",
        // Release 0.1.53: cost-optimization middleware wiring. The
        // install derives MIDDLEWARE_URL + UPSTREAM_URL from the
        // operator's ports and forwards the four operator-tunable
        // middleware defaults verbatim.
        DATACORE_COST_MIDDLEWARE_PORT: "44100",
        DATACORE_PROMPT_CACHE_KEY_PREFIX: "datacore-platform",
        DATACORE_LITELLM_DEFAULT_MAX_OUTPUT_TOKENS: "16000",
        DATACORE_LITELLM_DEFAULT_REASONING_EFFORT: "low",
        DATACORE_COST_MIDDLEWARE_UPSTREAM_TIMEOUT_MS: "600000",
        DATACORE_COST_MIDDLEWARE_5XX_RETRY_BACKOFF_MS: "250",
      });

      const text = readFileSync(azureEnvPath, "utf8");
      expect(text).toContain("DATACORE_AZURE_OPENAI_ENDPOINT=https://syntion.example.com");
      expect(text).toContain("DATACORE_AZURE_OPENAI_API_KEY=primary-key");
      expect(text).toContain("DATACORE_AZURE_OPENAI_GPT55_ENDPOINT=https://gpt55.example.com");
      expect(text).toContain("DATACORE_AZURE_OPENAI_GPT55_API_KEY=gpt55-key");
      // Phase C.2: LITELLM endpoint derived from DATACORE_LITELLM_PORT,
      // API key forwarded from DATACORE_LITELLM_MASTER_KEY. Operator
      // can override post-install to point at an external proxy.
      expect(text).toContain("DATACORE_LITELLM_BASE_URL=http://127.0.0.1:44000");
      expect(text).toContain("DATACORE_LITELLM_API_KEY=litellm-test-master-key");
      // Release 0.1.53: three URLs derived from operator's port
      // choices, four pass-through defaults the middleware reads.
      expect(text).toContain("DATACORE_LITELLM_UPSTREAM_URL=http://127.0.0.1:44000/v1/messages");
      expect(text).toContain("DATACORE_COST_MIDDLEWARE_URL=http://127.0.0.1:44100");
      expect(text).toContain("DATACORE_PROMPT_CACHE_KEY_PREFIX=datacore-platform");
      expect(text).toContain("DATACORE_LITELLM_DEFAULT_MAX_OUTPUT_TOKENS=16000");
      expect(text).toContain("DATACORE_LITELLM_DEFAULT_REASONING_EFFORT=low");
      expect(text).toContain("DATACORE_COST_MIDDLEWARE_UPSTREAM_TIMEOUT_MS=600000");
      expect(text).toContain("DATACORE_COST_MIDDLEWARE_5XX_RETRY_BACKOFF_MS=250");
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("without LiteLLM, a missing Azure endpoint is not fatal", async () => {
    // The default worker catalog is two `provider: "direct"` families (Claude
    // Code, Codex) that authenticate with the operator's own subscription and
    // never traverse Azure. Making LiteLLM opt-in while leaving its credentials
    // mandatory meant the DEFAULT install could not complete: it demanded
    // secrets for a proxy it was not going to start. Found by a clean-room
    // install, which failed at exactly this line.
    const root = tempDir();
    try {
      const azureEnvPath = join(root, "azure-cli.env");
      await ensureAzureCliEnv(azureEnvPath, {
        // Supplied by the shipped azure-cli.env.example, which the install
        // copies before this runs; Azure model settings are intentionally
        // absent because the current worker catalog uses direct-provider CLIs.
        DATACORE_LITELLM_PORT: "44300",
        DATACORE_LITELLM_MASTER_KEY: "litellm-test-master-key",
        DATACORE_COST_MIDDLEWARE_PORT: "44301",
        DATACORE_PROMPT_CACHE_KEY_PREFIX: "datacore-platform",
        DATACORE_LITELLM_DEFAULT_MAX_OUTPUT_TOKENS: "16000",
        DATACORE_LITELLM_DEFAULT_REASONING_EFFORT: "low",
        DATACORE_COST_MIDDLEWARE_UPSTREAM_TIMEOUT_MS: "600000",
        DATACORE_COST_MIDDLEWARE_5XX_RETRY_BACKOFF_MS: "250",
      }, { required: false });
      expect(existsSync(azureEnvPath)).toBe(true);
      const written = readFileSync(azureEnvPath, "utf8");
      expect(written).toContain("DATACORE_AZURE_OPENAI_ENDPOINT=");
      expect(written).toContain("DATACORE_AZURE_OPENAI_API_VERSION=\n");
      expect(written).toContain("DATACORE_AZURE_MCP_SERVER_NAME=datacore\n");
      // Written empty, not omitted: the key stays visible so an operator who
      // later enables LiteLLM can see what they must fill in.
      expect(/^DATACORE_AZURE_OPENAI_ENDPOINT=['"]?['"]?$/m.test(written)).toBe(true);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("with LiteLLM enabled, a missing Azure endpoint still fails loud", async () => {
    // The other half of the same rule. A LiteLLM container with no credentials
    // is a broken install, not a limited one, so required:true must keep
    // throwing exactly as before.
    const root = tempDir();
    try {
      const azureEnvPath = join(root, "azure-cli.env");
      await expect(ensureAzureCliEnv(azureEnvPath, {
        // Supplied by the shipped azure-cli.env.example, which the install
        // copies before this runs; only ENDPOINT and API_KEY are blank there.
        DATACORE_AZURE_OPENAI_API_VERSION: "2025-04-01-preview",
        DATACORE_AZURE_MCP_SERVER_NAME: "datacore",
        DATACORE_LITELLM_PORT: "44300",
        DATACORE_LITELLM_MASTER_KEY: "litellm-test-master-key",
        DATACORE_COST_MIDDLEWARE_PORT: "44301",
        DATACORE_PROMPT_CACHE_KEY_PREFIX: "datacore-platform",
        DATACORE_LITELLM_DEFAULT_MAX_OUTPUT_TOKENS: "16000",
        DATACORE_LITELLM_DEFAULT_REASONING_EFFORT: "low",
        DATACORE_COST_MIDDLEWARE_UPSTREAM_TIMEOUT_MS: "600000",
        DATACORE_COST_MIDDLEWARE_5XX_RETRY_BACKOFF_MS: "250",
      }, { required: true })).rejects.toThrow("Missing DATACORE_AZURE_OPENAI_ENDPOINT");
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("rejects partial GPT-5.5 override configuration", async () => {
    const root = tempDir();
    try {
      const azureEnvPath = join(root, "azure-cli.env");
      await expect(ensureAzureCliEnv(azureEnvPath, {
        DATACORE_AZURE_OPENAI_ENDPOINT: "https://syntion.example.com/",
        DATACORE_AZURE_OPENAI_API_KEY: "primary-key",
        DATACORE_AZURE_OPENAI_GPT55_ENDPOINT: "https://gpt55.example.com/",
        DATACORE_AZURE_OPENAI_API_VERSION: "2025-04-01-preview",
        DATACORE_AZURE_MCP_SERVER_NAME: "datacore-test",
        DATACORE_LITELLM_PORT: "44000",
        DATACORE_LITELLM_MASTER_KEY: "litellm-test-master-key",
        DATACORE_COST_MIDDLEWARE_PORT: "44100",
        DATACORE_PROMPT_CACHE_KEY_PREFIX: "datacore-platform",
        DATACORE_LITELLM_DEFAULT_MAX_OUTPUT_TOKENS: "16000",
        DATACORE_LITELLM_DEFAULT_REASONING_EFFORT: "low",
        DATACORE_COST_MIDDLEWARE_UPSTREAM_TIMEOUT_MS: "600000",
      })).rejects.toThrow("DATACORE_AZURE_OPENAI_GPT55_ENDPOINT and DATACORE_AZURE_OPENAI_GPT55_API_KEY must be set together.");
      expect(existsSync(azureEnvPath)).toBe(false);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("creates worker registry preserving existing tokens and fills missing tokens", () => {
    const root = tempDir();
    try {
      const registryPath = join(root, "azure-worker-registry.json");
      const azureEnvPath = join(root, "azure-cli.env");
      writeFileSync(registryPath, JSON.stringify({ workers: [{ agent_id: "claude-worker@opus", token: "old-token" }] }), "utf8");
      // The MCP label has a canonical default. Registry generation no longer
      // needs Azure model settings or a separately populated env file.
      writeAzureWorkerRegistry(registryPath, azureEnvPath);
      let payload = JSON.parse(readFileSync(registryPath, "utf8"));
      expect(payload.server_name).toBe("datacore");
      // The Local Edition registry exposes all catalogued aliases for manual
      // selection. Hosted Azure keeps its separately selected 22-profile set.
      const agentIds = payload.workers.map((worker) => worker.agent_id).sort();
      expect(agentIds).toHaveLength(28);
      expect(agentIds).toEqual(
        registryAiWorkerProfiles().map((worker) => worker.agent_id).sort(),
      );
      // Retired Azure, GPT-5.6, and wrapper identities stay out of the registry.
      expect(agentIds.some((id) => id.includes("@azure-"))).toBe(false);
      expect(agentIds.some((id) => id.includes("@gpt-5.6"))).toBe(false);

      // phases must survive into the registry. Runtime's hasDeclaredPhaseSupport
      // reads an empty phases array as "declares nothing, so supports any phase",
      // which is correct for the lifecycle-operator entry but was catastrophic when
      // every catalog worker looked like one: phase eligibility stopped being
      // enforced anywhere, wake_readiness claimed workers "match the current
      // lifecycle state" for phases nobody declares, and next-action recommended a
      // review-only worker for a research task.
      const registryReviewer = payload.workers.find((worker: any) => worker.agent_id === "claude-review@opus");
      expect(registryReviewer.phases).toEqual(["review"]);
      const registryWorker = payload.workers.find((worker: any) => worker.agent_id === "claude-worker@opus");
      expect(registryWorker.phases).toEqual(["implementation", "rework"]);
      // Same for the Codex families: a second CLI family is exactly the shape that
      // reintroduces the empty-phases bug, because the phases have to be carried
      // through generation a second time rather than inherited from anywhere.
      const codexReviewer = payload.workers.find((worker: any) => worker.agent_id === "codex-review@gpt-6.1-sol");
      expect(codexReviewer.phases).toEqual(["review"]);
      const codexWorker = payload.workers.find((worker: any) => worker.agent_id === "codex-worker@gpt-6-luna");
      expect(codexWorker.phases).toEqual(["implementation", "rework"]);
      // Every catalog-generated entry must declare at least one phase. The
      // lifecycle-operator entry added later by upsertLifecycleOperatorWorker is the
      // only legitimate empty-phases case, and it is asserted separately below.
      for (const worker of payload.workers) {
        expect(Array.isArray(worker.phases)).toBe(true);
        expect(worker.phases.length).toBeGreaterThan(0);
      }
      // Token preservation is asserted on a generated default-profile identity.
      // It used to target retired Azure and Kimi aliases.
      expect(payload.workers.find((worker: any) => worker.agent_id === "claude-worker@opus").token).toBe("old-token");
      expect(payload.workers.find((worker: any) => worker.agent_id === "claude-worker@opus").model_alias).toBe("opus");
      expect(payload.workers.find((worker: any) => worker.agent_id === "claude-worker@opus").cli).toBe("claude-code");

      // Retired Azure and wrapper identities stay out of the generated registry.
      for (const prefix of ["codex@", "copilot@", "claude@", "lean@", "kimi@", "kimi-review@"]) {
        expect(agentIds.filter((id: string) => id.startsWith(prefix))).toEqual([]);
      }
      expect(agentIds).toContain("agy@gemini-3.8-flash-high");
      expect(agentIds).toContain("agy-review@gpt-oss-120b-medium");

      expect(missingWorkerTokenAgentIds(registryPath)).toContain("claude-review@opus");
      setWorkerToken(registryPath, "claude-review@opus", "new-token");
      payload = JSON.parse(readFileSync(registryPath, "utf8"));
      expect(payload.workers.find((worker: any) => worker.agent_id === "claude-review@opus").token).toBe("new-token");
      upsertLifecycleOperatorWorker(registryPath, "claude-code-lifecycle-operator-local-20260514", "code-token");
      payload = JSON.parse(readFileSync(registryPath, "utf8"));
      const operator = payload.workers.find((worker: any) => worker.agent_id === "claude-code-lifecycle-operator-local-20260514");
      expect(operator.cli).toBe("claude-code");
      expect(operator.model_alias).toBe("lifecycle_operator");
      expect(operator.phases).toEqual([]);
      expect(operator.token).toBe("code-token");
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("treats a 0-byte registry file the same as a missing file", () => {
    // Regression: an aborted earlier install can leave a 0-byte
    // azure-worker-registry.json on disk. existsSync returns true, but
    // JSON.parse("") throws "Unexpected EOF" and prevents the install
    // from rewriting the registry, so the install never recovers without
    // operator hand-cleanup. readJsonObject must tolerate this.
    const root = tempDir();
    try {
      const registryPath = join(root, "azure-worker-registry.json");
      const azureEnvPath = join(root, "azure-cli.env");
      // Pre-place a 0-byte registry file (the failure shape we observed).
      writeFileSync(registryPath, "", "utf8");
      writeFileSync(azureEnvPath, "DATACORE_AZURE_MCP_SERVER_NAME=datacore-test\n", "utf8");
      // Should not throw — empty file is treated like a missing one.
      writeAzureWorkerRegistry(registryPath, azureEnvPath);
      const payload = JSON.parse(readFileSync(registryPath, "utf8"));
      expect(payload.server_name).toBe("datacore-test");
      expect(Array.isArray(payload.workers)).toBe(true);
      expect(payload.workers.length).toBeGreaterThan(0);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("copies private registry and creates empty presence file", () => {
    const root = tempDir();
    try {
      const source = join(root, "source.json");
      const target = join(root, "nested", "target.json");
      const presence = join(root, "runtime", "worker-presence.json");
      writeFileSync(source, "{}\n", "utf8");
      copyPrivateFile(source, target);
      ensureWorkerPresence(presence);
      expect(readFileSync(target, "utf8")).toBe("{}\n");
      expect(JSON.parse(readFileSync(presence, "utf8")).contract).toBe("launcher_session_heartbeat_v1");
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("renders coordinator and gateway env files from templates", () => {
    const root = tempDir();
    try {
      const coordinatorTemplate = join(root, "coordinator.env.example");
      const gatewayTemplate = join(root, "gateway.env.example");
      const coordinatorOut = join(root, "coordinator.env");
      const gatewayOut = join(root, "gateway.env");
      writeFileSync(coordinatorTemplate, `DATACORE_COORDINATOR_AGENT_ID=\nDATACORE_RUNTIME_URL=${buildLocalDockerRuntimeUrl()}\nDATACORE_RUNTIME_BEARER_TOKEN=\nDATACORE_EXECUTOR_CONFIG_PATH=deploy/ai-team/executors.host-bridge.example.json\nDATACORE_HTTP_PORT=${DEFAULT_COORDINATOR_HTTP_PORT}\nWORKER_RUNTIME_URL=${buildLocalDockerRuntimeUrl()}\nWORKER_RUNTIME_TOKEN=\nDATACORE_WORKER_BRIDGE_URL=\nDATACORE_WORKER_BRIDGE_TOKEN=\nDATACORE_WORKER_PROJECT_WORKSPACES=\nDATACORE_COORDINATOR_PROJECT_SCOPE=*\n`, "utf8");
      writeFileSync(gatewayTemplate, `DATACORE_RUNTIME_URL=${buildLocalDockerRuntimeUrl()}\nDATACORE_RUNTIME_BEARER_TOKEN=\nDATACORE_GATEWAY_AGENT_ID=\nDATACORE_GATEWAY_POLICY_JSON=\nDATACORE_GATEWAY_PROVIDER_API_KEY=\nDATACORE_GATEWAY_PROVIDER_BASE_URL=${buildLocalDockerProviderBaseUrl()}/v1\nDATACORE_HTTP_PORT=${DEFAULT_GATEWAY_HTTP_PORT}\n`, "utf8");
      const projectWorkspaces = JSON.stringify({
        "daily-checkin-lifecycle-test": "/Users/test/Developer/daily-checkin",
        "datacore-platform": "/Users/test/Developer/datacore-platform",
      });
      renderCoordinatorEnv(coordinatorTemplate, coordinatorOut, "53123", "54110", "coord-token", "worker-token", "43196", "bridge-token", "coordinator@test", projectWorkspaces);
      renderGatewayEnv(gatewayTemplate, gatewayOut, "53123", "5210", "53111", "gateway-token", "provider-key", "gateway@test", "caller@test");
      expect(readFileSync(coordinatorOut, "utf8")).toContain("DATACORE_RUNTIME_BEARER_TOKEN=coord-token");
      expect(readFileSync(coordinatorOut, "utf8")).toContain("DATACORE_COORDINATOR_AGENT_ID=coordinator@test");
      expect(readFileSync(coordinatorOut, "utf8")).toContain("WORKER_RUNTIME_TOKEN=worker-token");
      expect(readFileSync(coordinatorOut, "utf8")).toContain("DATACORE_WORKER_BRIDGE_URL=http://host.docker.internal:43196");
      expect(readFileSync(coordinatorOut, "utf8")).toContain("DATACORE_WORKER_BRIDGE_TOKEN=bridge-token");
      expect(readFileSync(coordinatorOut, "utf8")).toContain("DATACORE_EXECUTOR_CONFIG_PATH=deploy/ai-team/executors.host-bridge.example.json");
      expect(readFileSync(coordinatorOut, "utf8")).toContain("DATACORE_COORDINATOR_PROJECT_SCOPE=*");
      // Regression: install-bug #3 — coordinator must see the same
      // project-to-workspace map as the bridge process or every dispatch
      // returns task_workspace_unconfigured before reaching the bridge.
      expect(readFileSync(coordinatorOut, "utf8")).toContain(`DATACORE_WORKER_PROJECT_WORKSPACES=${projectWorkspaces}`);
      expect(readFileSync(gatewayOut, "utf8")).toContain("DATACORE_GATEWAY_PROVIDER_API_KEY=provider-key");
      expect(readFileSync(gatewayOut, "utf8")).toContain("DATACORE_GATEWAY_AGENT_ID=gateway@test");
      expect(readFileSync(gatewayOut, "utf8")).toContain('"agents":["caller@test"]');
      expect(readFileSync(gatewayOut, "utf8")).toContain("DATACORE_HTTP_PORT=5210");
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("first install renders pure template output with no prior file to preserve", () => {
    // The degrade-cleanly case. The upgrade fix below overlays operator values
    // from an existing generated file; on a genuinely fresh install there is no
    // such file, and the output must be byte-identical to plain template
    // rendering. If this ever starts inventing values, first installs would
    // silently inherit state from nowhere.
    const root = tempDir();
    try {
      const coordinatorTemplate = join(root, "coordinator.env.example");
      const gatewayTemplate = join(root, "gateway.env.example");
      const coordinatorOut = join(root, "coordinator.env");
      const gatewayOut = join(root, "gateway.env");
      writeFileSync(coordinatorTemplate, `DATACORE_COORDINATOR_AGENT_ID=\nDATACORE_RUNTIME_URL=${buildLocalDockerRuntimeUrl()}\nDATACORE_RUNTIME_BEARER_TOKEN=\nDATACORE_HTTP_PORT=${DEFAULT_COORDINATOR_HTTP_PORT}\nWORKER_RUNTIME_URL=${buildLocalDockerRuntimeUrl()}\nWORKER_RUNTIME_TOKEN=\nDATACORE_WORKER_BRIDGE_URL=\nDATACORE_WORKER_BRIDGE_TOKEN=\nDATACORE_WORKER_PROJECT_WORKSPACES=\nDATACORE_POLL_INTERVAL_SECONDS=2\nDATACORE_REVIEW_AUTO_DISPATCHER_ENABLED=false\n`, "utf8");
      writeFileSync(gatewayTemplate, `DATACORE_RUNTIME_URL=${buildLocalDockerRuntimeUrl()}\nDATACORE_RUNTIME_BEARER_TOKEN=\nDATACORE_GATEWAY_AGENT_ID=\nDATACORE_GATEWAY_POLICY_JSON=\nDATACORE_GATEWAY_PROVIDER_API_KEY=\nDATACORE_GATEWAY_PROVIDER_BASE_URL=${buildLocalDockerProviderBaseUrl()}/v1\nDATACORE_HTTP_PORT=${DEFAULT_GATEWAY_HTTP_PORT}\nDATACORE_GATEWAY_PROVIDER_TIMEOUT_MS=5000\n`, "utf8");

      expect(existsSync(coordinatorOut)).toBe(false);
      expect(existsSync(gatewayOut)).toBe(false);

      renderCoordinatorEnv(coordinatorTemplate, coordinatorOut, "53123", "54110", "coord-token", "worker-token", "43196", "bridge-token", "coordinator@test", "{}");
      renderGatewayEnv(gatewayTemplate, gatewayOut, "53123", "5210", "53111", "gateway-token", "provider-key", "gateway@test", "caller@test");

      const coordinator = readFileSync(coordinatorOut, "utf8");
      const gateway = readFileSync(gatewayOut, "utf8");

      // Install-owned slots still get the new install's values.
      expect(coordinator).toContain("DATACORE_RUNTIME_BEARER_TOKEN=coord-token");
      expect(coordinator).toContain("DATACORE_HTTP_PORT=54110");
      expect(gateway).toContain("DATACORE_GATEWAY_AGENT_ID=gateway@test");

      // Template defaults are untouched, including the opt-in flag, which stays
      // off on a fresh install by design.
      expect(coordinator).toContain("DATACORE_REVIEW_AUTO_DISPATCHER_ENABLED=false");
      expect(coordinator).toContain("DATACORE_POLL_INTERVAL_SECONDS=2");
      expect(gateway).toContain("DATACORE_GATEWAY_PROVIDER_TIMEOUT_MS=5000");
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("upgrade preserves operator-tuned keys while install-owned keys and new template keys still land", () => {
    // The bug this fixes: update-datacore-local copies the prior
    // coordinator.env forward via PRESERVED_GENERATED_FILES, then install's
    // renderer overwrote it with pure template content, so
    // DATACORE_REVIEW_AUTO_DISPATCHER_ENABLED reverted to false on two
    // consecutive upgrades despite being on the preserved list.
    const root = tempDir();
    try {
      const coordinatorTemplate = join(root, "coordinator.env.example");
      const gatewayTemplate = join(root, "gateway.env.example");
      const coordinatorOut = join(root, "coordinator.env");
      const gatewayOut = join(root, "gateway.env");

      // New bundle template: gains DATACORE_TASK_SCAN_LIMIT, drops
      // DATACORE_RETIRED_KNOB that the prior install still carries.
      writeFileSync(coordinatorTemplate, `DATACORE_COORDINATOR_AGENT_ID=\nDATACORE_RUNTIME_URL=${buildLocalDockerRuntimeUrl()}\nDATACORE_RUNTIME_BEARER_TOKEN=\nDATACORE_HTTP_PORT=${DEFAULT_COORDINATOR_HTTP_PORT}\nWORKER_RUNTIME_URL=${buildLocalDockerRuntimeUrl()}\nWORKER_RUNTIME_TOKEN=\nDATACORE_WORKER_BRIDGE_URL=\nDATACORE_WORKER_BRIDGE_TOKEN=\nDATACORE_WORKER_PROJECT_WORKSPACES=\nDATACORE_POLL_INTERVAL_SECONDS=2\nDATACORE_TASK_SCAN_LIMIT=100\nDATACORE_REVIEW_AUTO_DISPATCHER_ENABLED=false\n`, "utf8");
      writeFileSync(gatewayTemplate, `DATACORE_RUNTIME_URL=${buildLocalDockerRuntimeUrl()}\nDATACORE_RUNTIME_BEARER_TOKEN=\nDATACORE_GATEWAY_AGENT_ID=\nDATACORE_GATEWAY_POLICY_JSON=\nDATACORE_GATEWAY_PROVIDER_API_KEY=\nDATACORE_GATEWAY_PROVIDER_BASE_URL=${buildLocalDockerProviderBaseUrl()}/v1\nDATACORE_HTTP_PORT=${DEFAULT_GATEWAY_HTTP_PORT}\nDATACORE_GATEWAY_PROVIDER_TIMEOUT_MS=5000\n`, "utf8");

      // Prior install, as PRESERVED_GENERATED_FILES would have copied it in:
      // operator turned the dispatcher on, retuned the poll interval, and is
      // carrying stale install-owned values plus a retired knob.
      writeFileSync(coordinatorOut, `DATACORE_COORDINATOR_AGENT_ID=stale@old\nDATACORE_RUNTIME_URL=http://runtime:1\nDATACORE_RUNTIME_BEARER_TOKEN=stale-token\nDATACORE_HTTP_PORT=1111\nWORKER_RUNTIME_URL=http://runtime:1\nWORKER_RUNTIME_TOKEN=stale-worker\nDATACORE_WORKER_BRIDGE_URL=http://host.docker.internal:1\nDATACORE_WORKER_BRIDGE_TOKEN=stale-bridge\nDATACORE_WORKER_PROJECT_WORKSPACES={"old":"/tmp/old"}\nDATACORE_POLL_INTERVAL_SECONDS=17\nDATACORE_REVIEW_AUTO_DISPATCHER_ENABLED=true\nDATACORE_RETIRED_KNOB=leftover\n`, "utf8");
      writeFileSync(gatewayOut, `DATACORE_RUNTIME_BEARER_TOKEN=stale-gateway\nDATACORE_GATEWAY_PROVIDER_TIMEOUT_MS=9000\n`, "utf8");

      const projectWorkspaces = JSON.stringify({ "datacore-platform": "/Users/test/Developer/datacore-platform" });
      renderCoordinatorEnv(coordinatorTemplate, coordinatorOut, "53123", "54110", "coord-token", "worker-token", "43196", "bridge-token", "coordinator@test", projectWorkspaces);
      renderGatewayEnv(gatewayTemplate, gatewayOut, "53123", "5210", "53111", "gateway-token", "provider-key", "gateway@test", "caller@test");

      const coordinator = readFileSync(coordinatorOut, "utf8");
      const gateway = readFileSync(gatewayOut, "utf8");

      // The actual regression: operator-tuned keys survive the upgrade.
      expect(coordinator).toContain("DATACORE_REVIEW_AUTO_DISPATCHER_ENABLED=true");
      expect(coordinator).toContain("DATACORE_POLL_INTERVAL_SECONDS=17");
      expect(gateway).toContain("DATACORE_GATEWAY_PROVIDER_TIMEOUT_MS=9000");

      // Install-owned keys must NOT be preserved: a stale token or port would be
      // a worse failure than a reset toggle.
      expect(coordinator).toContain("DATACORE_RUNTIME_BEARER_TOKEN=coord-token");
      expect(coordinator).toContain("DATACORE_COORDINATOR_AGENT_ID=coordinator@test");
      expect(coordinator).toContain("DATACORE_HTTP_PORT=54110");
      expect(coordinator).toContain("WORKER_RUNTIME_TOKEN=worker-token");
      expect(coordinator).toContain("DATACORE_WORKER_BRIDGE_TOKEN=bridge-token");
      expect(coordinator).toContain(`DATACORE_WORKER_PROJECT_WORKSPACES=${projectWorkspaces}`);
      expect(coordinator).not.toContain("stale");
      expect(gateway).toContain("DATACORE_RUNTIME_BEARER_TOKEN=gateway-token");
      expect(gateway).not.toContain("stale-gateway");

      // New template keys still arrive, which a whole-file copy would have blocked.
      expect(coordinator).toContain("DATACORE_TASK_SCAN_LIMIT=100");

      // Keys the new template dropped stay dropped rather than being resurrected.
      expect(coordinator).not.toContain("DATACORE_RETIRED_KNOB");
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("upserts caller token in env file", () => {
    const root = tempDir();
    try {
      const envPath = join(root, ".env");
      writeFileSync(envPath, "A=1\nGATEWAY_CALLER_TOKEN=old\n", "utf8");
      upsertEnvValue(envPath, "GATEWAY_CALLER_TOKEN", "new");
      expect(readFileSync(envPath, "utf8")).toContain("GATEWAY_CALLER_TOKEN=new");
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("inheritOperatorState copies operator state but skips bundle-owned and placeholder values", () => {
    const dir = tempDir();
    try {
      const bundleEnvPath = join(dir, "bundle.env");
      const priorEnvPath = join(dir, "prior.env");

      // Bundle .env: just-created from template, bundle-owned fields at
      // the new version, but placeholder/empty operator fields.
      writeFileSync(
        bundleEnvPath,
        [
          "DATACORE_LOCAL_EDITION_VERSION=0.2.0",
          "DATACORE_RUNTIME_IMAGE=datacore-local-runtime:0.2.0",
          "POSTGRES_PASSWORD=change-me-generate-a-password",
          "DATACORE_HTTP_API_KEY=change-me-generate-a-secret",
          "DATACORE_WORKER_BRIDGE_TOKEN=change-me-generate-a-secret",
          "PROVIDER_STUB_API_KEY=change-me-generate-a-secret",
          "DATACORE_COORDINATOR_AGENT_ID=",
          "DATACORE_HOME=",
          "DATACORE_DATABASE_URL=postgres://datacore:change-me-generate-a-password@postgres:5432/datacore",
          "",
        ].join("\n"),
        "utf8",
      );

      // Prior .env: previous install's real operator state + its own
      // (older) bundle-owned fields that must NOT be inherited.
      writeFileSync(
        priorEnvPath,
        [
          "DATACORE_LOCAL_EDITION_VERSION=0.1.9",
          "DATACORE_RUNTIME_IMAGE=datacore-local-runtime:0.1.9",
          "POSTGRES_PASSWORD=real-postgres-password-from-prior-install",
          "DATACORE_HTTP_API_KEY=real-api-key-from-prior-install",
          "DATACORE_WORKER_BRIDGE_TOKEN=real-bridge-token-from-prior-install",
          "DATACORE_COORDINATOR_AGENT_ID=coordinator-main",
          "DATACORE_HOME=/home/operator/.datacore-local",
          "DATACORE_DATABASE_URL=postgres://datacore:real-postgres-password-from-prior-install@postgres:5432/datacore",
          // Placeholder in prior env must NOT propagate.
          "PROVIDER_STUB_API_KEY=change-me-generate-a-secret",
          // Empty values in prior env must be ignored.
          "DATACORE_GATEWAY_CALLER_AGENT_ID=",
          "",
        ].join("\n"),
        "utf8",
      );

      const result = inheritOperatorState(bundleEnvPath, priorEnvPath);

      // Real operator values are inherited.
      expect(result.inherited).toContain("POSTGRES_PASSWORD");
      expect(result.inherited).toContain("DATACORE_HTTP_API_KEY");
      expect(result.inherited).toContain("DATACORE_WORKER_BRIDGE_TOKEN");
      expect(result.inherited).toContain("DATACORE_COORDINATOR_AGENT_ID");
      expect(result.inherited).toContain("DATACORE_HOME");

      // Bundle-owned must NOT be inherited.
      expect(result.inherited).not.toContain("DATACORE_LOCAL_EDITION_VERSION");
      expect(result.inherited).not.toContain("DATACORE_RUNTIME_IMAGE");

      // Derived must NOT be inherited.
      expect(result.inherited).not.toContain("DATACORE_DATABASE_URL");

      // Placeholders must NOT be inherited.
      expect(result.inherited).not.toContain("PROVIDER_STUB_API_KEY");

      // Empty values must NOT be inherited.
      expect(result.inherited).not.toContain("DATACORE_GATEWAY_CALLER_AGENT_ID");

      // Field-level correctness in the merged file.
      const merged = readFileSync(bundleEnvPath, "utf8");
      expect(merged).toContain("POSTGRES_PASSWORD=real-postgres-password-from-prior-install");
      expect(merged).toContain("DATACORE_HTTP_API_KEY=real-api-key-from-prior-install");
      expect(merged).toContain("DATACORE_COORDINATOR_AGENT_ID=coordinator-main");
      // Bundle-owned stay at the new version, not inherited from prior.
      expect(merged).toContain("DATACORE_LOCAL_EDITION_VERSION=0.2.0");
      expect(merged).toContain("DATACORE_RUNTIME_IMAGE=datacore-local-runtime:0.2.0");
      // Placeholders for fields the prior didn't have real values for stay
      // as placeholders (ensureLocalEnv will replace them when it runs next).
      expect(merged).toContain("PROVIDER_STUB_API_KEY=change-me-generate-a-secret");
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("inheritOperatorState is a no-op when prior env does not exist", () => {
    const dir = tempDir();
    try {
      const bundleEnvPath = join(dir, "bundle.env");
      writeFileSync(bundleEnvPath, "POSTGRES_PASSWORD=change-me-generate-a-password\n", "utf8");
      const result = inheritOperatorState(bundleEnvPath, join(dir, "does-not-exist.env"));
      expect(result.inherited).toEqual([]);
      expect(result.priorPath).toBeNull();
      expect(readFileSync(bundleEnvPath, "utf8")).toContain("POSTGRES_PASSWORD=change-me-generate-a-password");
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});

describe("inheritOperatorStateFiles (P1-7 follow-up — operator-modified top-level files)", () => {
  test("happy path: copies pricing-per-model.json from prior install when new install lacks it", () => {
    // Mirrors the real 0.1.59 → 0.1.60 upgrade shape: prior install
    // dir has pricing-per-model.json, new install dir has only the
    // .example.json template. Without this function, cost-middleware
    // crashes at startup because DATACORE_PRICING_TABLE_PATH points
    // at <install-dir>/pricing-per-model.json.
    const root = tempDir();
    const prior = join(root, "datacore-local-edition-0.1.59");
    const next = join(root, "datacore-local-edition-0.1.60");
    mkdirSync(prior, { recursive: true });
    mkdirSync(next, { recursive: true });
    try {
      const priorPricing = join(prior, "pricing-per-model.json");
      writeFileSync(priorPricing, '{"version":"operator-customized","currency":"USD","models":{}}', "utf8");
      // Bundle ships only the .example variant in the new install.
      writeFileSync(join(next, "pricing-per-model.example.json"), '{"version":"template"}', "utf8");
      const result = inheritOperatorStateFiles(next, prior);
      expect(result.inherited).toEqual(["pricing-per-model.json"]);
      expect(existsSync(join(next, "pricing-per-model.json"))).toBe(true);
      const copied = readFileSync(join(next, "pricing-per-model.json"), "utf8");
      expect(copied).toContain("operator-customized");
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("non-destructive: does NOT overwrite when the new install already has the file", () => {
    // Defensive guard against silently clobbering an operator who
    // hand-populated pricing-per-model.json in the new install before
    // running install-datacore-local.sh (or who is re-running install
    // for any reason). The "prior wins" semantics from
    // inheritOperatorState's value-merging logic does not apply here
    // — for whole-file inheritance, "newer wins" is safer.
    const root = tempDir();
    const prior = join(root, "datacore-local-edition-0.1.59");
    const next = join(root, "datacore-local-edition-0.1.60");
    mkdirSync(prior, { recursive: true });
    mkdirSync(next, { recursive: true });
    try {
      writeFileSync(join(prior, "pricing-per-model.json"), '{"v":"prior"}', "utf8");
      writeFileSync(join(next, "pricing-per-model.json"), '{"v":"new"}', "utf8");
      const result = inheritOperatorStateFiles(next, prior);
      expect(result.inherited).toEqual([]); // nothing inherited, file already present
      expect(readFileSync(join(next, "pricing-per-model.json"), "utf8")).toBe('{"v":"new"}');
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("clean first install: returns empty when prior install dir does not exist", () => {
    // Operator is installing for the first time on this machine.
    // No prior install dir exists. Function should no-op silently.
    const root = tempDir();
    const next = join(root, "datacore-local-edition-0.1.60");
    mkdirSync(next, { recursive: true });
    try {
      const priorThatDoesntExist = join(root, "datacore-local-edition-DOES-NOT-EXIST");
      const result = inheritOperatorStateFiles(next, priorThatDoesntExist);
      expect(result.inherited).toEqual([]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("prior install exists but operator never customized: returns empty", () => {
    // Operator never created pricing-per-model.json in the prior
    // install (no DATACORE_PRICING_TABLE_PATH configured, or pointing
    // elsewhere). Function should skip silently — nothing to inherit.
    const root = tempDir();
    const prior = join(root, "datacore-local-edition-0.1.59");
    const next = join(root, "datacore-local-edition-0.1.60");
    mkdirSync(prior, { recursive: true });
    mkdirSync(next, { recursive: true });
    try {
      const result = inheritOperatorStateFiles(next, prior);
      expect(result.inherited).toEqual([]);
      expect(existsSync(join(next, "pricing-per-model.json"))).toBe(false);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

});
