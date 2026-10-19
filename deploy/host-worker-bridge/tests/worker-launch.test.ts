import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { advertiseLauncherPresence, launcherPresenceIdentity } from "../src/workers/launcher-presence";
import { buildDispatchCommand, wrapWithPresence } from "../src/workers/launch";
import { buildCodexWorkerCommand as codexWorkerCommand } from "../src/workers/cli-commands";
import { createBridgeTestFixtures } from "./bridge-test-fixtures";

const bridgeFixtures = createBridgeTestFixtures();
afterEach(bridgeFixtures.cleanup);
const { makeConfig, makeTempDir, withTempEnv, writeExecutable } = bridgeFixtures;

describe("native worker launcher and presence behavior", () => {
  test("Codex worker skips the repository check from its configured CLI root", () => {
    const root = makeTempDir();
    const codexBin = writeExecutable(root, "codex");
    mkdirSync(join(root, "support"), { recursive: true });
    writeFileSync(join(root, "support", "datacore-local-mcp-bridge.sh"), "#!/usr/bin/env bash\n");

    withTempEnv({ DATACORE_CODEX_BIN: codexBin }, () => {
      const [command] = codexWorkerCommand(
        "codex-worker@gpt-6-luna",
        "Smoke test",
        undefined,
        makeConfig({ cliWorkerRoot: root }),
      );

      expect(command[0]).toEndWith("codex");
      expect(command).toContain("exec");
      expect(command).toContain("--skip-git-repo-check");
      expect(command).toContain("-m");
      expect(command[command.indexOf("-m") + 1]).toBe("gpt-6-luna");
    });
  });

  test("Claude Code lifecycle-operator dispatch uses strict lifecycle MCP config", () => {
    const root = makeTempDir();
    const claudeBin = writeExecutable(root, "claude");
    const supportDir = join(root, "support");
    mkdirSync(supportDir, { recursive: true });
    writeFileSync(join(supportDir, "datacore-local-mcp-bridge.sh"), "#!/bin/sh\nexit 0\n", "utf8");
    chmodSync(join(supportDir, "datacore-local-mcp-bridge.sh"), 0o700);

    withTempEnv({ DATACORE_CLAUDE_CODE_BIN: claudeBin }, () => {
      const [command, launcher, cli, modelAlias] = buildDispatchCommand(
        {
          agent_id: "claude-code-lifecycle-operator-local-20260514",
          project: "Project-A",
          summary: "Apply prepared lifecycle recovery script",
          task_id: "recovery-001",
          task_type: "lifecycle.recovery",
        },
        makeConfig({ cliWorkerRoot: root }),
      );

      expect(command[0]).toBe(claudeBin);
      expect(command).toContain("--permission-mode");
      expect(command).toContain("bypassPermissions");
      expect(command).toContain("--strict-mcp-config");
      const configIndex = command.indexOf("--mcp-config");
      expect(configIndex).toBeGreaterThan(0);
      const mcpConfig = JSON.parse(String(command[configIndex + 1]));
      expect(mcpConfig.mcpServers.datacore.command).toBe(join(root, "support", "datacore-local-mcp-bridge.sh"));
      expect(mcpConfig.mcpServers.datacore.args).toEqual([
        "--agent-id=claude-code-lifecycle-operator-local-20260514",
        "--tool-bundle=lifecycle_operator",
      ]);
      expect(command.at(-1)).toContain("lifecycle recovery operator");
      expect(launcher).toBe("claude-code");
      expect(cli).toBe("claude-code");
      expect(modelAlias).toBe("lifecycle_operator");
    });
  });

  test("Claude Code lifecycle operator is advertised when the launcher is available", () => {
    const root = makeTempDir();
    const claudeBin = writeExecutable(root, "claude");

    withTempEnv({ DATACORE_CLAUDE_CODE_BIN: claudeBin }, () => {
      expect(launcherPresenceIdentity("claude-code-lifecycle-operator-local-20260514")).toEqual([
        "claude-code",
        "claude-code",
        "lifecycle_operator",
      ]);
    });
  });

  test("presence wrapper uses Bun updater", () => {
    const root = makeTempDir();
    const wrapped = wrapWithPresence(
      ["echo", "ok"],
      "codex-worker@gpt-6-luna",
      "codex",
      "codex",
      "gpt-6-luna",
      makeConfig({
        cliWorkerRoot: root,
        logDir: root,
        presenceUpdater: join(root, "update-worker-presence.ts"),
      }),
    );

    const wrapper = readFileSync(wrapped[0], "utf8");
    expect(wrapper).toContain("bun '");
    expect(wrapper).toContain("update-worker-presence.ts");
    expect(wrapper).toContain(" heartbeat ");
    expect(wrapper).toContain("'120'");
    expect(wrapper).not.toContain("python3");
    expect(wrapper).not.toContain("exec echo");
  });

  test("presence wrapper changes into the selected workspace", () => {
    const root = makeTempDir();
    const workspace = makeTempDir();
    const wrapped = wrapWithPresence(
      ["echo", "ok"],
      "claude-review@opus",
      "claude-code",
      "claude-code",
      "opus",
      makeConfig({
        cliWorkerRoot: root,
        logDir: root,
        presenceUpdater: join(root, "update-worker-presence.ts"),
      }),
      workspace,
    );

    const wrapper = readFileSync(wrapped[0], "utf8");
    expect(wrapper).toContain(`cd '${workspace}'`);
    expect(wrapper).not.toContain(`cd '${root}'`);
  });

  test("wrapper cleanup trap is presence-only when no session-close handles are supplied", () => {
    const root = makeTempDir();
    const wrapped = wrapWithPresence(
      ["echo", "ok"],
      "codex-worker@gpt-6-luna",
      "codex",
      "codex",
      "gpt-6-luna",
      makeConfig({
        cliWorkerRoot: root,
        logDir: root,
        presenceUpdater: join(root, "update-worker-presence.ts"),
        sessionCloseHelper: join(root, "close-worker-session.ts"),
      }),
    );

    const wrapper = readFileSync(wrapped[0], "utf8");
    // No handles → no close-helper invocation, no closed-state write,
    // no opened_at reference. The existing presence-only cleanup must
    // still be intact (clear call present).
    expect(wrapper).not.toContain("close-worker-session.ts");
    expect(wrapper).not.toContain("--state closed");
    expect(wrapper).not.toContain("--external-session-id");
    expect(wrapper).toContain(" clear ");
  });

  test("wrapper cleanup trap emits worker_session close call when handles are supplied", () => {
    const root = makeTempDir();
    const wrapped = wrapWithPresence(
      ["echo", "ok"],
      "codex-worker@gpt-6-luna",
      "codex",
      "codex",
      "gpt-6-luna",
      makeConfig({
        cliWorkerRoot: root,
        logDir: root,
        presenceUpdater: join(root, "update-worker-presence.ts"),
        sessionCloseHelper: join(root, "close-worker-session.ts"),
      }),
      undefined,
      {
        externalSessionId: "thread-abc",
        openedAt: "2026-05-28T09:00:00Z",
        project: "datacore-platform",
        source: "codex-worker@gpt-6-luna",
        taskId: "DCP-AI13-test",
        tool: "codex",
      },
    );

    const wrapper = readFileSync(wrapped[0], "utf8");
    // The close call lives inside the cleanup trap (after the
    // heartbeat-kill, before the presence-clear) and threads the
    // canonical worker-runtime CLI flags.
    expect(wrapper).toContain("close-worker-session.ts");
    expect(wrapper).toContain("--state closed");
    expect(wrapper).toContain("--external-session-id 'thread-abc'");
    expect(wrapper).toContain("--opened-at '2026-05-28T09:00:00Z'");
    expect(wrapper).toContain("--task-id 'DCP-AI13-test'");
    expect(wrapper).toContain("--tool 'codex'");
    expect(wrapper).toContain("--forwarded-agent 'codex-worker@gpt-6-luna'");
    expect(wrapper).toContain("--source 'codex-worker@gpt-6-luna'");
    expect(wrapper).toContain("--resume-supported true");
    // Runtime token and URL are referenced by env-var name (NOT
    // expanded at TS-generation time), so they never sit in the
    // wrapper file on disk.
    expect(wrapper).toContain('"$DATACORE_RUNTIME_BEARER_TOKEN"');
    expect(wrapper).toContain('"$DATACORE_RUNTIME_URL"');
    // The presence cleanup must still run alongside the close.
    expect(wrapper).toContain(" clear ");
    // The close is wrapped in `|| true` so a Runtime outage never
    // blocks worker process exit.
    expect(wrapper).toContain(">/dev/null 2>&1 || true");
    // The close runs only when both runtime env vars are present.
    expect(wrapper).toContain('if [ -n "${DATACORE_RUNTIME_BEARER_TOKEN:-}" ] && [ -n "${DATACORE_RUNTIME_URL:-}" ]; then');
  });

  test("wrapper close call orders heartbeat-stop, close, then presence-clear", () => {
    const root = makeTempDir();
    const wrapped = wrapWithPresence(
      ["echo", "ok"],
      "codex-worker@gpt-6-luna",
      "codex",
      "codex",
      "gpt-6-luna",
      makeConfig({
        cliWorkerRoot: root,
        logDir: root,
        presenceUpdater: join(root, "update-worker-presence.ts"),
        sessionCloseHelper: join(root, "close-worker-session.ts"),
      }),
      undefined,
      {
        externalSessionId: "thread-order",
        openedAt: "2026-05-28T09:00:00Z",
        project: "datacore-platform",
        source: "codex-worker@gpt-6-luna",
        taskId: "DCP-order-test",
        tool: "codex",
      },
    );

    const wrapper = readFileSync(wrapped[0], "utf8");
    const heartbeatKillIdx = wrapper.indexOf("kill \"$heartbeat_pid\"");
    const closeIdx = wrapper.indexOf("close-worker-session.ts");
    const clearIdx = wrapper.indexOf(" clear 'codex-worker@gpt-6-luna'");
    expect(heartbeatKillIdx).toBeGreaterThan(-1);
    expect(closeIdx).toBeGreaterThan(heartbeatKillIdx);
    expect(clearIdx).toBeGreaterThan(closeIdx);
  });
});
