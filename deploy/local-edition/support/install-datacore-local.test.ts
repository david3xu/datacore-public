import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import {
  DEFAULT_COORDINATOR_HTTP_PORT,
  DEFAULT_GATEWAY_HTTP_PORT,
  DEFAULT_PROVIDER_STUB_PORT,
  DEFAULT_RUNTIME_HTTP_PORT,
  DEFAULT_WORKER_BRIDGE_PORT,
} from "./local-defaults";
import {
  configureBridgeDispatch,
  findPriorInstallEnv,
  parseInstallArgv,
  readyMessage,
  shouldReuseExistingTokens,
} from "./install-datacore-local";
import {
  AGENT_TOKEN_SCOPES,
  BRIDGE_TOKEN_SCOPES,
  COORDINATOR_TOKEN_SCOPES,
  GATEWAY_CALLER_TOKEN_SCOPES,
  GATEWAY_TOKEN_SCOPES,
  WORKER_TOKEN_SCOPES,
} from "./install-token-scopes";
import { composeCommand, composeEnv, mirrorBundleToComposeWorkspace } from "./local-compose-command";
import { readInstallEnv } from "./install-env";
import type { CommandRunner } from "./local-process";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { force: true, recursive: true });
});

function tempBundle(): string {
  const dir = mkdtempSync(join(tmpdir(), "datacore-local-install-"));
  tempDirs.push(dir);
  return dir;
}

function writeEnv(bundleDir: string): void {
  writeFileSync(join(bundleDir, ".env"), [
    "DATACORE_HOME=/tmp/datacore",
    `DATACORE_HTTP_PORT=${DEFAULT_RUNTIME_HTTP_PORT}`,
    `COORDINATOR_HTTP_PORT=${DEFAULT_COORDINATOR_HTTP_PORT}`,
    `GATEWAY_HTTP_PORT=${DEFAULT_GATEWAY_HTTP_PORT}`,
    `PROVIDER_STUB_PORT=${DEFAULT_PROVIDER_STUB_PORT}`,
    `DATACORE_WORKER_BRIDGE_PORT=${DEFAULT_WORKER_BRIDGE_PORT}`,
    "DATACORE_WORKER_BRIDGE_TOKEN=bridge-token",
    "DATACORE_COORDINATOR_AGENT_ID=coordinator@test",
    "DATACORE_LOCAL_WORKER_AGENT_ID=worker@test",
    "DATACORE_GATEWAY_AGENT_ID=gateway@test",
    "DATACORE_GATEWAY_CALLER_AGENT_ID=caller@test",
    "DATACORE_CLAUDE_DESKTOP_AGENT_ID=claude-desktop@test",
    "DATACORE_CLAUDE_CODE_AGENT_ID=claude-code-lifecycle-operator@test",
    "PROVIDER_STUB_API_KEY=provider-key",
    "",
  ].join("\n"), "utf8");
}

describe("install-datacore-local support", () => {
  test("reads required bundle env values and renders the stable ready message", () => {
    const bundleDir = tempBundle();
    writeEnv(bundleDir);

    const env = readInstallEnv(bundleDir);

    expect(env.DATACORE_HOME).toBe("/tmp/datacore");
    expect(readyMessage(env)).toContain(`http://127.0.0.1:${DEFAULT_RUNTIME_HTTP_PORT}`);
    expect(readyMessage(env)).not.toContain("--model");
  });

  test("requires all generated token files to reuse existing tokens", () => {
    const bundleDir = tempBundle();
    mkdirSync(join(bundleDir, "generated"), { recursive: true });
    writeFileSync(join(bundleDir, "generated/client-tokens.env"), "CLAUDE_DESKTOP_AGENT_ID=desktop\nCLAUDE_DESKTOP_TOKEN=a\nCLAUDE_CODE_AGENT_ID=code\nCLAUDE_CODE_TOKEN=b\n", "utf8");
    writeFileSync(join(bundleDir, "generated/coordinator.env"), "DATACORE_RUNTIME_BEARER_TOKEN=c\nWORKER_RUNTIME_TOKEN=d\n", "utf8");

    expect(shouldReuseExistingTokens(bundleDir)).toBe(false);

    writeFileSync(join(bundleDir, "generated/gateway.env"), "DATACORE_RUNTIME_BEARER_TOKEN=e\n", "utf8");
    expect(shouldReuseExistingTokens(bundleDir)).toBe(true);
  });

  test("uses Docker Compose plugin when it is available", () => {
    const bundleDir = tempBundle();
    const runner: CommandRunner = (command, args) => ({
      status: command === "docker" && args.join(" ") === "compose version" ? 0 : 1,
    });

    const command = composeCommand(bundleDir, ["-f", "docker-compose.yml", "up", "-d"], runner, {
      DATACORE_LOCAL_COMPOSE_PROJECT: "custom-project",
    } as NodeJS.ProcessEnv);

    expect(command).toEqual({
      command: "docker",
      args: ["compose", "-p", "custom-project", "-f", "docker-compose.yml", "up", "-d"],
      cwd: bundleDir,
    });
  });

  test("falls back to the pinned Compose image and mirrors generated files", () => {
    const bundleDir = tempBundle();
    const cacheRoot = tempBundle();
    mkdirSync(join(bundleDir, "generated"), { recursive: true });
    writeFileSync(join(bundleDir, "docker-compose.yml"), "services: {}\n", "utf8");
    writeFileSync(join(bundleDir, ".env"), "DATACORE_HOME=/tmp/datacore\n", "utf8");
    writeFileSync(join(bundleDir, "generated/coordinator.env"), "token=value\n", "utf8");
    writeFileSync(join(bundleDir, "gateway.env.example"), "gateway=example\n", "utf8");
    const runner: CommandRunner = () => ({ status: 1 });

    const command = composeCommand(bundleDir, ["ps"], runner, {
      DATACORE_LOCAL_COMPOSE_PROJECT: "fallback-project",
      DATACORE_LOCAL_COMPOSE_CACHE_ROOT: cacheRoot,
    } as NodeJS.ProcessEnv);

    expect(command.command).toBe("docker");
    expect(command.args).toContain("/var/run/docker.sock:/var/run/docker.sock");
    expect(command.args.join(" ")).toContain("docker/compose-bin@sha256:");
    expect(readFileSync(join(cacheRoot, "fallback-project/generated/coordinator.env"), "utf8")).toBe("token=value\n");
    expect(readFileSync(join(cacheRoot, "fallback-project/generated/gateway.env"), "utf8")).toBe("gateway=example\n");
  });

  test("findPriorInstallEnv via a current symlink skips the bundle being installed", () => {
    // Reproduces the operator flow: `bash current/install-datacore-local.sh`
    // where `current` is a symlink to one of the sibling versioned dirs.
    // Without the realpath canonicalization, the freshly-rsynced bundle's
    // own .env (still placeholders) would be picked as the prior install
    // and inheritOperatorState would copy placeholders over real values.
    const root = join(tmpdir(), `dc-find-prior-sym-${crypto.randomUUID()}`);
    mkdirSync(root, { recursive: true });
    try {
      const oldBundle = join(root, "datacore-local-edition-0.1.25");
      const newBundle = join(root, "datacore-local-edition-0.1.26");
      mkdirSync(oldBundle, { recursive: true });
      mkdirSync(newBundle, { recursive: true });

      // The new bundle's .env has placeholders (just-copied from .env.example).
      writeFileSync(
        join(newBundle, ".env"),
        "DATACORE_COORDINATOR_AGENT_ID=\nPOSTGRES_PASSWORD=change-me-generate-a-password\n",
        "utf8",
      );
      // The old bundle's .env has real operator state.
      writeFileSync(
        join(oldBundle, ".env"),
        "DATACORE_COORDINATOR_AGENT_ID=coordinator-main\nPOSTGRES_PASSWORD=real-password-from-prior-install\n",
        "utf8",
      );

      // Symlink current/ -> the new bundle.
      const currentSymlink = join(root, "current");
      symlinkSync(newBundle, currentSymlink);

      const env: NodeJS.ProcessEnv = {
        HOME: root,
        DATACORE_HOME: join(root, ".datacore-local"),
      };
      const result = findPriorInstallEnv(currentSymlink, env);

      // Without the realpath fix, this would resolve to newBundle/.env
      // (placeholders) — same physical file as bundleDir.
      // With the fix, the bundleDir's realpath matches newBundle's
      // realpath, so newBundle is correctly skipped and oldBundle wins.
      expect(result).toBe(join(realpathSync(oldBundle), ".env"));
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("findPriorInstallEnv returns undefined on a true fresh install", () => {
    const root = join(tmpdir(), `dc-find-prior-fresh-${crypto.randomUUID()}`);
    mkdirSync(root, { recursive: true });
    try {
      const bundle = join(root, "datacore-local-edition-0.1.0");
      mkdirSync(bundle, { recursive: true });
      writeFileSync(join(bundle, ".env"), "", "utf8");
      const env: NodeJS.ProcessEnv = { HOME: root, DATACORE_HOME: join(root, ".datacore-local") };
      const result = findPriorInstallEnv(bundle, env);
      expect(result).toBeUndefined();
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  // Regression: install-bug #2-redo (2026-06-02). The coordinator-main
  // agent serves two identities: (a) MCP tool caller, covered by the
  // coordinator_operator MCP bundle, and (b) direct event writer for
  // coordination_*, worker_session, and audit events, which posts to
  // the Runtime events endpoint directly and needs events:write
  // independently of the MCP bundle. Previously the constant was
  // derived from only
  // the MCP bundle union and dropped events:write, which caused the
  // 2026-06-02 outage where every coordinator event write returned
  // 403 "lacks the required scope". Pin the full scope set so a
  // future change that drops events:write fails here, not in
  // production. See docs/working-notes/2026-06-02-verification-gap-fix-roadmap.md.
  test("COORDINATOR_TOKEN_SCOPES grants events:write for the non-MCP direct write path", () => {
    expect(COORDINATOR_TOKEN_SCOPES).toBe(
      "events:read,events:write,tasks:read,tasks:write,forward_identity",
    );
    // The exact substring matters — the runtime's scope check is
    // string-membership against a comma-separated list.
    expect(COORDINATOR_TOKEN_SCOPES.split(",")).toContain("events:write");
  });

  test("WORKER_TOKEN_SCOPES matches the implementation_worker MCP bundle union", () => {
    expect(WORKER_TOKEN_SCOPES).toBe(
      "events:read,events:write,facts:read,tasks:read,tasks:write",
    );
  });

  test("AGENT_TOKEN_SCOPES matches the front_door MCP bundle union", () => {
    expect(AGENT_TOKEN_SCOPES).toBe(
      "events:read,events:write,facts:read,tasks:read,tasks:write",
    );
  });

  test("GATEWAY_TOKEN_SCOPES grants events:write plus forward_identity", () => {
    expect(GATEWAY_TOKEN_SCOPES).toBe("events:write,forward_identity");
  });

  test("GATEWAY_CALLER_TOKEN_SCOPES grants only events:read", () => {
    expect(GATEWAY_CALLER_TOKEN_SCOPES).toBe("events:read");
  });

  test("configures a dispatchable bridge and repairs inherited false or stale values", () => {
    const bundleDir = tempBundle();
    writeEnv(bundleDir);
    const claude = join(bundleDir, "claude");
    const codex = join(bundleDir, "codex");
    writeFileSync(claude, "#!/bin/sh\n", "utf8");
    writeFileSync(codex, "#!/bin/sh\n", "utf8");
    chmodSync(claude, 0o755);
    chmodSync(codex, 0o755);
    writeFileSync(
      join(bundleDir, ".env"),
      readFileSync(join(bundleDir, ".env"), "utf8")
        + "DATACORE_WORKER_BRIDGE_POLL_ENABLED=false\n"
        + "DATACORE_CLAUDE_CODE_BIN=/missing/claude\n"
        + "DATACORE_CODEX_BIN=/missing/codex\n",
      "utf8",
    );

    const calls: string[] = [];
    const runner: CommandRunner = (command, args) => {
      calls.push(`${command} ${args.join(" ")}`);
      if (command === "docker" && args.join(" ") === "compose version") return { status: 0 };
      if (command === "docker" && args.includes("agent-create")) {
        return { status: 0, stdout: JSON.stringify({ token: "dc_bridge" }) };
      }
      if (command === "sh" && args[1]?.includes("command -v claude")) return { status: 0, stdout: `${claude}\n` };
      if (command === "sh" && args[1]?.includes("command -v codex")) return { status: 0, stdout: `${codex}\n` };
      return { status: 1 };
    };

    configureBridgeDispatch(bundleDir, readInstallEnv(bundleDir), runner);

    const configured = readFileSync(join(bundleDir, ".env"), "utf8");
    expect(configured).toContain("DATACORE_WORKER_BRIDGE_POLL_ENABLED=true");
    expect(configured).not.toContain("DATACORE_WORKER_BRIDGE_POLL_ENABLED=false");
    expect(configured).toContain("DATACORE_WORKER_BRIDGE_AGENT_ID=host-worker-bridge");
    expect(configured).toContain(`DATACORE_RUNTIME_URL=http://127.0.0.1:${DEFAULT_RUNTIME_HTTP_PORT}`);
    expect(configured).toContain("DATACORE_RUNTIME_BEARER_TOKEN=dc_bridge");
    expect(configured).toContain(`DATACORE_CLAUDE_CODE_BIN=${claude}`);
    expect(configured).toContain(`DATACORE_CODEX_BIN=${codex}`);
    expect(calls.some((call) => call.includes(`--scopes ${BRIDGE_TOKEN_SCOPES}`))).toBe(true);
  });


  describe("mirrorBundleToComposeWorkspace (Bug #8 fix)", () => {
    let tmpRoot: string;
    let bundle: string;
    let cacheRoot: string;

    beforeEach(() => {
      tmpRoot = mkdtempSync(join(tmpdir(), "mirror-test-"));
      bundle = join(tmpRoot, "bundle");
      cacheRoot = join(tmpRoot, "cache");
      mkdirSync(join(bundle, "generated"), { recursive: true });
      writeFileSync(join(bundle, "docker-compose.yml"), "version: 0.1.32\n", "utf8");
      writeFileSync(join(bundle, ".env"), "DATACORE_RUNTIME_IMAGE=datacore-local-runtime:0.1.32\n", "utf8");
      writeFileSync(join(bundle, "generated", "coordinator.env"), "DATACORE_RUNTIME_BEARER_TOKEN=dc_fresh\n", "utf8");
      writeFileSync(join(bundle, "generated", "gateway.env"), "DATACORE_GATEWAY_AGENT_ID=gateway-main\n", "utf8");
    });

    afterEach(() => {
      rmSync(tmpRoot, { recursive: true, force: true });
    });

    test("returns mirrored=false when workspace dir does not exist (fresh install on modern system)", () => {
      const result = mirrorBundleToComposeWorkspace(bundle, {
        DATACORE_LOCAL_COMPOSE_CACHE_ROOT: cacheRoot,
        DATACORE_LOCAL_COMPOSE_PROJECT: "datacore-local",
      });
      expect(result.mirrored).toBe(false);
      // Workspace dir should NOT be created — fresh-install systems
      // never need it, and creating it would imply the workspace is
      // a source of truth.
      expect(existsSync(result.workspaceDir)).toBe(false);
    });

    test("mirrors bundle docker-compose.yml, .env, and generated/* into existing workspace (Bug #8 shape)", () => {
      const workspaceDir = join(cacheRoot, "datacore-local");
      mkdirSync(join(workspaceDir, "generated"), { recursive: true });
      // Seed workspace with STALE versions of every file, matching
      // the Bug #8 doctor finding shape.
      writeFileSync(join(workspaceDir, "docker-compose.yml"), "version: 0.1.27\n", "utf8");
      writeFileSync(join(workspaceDir, ".env"), "DATACORE_RUNTIME_IMAGE=datacore-local-runtime:0.1.27\n", "utf8");
      writeFileSync(join(workspaceDir, "generated", "coordinator.env"), "DATACORE_RUNTIME_BEARER_TOKEN=dc_stale\n", "utf8");
      writeFileSync(join(workspaceDir, "generated", "gateway.env"), "DATACORE_GATEWAY_AGENT_ID=gateway-stale\n", "utf8");

      const result = mirrorBundleToComposeWorkspace(bundle, {
        DATACORE_LOCAL_COMPOSE_CACHE_ROOT: cacheRoot,
        DATACORE_LOCAL_COMPOSE_PROJECT: "datacore-local",
      });

      expect(result.mirrored).toBe(true);
      expect(result.workspaceDir).toBe(workspaceDir);
      // Every workspace file now matches the bundle.
      expect(readFileSync(join(workspaceDir, "docker-compose.yml"), "utf8")).toBe("version: 0.1.32\n");
      expect(readFileSync(join(workspaceDir, ".env"), "utf8")).toBe("DATACORE_RUNTIME_IMAGE=datacore-local-runtime:0.1.32\n");
      expect(readFileSync(join(workspaceDir, "generated", "coordinator.env"), "utf8")).toBe("DATACORE_RUNTIME_BEARER_TOKEN=dc_fresh\n");
      expect(readFileSync(join(workspaceDir, "generated", "gateway.env"), "utf8")).toBe("DATACORE_GATEWAY_AGENT_ID=gateway-main\n");
    });

    test("creates workspace/generated/ if it doesn't exist but workspace root does", () => {
      // Some operator-managed workspace setups create the root dir
      // but not the generated/ subdirectory until a tool needs it.
      const workspaceDir = join(cacheRoot, "datacore-local");
      mkdirSync(workspaceDir, { recursive: true });

      const result = mirrorBundleToComposeWorkspace(bundle, {
        DATACORE_LOCAL_COMPOSE_CACHE_ROOT: cacheRoot,
        DATACORE_LOCAL_COMPOSE_PROJECT: "datacore-local",
      });

      expect(result.mirrored).toBe(true);
      expect(existsSync(join(workspaceDir, "generated"))).toBe(true);
      expect(existsSync(join(workspaceDir, "generated", "coordinator.env"))).toBe(true);
    });

    test("respects DATACORE_LOCAL_COMPOSE_PROJECT for the workspace path", () => {
      const customProject = "custom-project-name";
      const workspaceDir = join(cacheRoot, customProject);
      mkdirSync(join(workspaceDir, "generated"), { recursive: true });

      const result = mirrorBundleToComposeWorkspace(bundle, {
        DATACORE_LOCAL_COMPOSE_CACHE_ROOT: cacheRoot,
        DATACORE_LOCAL_COMPOSE_PROJECT: customProject,
      });

      expect(result.mirrored).toBe(true);
      expect(result.workspaceDir).toBe(workspaceDir);
      expect(existsSync(join(workspaceDir, "docker-compose.yml"))).toBe(true);
    });
  });

  test("parseInstallArgv accepts --upgrade and rejects unknown flags", () => {
    expect(parseInstallArgv(["--upgrade"])).toEqual({ upgrade: true });
    expect(parseInstallArgv([])).toEqual({ upgrade: false });
    expect(() => parseInstallArgv(["--force"])).toThrow(/Unknown install argument/);
  });

});

describe("compose child environment prefers the .env file over a stale inherited value", () => {
  // Bun auto-loads .env into process.env at startup. The install then rewrites
  // that file, replacing the shipped change-me-* sentinels with real generated
  // secrets -- but process.env keeps what it read at startup, and Docker Compose
  // resolves ${VAR} from the inherited environment BEFORE the .env file. So
  // every compose call used the sentinels in preference to the correct values in
  // the file beside it.
  //
  // On a genuinely fresh install that is unrecoverable: Postgres honours
  // POSTGRES_PASSWORD only when initialising its cluster, so the database came
  // up with the literal "change-me-generate-a-password" while every client held
  // the real one, and Runtime failed authentication on every start forever. An
  // upgrade or re-install never showed it, because those start from a .env that
  // already holds real secrets -- which is why the suites stayed green.
  test("a rewritten secret wins over the sentinel still sitting in process.env", () => {
    const dir = tempBundle();
    writeFileSync(join(dir, ".env"), "POSTGRES_PASSWORD=real-generated-secret\nOTHER=kept\n", "utf8");
    const saved = process.env.POSTGRES_PASSWORD;
    process.env.POSTGRES_PASSWORD = "change-me-generate-a-password";
    try {
      const env = composeEnv(dir);
      expect(env.POSTGRES_PASSWORD).toBe("real-generated-secret");
      expect(env.OTHER).toBe("kept");
      // Unrelated inherited variables must survive: compose still needs PATH.
      expect(env.PATH).toBe(process.env.PATH);
    } finally {
      if (saved === undefined) delete process.env.POSTGRES_PASSWORD;
      else process.env.POSTGRES_PASSWORD = saved;
    }
  });

  test("strips surrounding quotes the way compose's own .env reader does", () => {
    const dir = tempBundle();
    writeFileSync(join(dir, ".env"), `DATACORE_WORKER_PROJECT_WORKSPACES='{"p":"/tmp/p"}'\n`, "utf8");
    expect(composeEnv(dir).DATACORE_WORKER_PROJECT_WORKSPACES).toBe('{"p":"/tmp/p"}');
  });

  test("falls back to the inherited environment when the bundle has no .env", () => {
    const dir = tempBundle();
    expect(composeEnv(dir).PATH).toBe(process.env.PATH);
  });
});
