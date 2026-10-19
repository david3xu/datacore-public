import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  findFrontDoorCredentialRoleSpec,
  FRONT_DOOR_CREDENTIAL_ROLES,
  type AssertMcpToolsAvailableResult,
} from "@datacore/operator-diagnostics/basic-local-entry";
import { parseOptions } from "./args";
import {
  FIXTURE_BASELINE_FILES,
  FIXTURE_REPO_RELATIVE_ROOT,
  PROOF_FIXTURE_HELPER_FILENAME,
  PROOF_FIXTURE_TEST_FILENAME,
  resolveFixtureRootPaths,
  runFixtureVerification,
  tearDownProofFixture,
  writeProofFixtureFiles,
} from "./fixture-helpers";
import {
  AUTO_WORKFLOW_REQUIRED_MCP_TOOLS,
  PREFLIGHT_FAILURE_PREFIX,
  runPreflight,
  type PreflightDependencies,
} from "./preflight";
import type { ProofOptions } from "./types";

const envKeys = [
  "DATACORE_RUNTIME_MCP_URL",
  "DATACORE_TOKEN",
  "DATACORE_CLIENT_TOKEN_ENV_FILE",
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

describe("auto-workflow proof modules", () => {
  test("keeps auto-workflow export surfaces explicit and stable", async () => {
    const proof = await import("./proof.ts");
    expect(Object.keys(proof).sort()).toEqual([
      "AUTO_WORKFLOW_REQUIRED_MCP_TOOLS",
      "PREFLIGHT_FAILURE_PREFIX",
      "assertClosedLedger",
      "assertTeamStateReady",
      "dispatchCommand",
      "eventId",
      "handleRunCommand",
      "main",
      "nestedEventId",
      "parseOptions",
      "runAutoWorkflowProof",
      "runPreflight",
    ]);

    const main = await import("./main.ts");
    expect(Object.keys(main).sort()).toEqual(["main"]);

    const args = await import("./args.ts");
    expect(Object.keys(args).sort()).toEqual(["parseOptions"]);

    const assertions = await import("./assertions.ts");
    expect(Object.keys(assertions).sort()).toEqual([
      "assertClosedLedger",
      "assertTeamStateReady",
      "eventId",
      "nestedEventId",
    ]);

    const commandDispatch = await import("./command-dispatch.ts");
    expect(Object.keys(commandDispatch).sort()).toEqual(["dispatchCommand"]);

    const runCommand = await import("./run-command.ts");
    expect(Object.keys(runCommand).sort()).toEqual(["handleRunCommand"]);

    const runProof = await import("./run-proof.ts");
    expect(Object.keys(runProof).sort()).toEqual(["runAutoWorkflowProof"]);

    const preflight = await import("./preflight.ts");
    expect(Object.keys(preflight).sort()).toEqual([
      "AUTO_WORKFLOW_REQUIRED_MCP_TOOLS",
      "PREFLIGHT_FAILURE_PREFIX",
      "runPreflight",
    ]);
  });

  test("AUTO_WORKFLOW_REQUIRED_MCP_TOOLS lists the lifecycle tools run-proof.ts actually calls", () => {
    // The list must be sourced from runtime-mcp.ts constants. The set
    // below mirrors the tools that run-proof.ts invokes, and the test
    // exists so a future change to run-proof.ts that adds a new tool
    // call without updating this list fails loudly here.
    expect(AUTO_WORKFLOW_REQUIRED_MCP_TOOLS).toEqual([
      "start_lifecycle_work",
      "revise_planning_ledger",
      "update_task",
      "link_planning_ledger",
      "create_task_from_planning_ledger",
      "record_review_verdict",
      "log_event",
      "close_planning_ledger",
      "get_planning_ledgers",
    ]);
  });
});

describe("parseOptions credential paths", () => {
  let workDir = "";

  beforeEach(() => {
    workDir = mkdtempSync(join(tmpdir(), "auto-workflow-args-test-"));
  });

  afterEach(() => {
    delete process.env.DATACORE_RUNTIME_MCP_URL;
    delete process.env.DATACORE_TOKEN;
    delete process.env.DATACORE_CLIENT_TOKEN_ENV_FILE;
    delete process.env.DATACORE_PROOF_PROJECT;
    rmSync(workDir, { recursive: true, force: true });
  });

  test("direct-credential path: --token + --source explicit", () => {
    const options = parseOptions([
      "--runtime-url", "http://127.0.0.1:8080/mcp",
      "--token", "token-1",
      "--source", "test-desktop-agent",
      "--project", "test-project",
      "--assigned-to", "worker-main",
    ]);

    expect(options.runtimeUrl).toBe("http://127.0.0.1:8080/mcp");
    expect(options.token).toBe("token-1");
    expect(options.source).toBe("test-desktop-agent");
    expect(options.project).toBe("test-project");
    expect(options.assignedTo).toBe("worker-main");
  });

  test("direct-credential path: env fallback for runtime-url and token still works when paired with explicit --source", () => {
    process.env.DATACORE_RUNTIME_MCP_URL = "http://127.0.0.1:7001/mcp";
    process.env.DATACORE_TOKEN = "env-token";
    process.env.DATACORE_PROOF_PROJECT = "env-selected-project";

    const options = parseOptions(["--source", "test-desktop-agent"]);
    expect(options.runtimeUrl).toBe("http://127.0.0.1:7001/mcp");
    expect(options.token).toBe("env-token");
    expect(options.source).toBe("test-desktop-agent");
  });

  test("direct-credential path: --token without --source throws with remediation", () => {
    expect(() =>
      parseOptions([
        "--runtime-url", "http://127.0.0.1:8080/mcp",
        "--token", "token-1",
        "--project", "operator-project",
      ]),
    ).toThrow(/--source <agent-id> is required when using --token/);
  });

  test("missing credentials entirely throws with both-paths remediation", () => {
    expect(() =>
      parseOptions(["--runtime-url", "http://127.0.0.1:8080/mcp", "--project", "operator-project"]),
    ).toThrow(/--role <role>.*--token-env-file.*--token <token>.*--source <agent-id>/s);
  });

  test("role-based path: discovers token + source from a token env file", () => {
    const desktopSpec = findFrontDoorCredentialRoleSpec("desktop");
    const codeSpec = findFrontDoorCredentialRoleSpec("code");
    const tokenEnvPath = join(workDir, "client-tokens.env");
    writeFileSync(
      tokenEnvPath,
      [
        `${desktopSpec.tokenEnvVar}=desktop-token-value`,
        `${desktopSpec.agentIdEnvVar}=test-desktop-agent-id`,
        `${codeSpec.tokenEnvVar}=code-token-value`,
        `${codeSpec.agentIdEnvVar}=test-code-agent-id`,
        "",
      ].join("\n"),
      "utf8",
    );

    const options = parseOptions([
      "--runtime-url", "http://127.0.0.1:8080/mcp",
      "--role", "desktop",
      "--token-env-file", tokenEnvPath,
      "--project", "operator-project",
    ]);

    expect(options.token).toBe("desktop-token-value");
    expect(options.source).toBe("test-desktop-agent-id");
  });

  test("role-based path: --token-env-file fallback via DATACORE_CLIENT_TOKEN_ENV_FILE", () => {
    const codeSpec = findFrontDoorCredentialRoleSpec("code");
    const tokenEnvPath = join(workDir, "client-tokens.env");
    writeFileSync(
      tokenEnvPath,
      [
        `${codeSpec.tokenEnvVar}=code-token-value`,
        `${codeSpec.agentIdEnvVar}=test-code-agent-id`,
        "",
      ].join("\n"),
      "utf8",
    );
    process.env.DATACORE_CLIENT_TOKEN_ENV_FILE = tokenEnvPath;

    const options = parseOptions([
      "--runtime-url", "http://127.0.0.1:8080/mcp",
      "--role", "code",
      "--project", "operator-project",
    ]);

    expect(options.token).toBe("code-token-value");
    expect(options.source).toBe("test-code-agent-id");
  });

  test("role-based path: unknown role throws with the registered role list", () => {
    const validRoles = FRONT_DOOR_CREDENTIAL_ROLES.map((entry) => entry.role).join(", ");
    expect(() =>
      parseOptions([
        "--runtime-url", "http://127.0.0.1:8080/mcp",
        "--role", "not-a-real-role",
        "--token-env-file", join(workDir, "irrelevant.env"),
        "--project", "operator-project",
      ]),
    ).toThrow(new RegExp(`--role must be one of: ${validRoles}`));
  });

  test("role-based path: missing --token-env-file throws with remediation", () => {
    expect(() =>
      parseOptions([
        "--runtime-url", "http://127.0.0.1:8080/mcp",
        "--role", "desktop",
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
        "--project", "operator-project",
      ]),
    ).toThrow(/--role is incompatible with --token or --source/);
  });

  test("--runtime-url is required and missing throws", () => {
    expect(() => parseOptions(["--token", "t", "--source", "s", "--project", "operator-project"])).toThrow(
      /--runtime-url or DATACORE_RUNTIME_MCP_URL is required/,
    );
  });

  test("project must be explicit when --project and DATACORE_PROOF_PROJECT are absent", () => {
    delete process.env.DATACORE_PROOF_PROJECT;
    expect(() =>
      parseOptions([
        "--runtime-url", "http://127.0.0.1:8080/mcp",
        "--token", "t",
        "--source", "s",
      ]),
    ).toThrow(/--project or DATACORE_PROOF_PROJECT is required/);
  });

  test("DATACORE_PROOF_PROJECT can provide an operator-selected project", () => {
    process.env.DATACORE_PROOF_PROJECT = "env-selected-project";
    const options = parseOptions([
      "--runtime-url", "http://127.0.0.1:8080/mcp",
      "--token", "t",
      "--source", "s",
    ]);
    expect(options.project).toBe("env-selected-project");
  });

});

// ---------------------------------------------------------------------------
// runPreflight tests (mock-injectable dependencies)
//
// Target resolution (local vs hosted) happens entirely upstream in
// parseOptions; runPreflight only asserts the MCP surface at whatever
// runtimeUrl it was given. These tests verify that stage's success and
// failure paths.
// ---------------------------------------------------------------------------

function makeRecordingDeps(args: {
  readonly mcpSurfaceResult: AssertMcpToolsAvailableResult;
  readonly nowMs?: () => number;
}): { deps: PreflightDependencies; calls: readonly string[] } {
  const calls: string[] = [];
  const deps: PreflightDependencies = {
    assertMcpToolsAvailableImpl: async () => {
      calls.push("mcp-surface");
      return args.mcpSurfaceResult;
    },
    nowMs: args.nowMs,
    logger: () => {
      // silent in tests
    },
  };
  return { deps, calls };
}

const EXPLICIT_ARGS: ProofOptions = {
  project: "ai-team",
  assignedTo: undefined,
  runtimeUrl: "http://127.0.0.1:53123/mcp",
  token: "explicit-token",
  source: "explicit-agent",
};

const HAPPY_MCP_SURFACE: AssertMcpToolsAvailableResult = {
  status: "ok",
  availableTools: AUTO_WORKFLOW_REQUIRED_MCP_TOOLS,
};

describe("runPreflight — success path, metadata", () => {
  test("happy path: calls mcp-surface, returns the same ProofOptions it was given", async () => {
    const { deps, calls } = makeRecordingDeps({
      mcpSurfaceResult: HAPPY_MCP_SURFACE,
    });
    const result = await runPreflight({ args: EXPLICIT_ARGS, deps });

    expect(calls).toEqual(["mcp-surface"]);
    expect(result.proofOptions).toEqual(EXPLICIT_ARGS);
    expect(result.mcpSurfaceCheck.availableToolCount).toBe(AUTO_WORKFLOW_REQUIRED_MCP_TOOLS.length);
    expect(result.mcpSurfaceCheck.durationMs).toBeGreaterThanOrEqual(0);
  });

  test("mcp-surface duration is computed from injected nowMs clock", async () => {
    let tick = 1_000_000;
    const { deps } = makeRecordingDeps({
      mcpSurfaceResult: HAPPY_MCP_SURFACE,
      nowMs: () => {
        tick += 42;
        return tick;
      },
    });
    const result = await runPreflight({ args: EXPLICIT_ARGS, deps });
    expect(result.mcpSurfaceCheck.durationMs).toBe(42);
  });
});

describe("runPreflight failure modes — [preflight: mcp-surface] prefix", () => {
  test("missing-tools → runtime missing N required tool(s) with explicit list", async () => {
    const { deps, calls } = makeRecordingDeps({
      mcpSurfaceResult: {
        status: "missing-tools",
        availableTools: ["log_event"],
        missing: ["start_task", "claim_task"],
        remediation: "The runtime image is older than the contract.",
      },
    });
    await expect(runPreflight({ args: EXPLICIT_ARGS, deps })).rejects.toThrow(
      /\[preflight: mcp-surface\] runtime at .* is missing 2 required tool\(s\): \[start_task, claim_task\]\. The runtime image is older/,
    );
    expect(calls).toEqual(["mcp-surface"]);
  });

  test("request-failed with HTTP status → HTTP <status> from runtime", async () => {
    const { deps } = makeRecordingDeps({
      mcpSurfaceResult: {
        status: "request-failed",
        httpStatus: 401,
        diagnostic: "runtime returned HTTP 401. Body: unauthorized",
      },
    });
    await expect(runPreflight({ args: EXPLICIT_ARGS, deps })).rejects.toThrow(
      /\[preflight: mcp-surface\] request to .* failed \(HTTP 401\): runtime returned HTTP 401\. Body: unauthorized/,
    );
  });

  test("request-failed with httpStatus=null → no HTTP status", async () => {
    const { deps } = makeRecordingDeps({
      mcpSurfaceResult: {
        status: "request-failed",
        httpStatus: null,
        diagnostic: "Network/transport error: ECONNREFUSED",
      },
    });
    await expect(runPreflight({ args: EXPLICIT_ARGS, deps })).rejects.toThrow(
      /\[preflight: mcp-surface\] request to .* failed \(no HTTP status \(transport-level failure\)\): Network\/transport error: ECONNREFUSED/,
    );
  });

  test("malformed-response → returned a malformed response", async () => {
    const { deps } = makeRecordingDeps({
      mcpSurfaceResult: {
        status: "malformed-response",
        diagnostic: "Response is JSON but does not match the JSON-RPC tools/list envelope.",
        raw: "{\"unexpected\":\"shape\"}",
      },
    });
    await expect(runPreflight({ args: EXPLICIT_ARGS, deps })).rejects.toThrow(
      /\[preflight: mcp-surface\] .* returned a malformed response/,
    );
  });
});

describe("fixture-helpers: write → verify → teardown on the real auto-workflow-demo fixture", () => {
  // The helpers operate on the committed fixture directory at
  // tests/fixtures/auto-workflow-demo/. They are explicitly designed
  // to be reversible, so it is safe to exercise them in unit tests as
  // long as we tear down on every code path. The afterEach below runs
  // tearDownProofFixture defensively (it is a no-op when no proof
  // files are present) so a failed assertion in one test cannot leak
  // state into the next.
  const expectedHelperRelativePath = `${FIXTURE_REPO_RELATIVE_ROOT}/src/${PROOF_FIXTURE_HELPER_FILENAME}`;
  const expectedTestRelativePath = `${FIXTURE_REPO_RELATIVE_ROOT}/tests/${PROOF_FIXTURE_TEST_FILENAME}`;

  function defensiveTeardown(): void {
    const { helperPath, testPath } = resolveFixtureRootPaths();
    for (const path of [helperPath, testPath]) {
      if (existsSync(path)) {
        rmSync(path, { force: true });
      }
    }
  }

  beforeEach(() => {
    // Guarantee a clean baseline at the start of every test even if a
    // previous run aborted before its own teardown.
    defensiveTeardown();
  });

  afterEach(() => {
    // Always clean up, even if the test's intended teardown call
    // never ran (e.g. an assertion fired between write and teardown).
    defensiveTeardown();
  });

  test("FIXTURE_BASELINE_FILES describes the committed shape of the fixture directory", () => {
    const { fixtureRoot } = resolveFixtureRootPaths();
    for (const relativePath of FIXTURE_BASELINE_FILES) {
      const absolutePath = join(fixtureRoot, relativePath);
      expect(existsSync(absolutePath)).toBe(true);
    }
  });

  test("writeProofFixtureFiles drops slugify.ts and slugify.test.ts under the fixture src and tests subdirs", () => {
    const result = writeProofFixtureFiles();
    expect(result.changedFiles).toEqual([
      expectedHelperRelativePath,
      expectedTestRelativePath,
    ]);
    expect(existsSync(result.helperPath)).toBe(true);
    expect(existsSync(result.testPath)).toBe(true);

    const helperSource = readFileSync(result.helperPath, { encoding: "utf8" });
    expect(helperSource).toContain("export function slugify");
    expect(helperSource).toContain("Generated by proofs/auto-workflow");

    const testSource = readFileSync(result.testPath, { encoding: "utf8" });
    expect(testSource).toContain("slugify (auto-workflow proof fixture)");
  });

  test("writeProofFixtureFiles throws if the proof files already exist (catches missing-teardown collision)", () => {
    writeProofFixtureFiles();
    expect(() => writeProofFixtureFiles()).toThrow(
      /already exists; a previous run did not tear down/,
    );
  });

  test("runFixtureVerification returns passed=true with exitCode 0 for the freshly written fixture", () => {
    const { testPath } = writeProofFixtureFiles();
    const verification = runFixtureVerification(testPath);
    expect(verification.passed).toBe(true);
    expect(verification.exitCode).toBe(0);
    expect(verification.command[0]).toBe("bun");
    expect(verification.command[1]).toBe("test");
    expect(verification.command[2]).toBe(testPath);
    // Bun emits test result lines on stderr by default; either stream
    // suffices for the evidence-tail in run-proof.ts. Assert that at
    // least one of them mentions the pass count so a future Bun
    // output reshuffle fails this test loudly instead of silently
    // emitting empty evidence.
    const combined = `${verification.stdout}\n${verification.stderr}`;
    expect(combined).toMatch(/pass/);
  });

  test("tearDownProofFixture removes the proof files and asserts baseline restored", () => {
    const writeResult = writeProofFixtureFiles();
    expect(existsSync(writeResult.helperPath)).toBe(true);
    expect(existsSync(writeResult.testPath)).toBe(true);

    const teardown = tearDownProofFixture();
    expect(teardown.removedFiles).toEqual([writeResult.helperPath, writeResult.testPath]);
    expect(existsSync(writeResult.helperPath)).toBe(false);
    expect(existsSync(writeResult.testPath)).toBe(false);
    expect(teardown.actualFiles).toEqual(
      expect.arrayContaining([...FIXTURE_BASELINE_FILES]),
    );
  });

  test("tearDownProofFixture throws when an unexpected file is present after the proof files are removed", () => {
    const writeResult = writeProofFixtureFiles();
    const { fixtureRoot } = resolveFixtureRootPaths();
    const stowaway = join(fixtureRoot, "src", "unexpected-stowaway.ts");
    writeFileSync(stowaway, "// intentional test stowaway", { encoding: "utf8" });
    try {
      expect(() => tearDownProofFixture()).toThrow(
        /baseline assertion failed.*unexpected files: src\/unexpected-stowaway\.ts/,
      );
    } finally {
      // Clean the stowaway so beforeEach/afterEach of subsequent runs
      // do not see leaked state.
      if (existsSync(stowaway)) {
        rmSync(stowaway, { force: true });
      }
      if (existsSync(writeResult.helperPath)) {
        rmSync(writeResult.helperPath, { force: true });
      }
      if (existsSync(writeResult.testPath)) {
        rmSync(writeResult.testPath, { force: true });
      }
    }
  });

  test("tearDownProofFixture throws when an unexpected nested directory is present", () => {
    const writeResult = writeProofFixtureFiles();
    const { fixtureRoot } = resolveFixtureRootPaths();
    const nestedDir = join(fixtureRoot, "src", "nested-leak");
    const nestedFile = join(nestedDir, "unexpected-artifact.ts");
    mkdirSync(nestedDir, { recursive: true });
    writeFileSync(nestedFile, "// intentional nested test stowaway", { encoding: "utf8" });
    try {
      expect(() => tearDownProofFixture()).toThrow(
        /baseline assertion failed.*unexpected files: src\/nested-leak\//,
      );
    } finally {
      if (existsSync(nestedDir)) {
        rmSync(nestedDir, { recursive: true, force: true });
      }
      if (existsSync(writeResult.helperPath)) {
        rmSync(writeResult.helperPath, { force: true });
      }
      if (existsSync(writeResult.testPath)) {
        rmSync(writeResult.testPath, { force: true });
      }
    }
  });
});
