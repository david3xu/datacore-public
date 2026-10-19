import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findFrontDoorCredentialRoleSpec } from "@datacore/operator-diagnostics/basic-local-entry";
import { parseOptions } from "./args";

const envKeys = [
  "DATACORE_RUNTIME_MCP_URL",
  "DATACORE_TOKEN",
  "DATACORE_CLIENT_TOKEN_ENV_FILE",
  "DATACORE_HOME",
] as const;

const originalEnv = new Map<string, string | undefined>();
for (const key of envKeys) {
  originalEnv.set(key, process.env[key]);
}

afterEach(() => {
  for (const [key, value] of originalEnv.entries()) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("dispatch-preflight proof args", () => {
  test("keeps dispatch-preflight module export surfaces explicit and stable", async () => {
    const proof = await import("./proof.ts");
    expect(Object.keys(proof).sort()).toEqual(["main"]);

    const args = await import("./args.ts");
    expect(Object.keys(args).sort()).toEqual(["parseOptions"]);

    const commandDispatch = await import("./command-dispatch.ts");
    expect(Object.keys(commandDispatch).sort()).toEqual(["dispatchCommand"]);

    const runCommand = await import("./run-command.ts");
    expect(Object.keys(runCommand).sort()).toEqual(["handleRunCommand"]);

    const runProof = await import("./run-proof.ts");
    expect(Object.keys(runProof).sort()).toEqual(["runProof"]);

    const preflight = await import("./preflight.ts");
    expect(Object.keys(preflight).sort()).toEqual([
      "assertBlockedShape",
      "assertOkShape",
      "createTaskAssignedTo",
      "failTask",
      "wakeAndCapturePreflight",
    ]);

    const projection = await import("./projection.ts");
    expect(Object.keys(projection).sort()).toEqual(["assertProjectionFileExists"]);

    const statusCli = await import("./status-cli.ts");
    expect(Object.keys(statusCli).sort()).toEqual(["assertCliMatches", "runCliJson"]);
  });
});

describe("dispatch-preflight parseOptions credential paths", () => {
  let workDir = "";

  beforeEach(() => {
    workDir = mkdtempSync(join(tmpdir(), "dispatch-preflight-args-test-"));
  });

  afterEach(() => {
    delete process.env.DATACORE_RUNTIME_MCP_URL;
    delete process.env.DATACORE_TOKEN;
    delete process.env.DATACORE_HOME;
    delete process.env.DATACORE_PROOF_PROJECT;
    rmSync(workDir, { recursive: true, force: true });
  });

  test("direct-credential path: --token + --source explicit", () => {
    const options = parseOptions([
      "--runtime-url", "http://127.0.0.1:8080/mcp",
      "--token", "token-1",
      "--source", "test-desktop-agent",
      "--datacore-home", "/tmp/datacore",
      "--status-script", "deploy/local-edition/support/datacore-status.ts",
      "--project", "test-project",
      "--matching-assigned-to", "codex@azure-gpt-5.4",
      "--non-matching-assigned-to", "ghost-agent-x",
    ]);

    expect(options.runtimeUrl).toBe("http://127.0.0.1:8080/mcp");
    expect(options.token).toBe("token-1");
    expect(options.source).toBe("test-desktop-agent");
    expect(options.datacoreHome).toBe("/tmp/datacore");
    expect(options.statusScriptPath).toBe("deploy/local-edition/support/datacore-status.ts");
    expect(options.project).toBe("test-project");
    expect(options.matchingAssignedTo).toBe("codex@azure-gpt-5.4");
    expect(options.nonMatchingAssignedTo).toBe("ghost-agent-x");
  });

  test("direct-credential path: env fallbacks for runtime-url, token, and datacore-home work when paired with explicit --source and --status-script", () => {
    process.env.DATACORE_RUNTIME_MCP_URL = "http://127.0.0.1:7001/mcp";
    process.env.DATACORE_TOKEN = "env-token";
    process.env.DATACORE_HOME = "/var/lib/datacore";
    process.env.DATACORE_PROOF_PROJECT = "env-selected-project";

    const options = parseOptions([
      "--source", "test-desktop-agent",
      "--status-script", "deploy/local-edition/support/datacore-status.ts",
    ]);

    expect(options.runtimeUrl).toBe("http://127.0.0.1:7001/mcp");
    expect(options.token).toBe("env-token");
    expect(options.source).toBe("test-desktop-agent");
    expect(options.datacoreHome).toBe("/var/lib/datacore");
    expect(options.project).toBe("env-selected-project");
  });

  test("direct-credential path: --token without --source throws", () => {
    expect(() =>
      parseOptions([
        "--runtime-url", "http://127.0.0.1:8080/mcp",
        "--token", "token-1",
        "--datacore-home", "/tmp/datacore",
        "--status-script", "deploy/local-edition/support/datacore-status.ts",
        "--project", "operator-project",
      ]),
    ).toThrow(/--source <agent-id> is required when using --token/);
  });

  test("project must be explicit when --project and DATACORE_PROOF_PROJECT are absent", () => {
    expect(() =>
      parseOptions([
        "--runtime-url", "http://127.0.0.1:8080/mcp",
        "--token", "token-1",
        "--source", "test-desktop-agent",
        "--datacore-home", "/tmp/datacore",
        "--status-script", "deploy/local-edition/support/datacore-status.ts",
      ]),
    ).toThrow(/--project or DATACORE_PROOF_PROJECT is required/);
  });

  test("missing credentials entirely throws with both-paths remediation", () => {
    expect(() =>
      parseOptions([
        "--runtime-url", "http://127.0.0.1:8080/mcp",
        "--datacore-home", "/tmp/datacore",
        "--status-script", "deploy/local-edition/support/datacore-status.ts",
        "--project", "operator-project",
      ]),
    ).toThrow(/--role <role>.*--token-env-file.*--token <token>.*--source <agent-id>/s);
  });

  test("role-based path: discovers token + source from a token env file", () => {
    const desktopSpec = findFrontDoorCredentialRoleSpec("desktop");
    const tokenEnvPath = join(workDir, "client-tokens.env");
    writeFileSync(
      tokenEnvPath,
      [
        `${desktopSpec.tokenEnvVar}=desktop-token-value`,
        `${desktopSpec.agentIdEnvVar}=test-desktop-agent-id`,
        "",
      ].join("\n"),
      "utf8",
    );

    const options = parseOptions([
      "--runtime-url", "http://127.0.0.1:8080/mcp",
      "--role", "desktop",
      "--token-env-file", tokenEnvPath,
      "--datacore-home", "/tmp/datacore",
      "--status-script", "deploy/local-edition/support/datacore-status.ts",
      "--project", "operator-project",
    ]);

    expect(options.token).toBe("desktop-token-value");
    expect(options.source).toBe("test-desktop-agent-id");
  });

  test("role-based path: missing --token-env-file throws", () => {
    expect(() =>
      parseOptions([
        "--runtime-url", "http://127.0.0.1:8080/mcp",
        "--role", "desktop",
        "--datacore-home", "/tmp/datacore",
        "--status-script", "deploy/local-edition/support/datacore-status.ts",
        "--project", "operator-project",
      ]),
    ).toThrow(/--role <role> requires --token-env-file/);
  });

  test("mixing role and direct-credential paths throws", () => {
    expect(() =>
      parseOptions([
        "--runtime-url", "http://127.0.0.1:8080/mcp",
        "--role", "desktop",
        "--token", "token-1",
        "--source", "test-desktop-agent",
        "--token-env-file", join(workDir, "irrelevant.env"),
        "--datacore-home", "/tmp/datacore",
        "--status-script", "deploy/local-edition/support/datacore-status.ts",
        "--project", "operator-project",
      ]),
    ).toThrow(/--role is incompatible with --token or --source/);
  });

  test("--datacore-home is required and missing throws", () => {
    expect(() =>
      parseOptions([
        "--runtime-url", "http://127.0.0.1:8080/mcp",
        "--token", "t",
        "--source", "s",
        "--status-script", "deploy/local-edition/support/datacore-status.ts",
        "--project", "operator-project",
      ]),
    ).toThrow(/--datacore-home or DATACORE_HOME is required/);
  });

  test("--status-script is required and missing throws", () => {
    expect(() =>
      parseOptions([
        "--runtime-url", "http://127.0.0.1:8080/mcp",
        "--token", "t",
        "--source", "s",
        "--datacore-home", "/tmp/datacore",
        "--project", "operator-project",
      ]),
    ).toThrow(/--status-script is required/);
  });
});
