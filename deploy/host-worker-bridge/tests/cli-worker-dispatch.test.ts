import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  agyCommand,
  CODEX_MCP_FORWARDED_ENV_VARS,
  buildWorkerSpawnEnv,
  buildClaudeCodeWorkerCommand as claudeCodeWorkerCommand,
  buildCodexWorkerCommand as codexWorkerCommand,
  reasoningEffortForTaskComplexity,
  codexReasoningEffortForTask,
} from "../src/workers/cli-commands";
import { buildDispatchCommand } from "../src/workers/launch";
import { createBridgeTestFixtures } from "./bridge-test-fixtures";

const bridgeFixtures = createBridgeTestFixtures();
afterEach(bridgeFixtures.cleanup);
const { dispatch, makeConfig, makeTempDir, withTempEnv, writeExecutable } = bridgeFixtures;

describe("official AgY worker dispatch", () => {
  test("passes the selected catalog model and defaults supported effort to high", () => {
    const root = makeTempDir();
    const agyBin = writeExecutable(root, "agy");

    withTempEnv({ DATACORE_AGY_BIN: agyBin }, () => {
      const [command, launcher, cli, modelAlias] = agyCommand(
        "agy@gemini-3.8-flash-high",
        "PROMPT",
      );
      expect(command[0]).toBe(agyBin);
      expect(command[command.indexOf("--model") + 1]).toBe("gemini-3.8-flash-high");
      expect(command[command.indexOf("--effort") + 1]).toBe("high");
      expect([launcher, cli, modelAlias]).toEqual(["agy", "agy", "gemini-3.8-flash-high"]);
    });
  });

  test("rejects an AgY model alias outside the hosted catalog", () => {
    expect(() => agyCommand("agy@gemini-unregistered", "PROMPT")).toThrow(
      /Unsupported AgY model alias/,
    );
    expect(() => agyCommand("codex-worker@gpt-6-luna", "PROMPT")).toThrow(
      /family "codex-worker" is not registered for AgY/,
    );
  });

  test("buildDispatchCommand routes both AgY roles through the catalog CLI", () => {
    const root = makeTempDir();
    const agyBin = writeExecutable(root, "agy");

    withTempEnv({ DATACORE_AGY_BIN: agyBin }, () => {
      for (const agentId of ["agy@gemini-3.8-flash-high", "agy-review@gemini-3.8-flash-high"]) {
        const [command, , cli] = buildDispatchCommand(
          {
            agent_id: agentId,
            project: "datacore-platform",
            summary: "Smoke test",
            task_id: "datacore-platform-agy-001",
            task_type: "implementation",
          },
          makeConfig(),
        );
        expect(command[0]).toBe(agyBin);
        expect(cli).toBe("agy");
        expect(command).toContain("--model");
      }
    });
  });
});

describe("native Claude Code worker dispatch", () => {
  function makeClaudeConfig(): ReturnType<typeof makeConfig> {
    const root = makeTempDir();
    mkdirSync(join(root, "support"), { recursive: true });
    writeFileSync(join(root, "support", "datacore-local-mcp-bridge.sh"), "#!/usr/bin/env bash\nexit 0\n", "utf8");
    return makeConfig({ cliWorkerRoot: root });
  }

  test("always passes --model from the identity alias, and the role-matched MCP bundle", () => {
    const root = makeTempDir();
    const claudeBin = writeExecutable(root, "claude");

    withTempEnv({ DATACORE_CLAUDE_CODE_BIN: claudeBin }, () => {
      const [command, , cli, modelAlias] = claudeCodeWorkerCommand(
        "claude-worker@sonnet",
        "PROMPT",
        undefined,
        makeClaudeConfig(),
      );

      // --model is the whole point of this branch: without it the CLI falls
      // back to the host operator's default model, which Datacore does not
      // control and which can be the credit-metered one.
      expect(command).toContain("--model");
      expect(command[command.indexOf("--model") + 1]).toBe("sonnet");
      expect(cli).toBe("claude-code");
      expect(modelAlias).toBe("sonnet");

      const mcpConfig = JSON.parse(command[command.indexOf("--mcp-config") + 1] as string);
      expect(mcpConfig.mcpServers.datacore.args).toContain("--tool-bundle=implementation_worker");
      expect(mcpConfig.mcpServers.datacore.args).toContain("--agent-id=claude-worker@sonnet");
      expect(command[command.length - 1]).toBe("PROMPT");
    });
  });

  test("the review family gets review_worker rather than implementation_worker", () => {
    const root = makeTempDir();
    const claudeBin = writeExecutable(root, "claude");

    withTempEnv({ DATACORE_CLAUDE_CODE_BIN: claudeBin }, () => {
      const [traceCommand] = claudeCodeWorkerCommand(
        "claude-worker@haiku",
        "PROMPT",
        undefined,
        makeClaudeConfig(),
      );
      // Claude Code's built-in TaskUpdate addresses its own task registry, not
      // Datacore's. A worker that picks it gets "Task not found", exits 0, and
      // records no outcome -- the work is done but the task stays runnable.
      expect(traceCommand).toContain("--disallowed-tools");
      expect(traceCommand).toContain("TaskUpdate");
      // The flag is variadic: placed immediately before the trailing prompt it
      // eats the prompt as tool names and the CLI refuses to run. It must be
      // bounded by a following flag.
      const disallowedAt = traceCommand.indexOf("--disallowed-tools");
      const promptAt = traceCommand.length - 1;
      const boundary = traceCommand.slice(disallowedAt + 1, promptAt)
        .findIndex((arg) => arg.startsWith("--"));
      expect(boundary).toBeGreaterThan(0);
      expect(traceCommand[promptAt]).toBe("PROMPT");

      // Without a streaming format `claude -p` emits only the final message, so
      // the run log carries a report and no trace of how the work was done.
      // Codex streams its session by default; this keeps the two families
      // comparable as evidence.
      expect(traceCommand).toContain("--output-format");
      expect(traceCommand[traceCommand.indexOf("--output-format") + 1]).toBe("stream-json");
      expect(traceCommand).toContain("--verbose");

      const [command] = claudeCodeWorkerCommand(
        "claude-review@opus",
        "PROMPT",
        undefined,
        makeClaudeConfig(),
      );

      const mcpConfig = JSON.parse(command[command.indexOf("--mcp-config") + 1] as string);
      expect(mcpConfig.mcpServers.datacore.args).toContain("--tool-bundle=review_worker");
    });
  });

  test("task_complexity drives --effort and defaults to high when omitted", () => {
    const root = makeTempDir();
    const claudeBin = writeExecutable(root, "claude");

    withTempEnv({ DATACORE_CLAUDE_CODE_BIN: claudeBin }, () => {
      const config = makeClaudeConfig();
      const [routine] = claudeCodeWorkerCommand("claude-worker@opus", "PROMPT", "routine", config);
      expect(routine[routine.indexOf("--effort") + 1]).toBe("low");

      const [complex] = claudeCodeWorkerCommand("claude-worker@opus", "PROMPT", "complex", config);
      expect(complex[complex.indexOf("--effort") + 1]).toBe("high");

      // The configured default is explicit so the CLI does not select effort
      // from mutable host-local preferences.
      const [unset] = claudeCodeWorkerCommand("claude-worker@opus", "PROMPT", undefined, config);
      expect(unset[unset.indexOf("--effort") + 1]).toBe("high");
    });
  });

  test("shared task-complexity mapping defaults to high and leaves unknown values unset", () => {
    expect(reasoningEffortForTaskComplexity("routine")).toBe("low");
    expect(reasoningEffortForTaskComplexity("standard")).toBe("medium");
    expect(reasoningEffortForTaskComplexity("complex")).toBe("high");
    expect(reasoningEffortForTaskComplexity(undefined)).toBe("high");
    expect(reasoningEffortForTaskComplexity(" ")).toBe("high");
    expect(reasoningEffortForTaskComplexity("nonsense")).toBeUndefined();
  });

  test("rejects a model alias outside the catalog allowlist, fable included", () => {
    const root = makeTempDir();
    const claudeBin = writeExecutable(root, "claude");

    withTempEnv({ DATACORE_CLAUDE_CODE_BIN: claudeBin }, () => {
      const config = makeClaudeConfig();
      // Fable is credit-metered, so a hand-written profile naming it must fail
      // loudly rather than dispatch and bill outside every spend control.
      expect(() => claudeCodeWorkerCommand("claude-worker@fable", "PROMPT", undefined, config)).toThrow(
        /Unsupported Claude Code model alias/,
      );
    });
  });

  test("codex dispatch passes -m from the identity alias and the role-matched MCP bundle", () => {
    const root = makeTempDir();
    const codexBin = writeExecutable(root, "codex");

    withTempEnv({ DATACORE_CODEX_BIN: codexBin }, () => {
      const config = makeClaudeConfig();
      const [command, , cli, modelAlias] = codexWorkerCommand(
        "codex-worker@gpt-6.1-sol",
        "PROMPT",
        undefined,
        config,
      );

      // `exec` is the non-interactive subcommand; without it the CLI would open
      // its interactive TUI and the dispatch would hang rather than fail.
      expect(command).toContain("exec");
      // Same reasoning as --model on the claude branch: without -m the CLI falls
      // back to the operator's ~/.codex/config.toml default.
      expect(command[command.indexOf("-m") + 1]).toBe("gpt-6.1-sol");
      expect(cli).toBe("codex");
      expect(modelAlias).toBe("gpt-6.1-sol");

      // Codex has no --mcp-config; the server is injected as a -c TOML override
      // so the operator's own config.toml is left untouched.
      const joined = command.join(" ");
      expect(joined).toContain("mcp_servers.datacore.command=");
      expect(joined).toContain("--tool-bundle=implementation_worker");
      expect(joined).toContain("--agent-id=codex-worker@gpt-6.1-sol");
      expect(command[command.length - 1]).toBe("PROMPT");
    });
  });

  test("codex dispatch forwards the Runtime URL and token to the MCP server by name, never on argv", () => {
    // Codex gives a stdio MCP server an allowlisted env only (HOME, PATH, ...),
    // so without env_vars the Datacore helper exited for lack of these two and
    // every codex worker ran with no Runtime tools (azure-smoke-e2e-loop-4-review).
    const root = makeTempDir();
    const codexBin = writeExecutable(root, "codex");
    const secret = "dc_test_token_value_must_not_leak";

    withTempEnv(
      {
        DATACORE_CODEX_BIN: codexBin,
        DATACORE_RUNTIME_BEARER_TOKEN: secret,
        DATACORE_RUNTIME_URL: "https://runtime.example.test",
      },
      () => {
        const [command] = codexWorkerCommand("codex-review@gpt-6.1-sol", "PROMPT", undefined, makeClaudeConfig());

        const override = command.find((part) => part.startsWith("mcp_servers.datacore.env_vars="));
        expect(override).toBeDefined();
        expect(command[command.indexOf(override as string) - 1]).toBe("-c");
        // The value is a TOML array of names -- JSON string arrays are valid TOML.
        const names = JSON.parse((override as string).slice("mcp_servers.datacore.env_vars=".length));
        expect(names).toEqual(["DATACORE_RUNTIME_URL", "DATACORE_RUNTIME_BEARER_TOKEN"]);
        expect(names).toEqual([...CODEX_MCP_FORWARDED_ENV_VARS]);

        // Names only: the token itself must never reach the process list.
        expect(command.join(" ")).not.toContain(secret);
      },
    );
  });

  test("codex requires Datacore to initialize before starting task work", () => {
    const root = makeTempDir();
    const codexBin = writeExecutable(root, "codex");
    withTempEnv({ DATACORE_CODEX_BIN: codexBin }, () => {
      for (const agentId of ["codex-worker@gpt-6-luna", "codex-review@gpt-6-luna"]) {
        const [command] = codexWorkerCommand(agentId, "PROMPT", undefined, makeClaudeConfig());
        const requiredAt = command.indexOf("mcp_servers.datacore.required=true");
        expect(requiredAt).toBeGreaterThan(0);
        expect(command[requiredAt - 1]).toBe("-c");
        expect(command).toContain("mcp_servers.datacore.enabled=true");
      }
    });
  });

  test("an explicit per-model max effort reaches Luna without changing other workers", () => {
    const root = makeTempDir();
    const codexBin = writeExecutable(root, "codex");
    withTempEnv({ DATACORE_CODEX_BIN: codexBin, DATACORE_CODEX_REASONING_EFFORT_BY_MODEL: '{"gpt-6-luna":"max"}' }, () => {
      expect(codexReasoningEffortForTask("gpt-6-luna", "routine")).toBe("max");
      expect(codexReasoningEffortForTask("gpt-6-astra", "complex")).toBe("high");
      const [command] = codexWorkerCommand("codex-worker@gpt-6-luna", "PROMPT", "complex", makeClaudeConfig());
      expect(command).toContain('model_reasoning_effort="max"');
    });
  });

  test("invalid per-model effort configuration fails instead of silently falling back", () => {
    for (const raw of ['[]', '{"gpt-6-luna":"maximum"}', '{"unregistered-model":"max"}', '{']) {
      withTempEnv({ DATACORE_CODEX_REASONING_EFFORT_BY_MODEL: raw }, () => {
        expect(() => codexReasoningEffortForTask("gpt-6-luna", "complex")).toThrow();
      });
    }
  });

  test("a dispatched worker starts with its own identity as DATACORE_AGENT_ID", () => {
    // Workers use $DATACORE_AGENT_ID as their event source; unset, every
    // worker-authored log_event was refused as a different source (dcp2).
    const env = buildWorkerSpawnEnv(
      { DATACORE_AGENT_ID: "operator-shell-value", PATH: "/usr/bin" },
      "codex-worker@gpt-6-luna",
      "ws-1",
      null,
    );

    // The dispatched identity wins over anything inherited from the bridge's shell.
    expect(env.DATACORE_AGENT_ID).toBe("codex-worker@gpt-6-luna");
    expect(env.DATACORE_WORKER_SESSION_ID).toBe("ws-1");
    expect(env.PATH).toBe("/usr/bin");
    expect(env.DATACORE_PARENT_WORKER_SESSION_ID).toBeUndefined();

    const handoff = buildWorkerSpawnEnv({}, "codex-worker@gpt-6-luna", "ws-2", "ws-1");
    expect(handoff.DATACORE_PARENT_WORKER_SESSION_ID).toBe("ws-1");
  });

  test("DATACORE_CODEX_MODEL_OVERRIDE runs a different catalog model than the identity slug, no re-mint", () => {
    const root = makeTempDir();
    const codexBin = writeExecutable(root, "codex");

    withTempEnv({ DATACORE_CODEX_BIN: codexBin, DATACORE_CODEX_MODEL_OVERRIDE: "gpt-6-luna" }, () => {
      const [command, , , modelAlias] = codexWorkerCommand(
        "codex-worker@gpt-6.1-sol",
        "PROMPT",
        undefined,
        makeClaudeConfig(),
      );

      // Model follows the override, not the identity slug -- one codex account
      // login, model chosen without minting a new dcp2 identity.
      expect(command[command.indexOf("-m") + 1]).toBe("gpt-6-luna");
      expect(modelAlias).toBe("gpt-6-luna");
      // ...but the dcp2 identity is unchanged: the MCP agent-id still authenticates
      // as the minted codex-worker@gpt-6.1-sol worker.
      expect(command.join(" ")).toContain("--agent-id=codex-worker@gpt-6.1-sol");
    });
  });

  test("GPT-6 Luna can review under the existing Astra Runtime identity", () => {
    const root = makeTempDir();
    const codexBin = writeExecutable(root, "codex");

    withTempEnv({ DATACORE_CODEX_BIN: codexBin, DATACORE_CODEX_MODEL_OVERRIDE: "gpt-6-luna" }, () => {
      const [command, , , modelAlias] = codexWorkerCommand(
        "codex-review@gpt-6-astra",
        "PROMPT",
        undefined,
        makeClaudeConfig(),
      );

      expect(command[command.indexOf("-m") + 1]).toBe("gpt-6-luna");
      expect(modelAlias).toBe("gpt-6-luna");
      expect(command.join(" ")).toContain("--agent-id=codex-review@gpt-6-astra");
    });
  });

  test("rejects a DATACORE_CODEX_MODEL_OVERRIDE outside the codex catalog", () => {
    const root = makeTempDir();
    const codexBin = writeExecutable(root, "codex");

    withTempEnv({ DATACORE_CODEX_BIN: codexBin, DATACORE_CODEX_MODEL_OVERRIDE: "gpt-5.4" }, () => {
      expect(() =>
        codexWorkerCommand("codex-worker@gpt-6.1-sol", "PROMPT", undefined, makeClaudeConfig()),
      ).toThrow(/DATACORE_CODEX_MODEL_OVERRIDE/);
    });
  });

  test("never pairs --sandbox with --approve-for-me: the CLI rejects that combination", () => {
    const root = makeTempDir();
    const codexBin = writeExecutable(root, "codex");

    withTempEnv({ DATACORE_CODEX_BIN: codexBin }, () => {
      const [command] = codexWorkerCommand("codex-worker@gpt-6.1-sol", "PROMPT", undefined, makeClaudeConfig());

      // Regression, 2026-08-25. The first version of this builder passed
      // "--sandbox workspace-write --approve-for-me" together, reasoning that the
      // sandbox should be explicit. Every argv-shape assertion above passed --
      // they check the string, and nothing in a string knows two flags are
      // mutually exclusive. Executing the built argv against the real binary
      // returned exit 2:
      //   error: the argument '--sandbox <SANDBOX_MODE>' cannot be used with
      //   '--approve-for-me'
      // --approve-for-me already routes approvals through automatic review under
      // the workspace-write sandbox, so it carries the policy on its own.
      expect(command).toContain("--approve-for-me");
      expect(command).not.toContain("--sandbox");
    });
  });

  test("the codex review family gets review_worker rather than implementation_worker", () => {
    const root = makeTempDir();
    const codexBin = writeExecutable(root, "codex");

    withTempEnv({ DATACORE_CODEX_BIN: codexBin }, () => {
      const [command] = codexWorkerCommand("codex-review@gpt-6.1-sol", "PROMPT", undefined, makeClaudeConfig());
      expect(command[command.indexOf("-m") + 1]).toBe("gpt-6.1-sol");
      expect(command.join(" ")).toContain("--tool-bundle=review_worker");
      expect(command.join(" ")).not.toContain("--tool-bundle=implementation_worker");
    });
  });

  test("codex task_complexity drives model_reasoning_effort and defaults to high", () => {
    const root = makeTempDir();
    const codexBin = writeExecutable(root, "codex");

    withTempEnv({ DATACORE_CODEX_BIN: codexBin }, () => {
      const config = makeClaudeConfig();
      const [routine] = codexWorkerCommand("codex-worker@gpt-6.1-sol", "PROMPT", "routine", config);
      expect(routine.join(" ")).toContain('model_reasoning_effort="low"');

      const [complex] = codexWorkerCommand("codex-worker@gpt-6.1-sol", "PROMPT", "complex", config);
      expect(complex.join(" ")).toContain('model_reasoning_effort="high"');

      const [unset] = codexWorkerCommand("codex-worker@gpt-6.1-sol", "PROMPT", undefined, config);
      expect(unset.join(" ")).toContain('model_reasoning_effort="high"');
    });
  });

  test("rejects a codex model alias outside the catalog allowlist", () => {
    const root = makeTempDir();
    const codexBin = writeExecutable(root, "codex");

    withTempEnv({ DATACORE_CODEX_BIN: codexBin }, () => {
      // gpt-5.5 is real and the CLI would accept it, but it is not in
      // CODEX_CLI_MODEL_ALIASES, so no registry identity exists for it. A
      // hand-written profile naming it must fail loudly here.
      expect(() =>
        codexWorkerCommand("codex-worker@gpt-5.5", "PROMPT", undefined, makeClaudeConfig()),
      ).toThrow(/Unsupported Codex model alias/);
    });
  });

  test("buildDispatchCommand routes both codex families to the codex branch", () => {
    const root = makeTempDir();
    const codexBin = writeExecutable(root, "codex");

    withTempEnv({ DATACORE_CODEX_BIN: codexBin }, () => {
      const config = makeClaudeConfig();
      for (const agentId of ["codex-worker@gpt-6.1-sol", "codex-review@gpt-6-luna", "codex-worker@gpt-6-luna", "codex-review@gpt-6.1-sol"]) {
        const [command, , cli] = buildDispatchCommand(
          {
            agent_id: agentId,
            project: "datacore-platform",
            summary: "Smoke test",
            task_id: "datacore-platform-codex-001",
            task_type: "implementation",
          },
          config,
        );
        expect(cli).toBe("codex");
        expect(command).toContain("exec");
        expect(command).toContain("--skip-git-repo-check");
      }
    });
  });

  test("buildDispatchCommand routes both worker families to the native Claude Code branch", () => {
    const root = makeTempDir();
    const claudeBin = writeExecutable(root, "claude");

    withTempEnv({ DATACORE_CLAUDE_CODE_BIN: claudeBin }, () => {
      const config = makeClaudeConfig();
      for (const agentId of ["claude-worker@opus", "claude-review@haiku"]) {
        const [command, , cli] = buildDispatchCommand(
          {
            agent_id: agentId,
            project: "datacore-platform",
            summary: "Smoke test",
            task_id: "datacore-platform-claude-code-001",
            task_type: "implementation",
          },
          config,
        );

        // Falling through to genericCommand would resolve a binary named
        // "claude-code" (which does not exist; the binary is "claude") and
        // would attach no MCP config at all.
        expect(cli).toBe("claude-code");
        expect(command).toContain("--strict-mcp-config");
        expect(command[0]).toBe(claudeBin);
      }
    });
  });
});
