// Builds command lines for official worker CLIs and the generic fallback.
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { mcpToolBundlesForDatacoreRoleAgent } from "@datacore/runtime-contracts/role-skills";
import {
  isCatalogModelAliasForCli,
  requireCatalogWorkerModel,
  resolveCommand,
  resolveWorkerIdentity,
  resolveWorkerBinary,
  shellQuote,
} from "./cli-resolver";

const DEFAULT_REASONING_EFFORT = "high";

/** Maps the shared task-complexity vocabulary to the CLI reasoning effort. */
export function reasoningEffortForTaskComplexity(taskComplexity?: string): string | undefined {
  switch (taskComplexity?.trim()) {
    case "routine":
      return "low";
    case "standard":
      return "medium";
    case "complex":
      return "high";
    case undefined:
    case "":
      return DEFAULT_REASONING_EFFORT;
    default:
      return undefined;
  }
}

/** Explicit per-model operator choices override the coarse complexity default. */
export function codexReasoningEffortForTask(model: string, taskComplexity?: string): string | undefined {
  const raw = process.env.DATACORE_CODEX_REASONING_EFFORT_BY_MODEL?.trim();
  if (!raw) return reasoningEffortForTaskComplexity(taskComplexity);
  const choices: unknown = JSON.parse(raw);
  if (!choices || typeof choices !== "object" || Array.isArray(choices)) {
    throw new Error("DATACORE_CODEX_REASONING_EFFORT_BY_MODEL must be a JSON object.");
  }
  const allowed = new Set(["none", "low", "medium", "high", "xhigh", "max"]);
  for (const [alias, effort] of Object.entries(choices)) {
    if (!isCatalogModelAliasForCli(alias, "codex") || typeof effort !== "string" || !allowed.has(effort)) {
      throw new Error("DATACORE_CODEX_REASONING_EFFORT_BY_MODEL contains an unsupported model or effort.");
    }
  }
  const selected = (choices as Record<string, string>)[model];
  return selected ?? reasoningEffortForTaskComplexity(taskComplexity);
}

export interface CliCommandConfig {
  readonly cliWorkerRoot: string;
  readonly legacyDispatchScript?: string;
  readonly logDir: string;
}

type NativeWorkerToolBundle = "implementation_worker" | "review_worker";

function nativeWorkerBridge(
  agentId: string,
  config: CliCommandConfig,
  cliName: string,
): { readonly path: string; readonly toolBundle: NativeWorkerToolBundle } {
  const path = join(config.cliWorkerRoot, "support", "datacore-local-mcp-bridge.sh");
  if (!existsSync(path)) {
    throw new Error(`Missing Datacore MCP bridge for ${cliName} worker: ${path}`);
  }

  const toolBundle = mcpToolBundlesForDatacoreRoleAgent(agentId)?.[0];
  if (toolBundle !== "implementation_worker" && toolBundle !== "review_worker") {
    throw new Error(`Worker ${JSON.stringify(agentId)} has no implementation or review MCP tool bundle.`);
  }

  return { path, toolBundle };
}

/** Builds argv for the official AgY CLI using the selected model and effort. */
export function agyCommand(
  agentId: string,
  prompt: string,
  taskComplexity?: string,
): readonly [command: readonly string[], launcher: string, cli: string, modelAlias: string] {
  const { cli, family, modelAlias: alias } = requireCatalogWorkerModel(agentId, "agy", "AgY");
  const agyBin = resolveWorkerBinary(family, cli);
  if (!agyBin) {
    throw new Error(`${cli} is not installed or not on PATH.`);
  }

  const command: string[] = [
    agyBin,
    "--print",
    prompt,
    "--dangerously-skip-permissions",
    "--output-format",
    "text",
  ];

  command.push("--model", alias);

  const effort = reasoningEffortForTaskComplexity(taskComplexity);
  if (effort) {
    command.push("--effort", effort);
  }

  return [command, cli, cli, alias] as const;
}

/**
 * Dispatch command for the native Claude Code worker families
 * (claude-worker@<model>, claude-review@<model>).
 *
 * Shares the transport shape with buildClaudeCodeLifecycleOperatorCommand below --
 * headless -p, bypassed permissions, and an inline Datacore MCP bridge config --
 * but differs in the two ways that matter for a fleet worker:
 *
 *  1. --model is ALWAYS passed, from the identity's own alias. Without it the CLI
 *     inherits the host operator's default model, which Datacore does not control
 *     and which can be Fable (credit-metered, and therefore spend outside both the
 *     Azure spend band and the pricing table). See the worker catalog's
 *     Claude Code model aliases.
 *  2. The MCP tool bundle is role-derived rather than hardcoded, so the review
 *     family gets review_worker and the implementation family gets
 *     implementation_worker -- matching what role-skills.ts grants the identity.
 *     A mismatch here would be granted-but-unusable tooling, the same failure the
 *     front-door proof hit.
 */
/**
 * Claude Code built-ins whose names collide with Datacore's task vocabulary.
 * They address Claude Code's own in-session task registry, so a worker that
 * picks one instead of mcp__datacore__update_task silently fails to record its
 * outcome. `Task`, `TaskOutput` and `TaskStop` are left alone: those drive
 * subagent orchestration and do not collide with the lifecycle.
 */
export const CLAUDE_CODE_DISALLOWED_BUILTIN_TASK_TOOLS = [
  "TaskCreate",
  "TaskGet",
  "TaskList",
  "TaskUpdate",
] as const;

export function buildClaudeCodeWorkerCommand(
  agentId: string,
  prompt: string,
  taskComplexity: string | undefined,
  config: CliCommandConfig,
): readonly [command: readonly string[], launcher: string, cli: string, modelAlias: string] {
  const { modelAlias: alias } = requireCatalogWorkerModel(agentId, "claude-code", "Claude Code");
  // The catalog is the second gate after identity generation: hand-written
  // executor profiles cannot request a CLI-accepted but unregistered alias.
  const claudeBin = resolveCommand(
    process.env.DATACORE_CLAUDE_CODE_BIN || "",
    join(homedir(), "bin", "claude"),
    "claude",
  );
  if (!claudeBin) {
    throw new Error("claude is not installed or not on PATH.");
  }
  const { path: bridgePath, toolBundle } = nativeWorkerBridge(agentId, config, "Claude Code");
  const mcpConfig = JSON.stringify({
    mcpServers: {
      datacore: {
        command: bridgePath,
        args: [`--agent-id=${agentId}`, `--tool-bundle=${toolBundle}`],
      },
    },
  });
  const command = [
    claudeBin,
    "-p",
    "--model",
    alias,
    // Claude Code ships built-in agent-task tools whose names collide with
    // Datacore's lifecycle vocabulary: TaskUpdate, TaskCreate, TaskGet, TaskList.
    // A worker told to "call update_task" reaches for the built-in TaskUpdate,
    // gets "Task not found" because it addresses Claude Code's own task registry,
    // and exits 0 having done the work but recorded no outcome. The task then
    // stays runnable, its lease expires, and a second worker redoes finished
    // work. Observed on claude-trace-probe-20260828 and almost certainly the
    // cause of the earlier lost outcomes. Removing them leaves only
    // mcp__datacore__* for anything task-shaped.
    //
    // ORDER MATTERS: --disallowed-tools is variadic, so it must be followed by
    // another flag. Placed immediately before the trailing prompt it consumes
    // the prompt as tool names and the CLI exits with "Input must be provided".
    "--disallowed-tools",
    ...CLAUDE_CODE_DISALLOWED_BUILTIN_TASK_TOOLS,
    "--permission-mode",
    "bypassPermissions",
    "--mcp-config",
    mcpConfig,
    "--strict-mcp-config",
  ];
  // `claude -p` prints only the worker's final message, so a Claude run log held
  // a report and no trace: no tool calls, no intermediate steps, nothing showing
  // HOW the work was done. Codex streams its whole session by default, so the two
  // families produced wildly different evidence -- 2KB against 111KB for
  // comparable work. stream-json emits system/init, each assistant turn, every
  // tool call and its result, and a terminal result event.
  //
  // Nothing in the bridge parses worker stdout; it is teed to the run log only,
  // so the format is free to change. Set DATACORE_CLAUDE_TRACE=0 to fall back to
  // plain text if a run log ever needs to be human-read directly.
  if ((process.env.DATACORE_CLAUDE_TRACE?.trim() || "1") !== "0") {
    command.push("--output-format", "stream-json", "--verbose");
  }
  const effort = reasoningEffortForTaskComplexity(taskComplexity);
  if (effort) {
    command.push("--effort", effort);
  }
  command.push(prompt);
  return [command, "claude-code", "claude-code", alias] as const;
}

/**
 * Build the argv for an official-Codex-CLI dispatch.
 *
 * Mirrors buildClaudeCodeWorkerCommand, with three deliberate differences forced by
 * the CLI rather than by preference:
 *
 *  1. `codex exec` is the non-interactive subcommand; there is no `-p` equivalent.
 *  2. MCP servers are config, not a flag: there is no `--mcp-config`. The `-c`
 *     override takes a dotted TOML path, so the bridge injects the Datacore stdio
 *     server as `mcp_servers.datacore.*` for this invocation only, leaving the
 *     operator's ~/.codex/config.toml untouched.
 *  3. Autonomy is `--approve-for-me` alone, NOT
 *     `--dangerously-bypass-approvals-and-sandbox`. The bypass flag is the literal
 *     analogue of Claude Code's bypassPermissions, but the CLI documents it as
 *     "intended solely for running in environments that are externally sandboxed"
 *     and the host worker bridge runs on the operator's own machine, which is not.
 *     --approve-for-me routes approvals through automatic review under the
 *     workspace-write sandbox, so a dispatched worker still edits its checkout
 *     without a prompt. It must NOT be combined with an explicit --sandbox: the
 *     CLI rejects that pair.
 */
/**
 * Environment variables a codex worker's Datacore MCP server must receive.
 * datacore-hosted-mcp-bridge (the helper behind
 * support/datacore-local-mcp-bridge.sh) exits without both. Forwarded by name
 * via `mcp_servers.datacore.env_vars`; see buildCodexWorkerCommand.
 */
export const CODEX_MCP_FORWARDED_ENV_VARS = Object.freeze([
  "DATACORE_RUNTIME_URL",
  "DATACORE_RUNTIME_BEARER_TOKEN",
] as const);

/**
 * The environment a dispatched worker process starts with.
 *
 * DATACORE_AGENT_ID: the universal agent contract tells a CLI worker to use it
 * as its `source`, falling back to unknown-<host>-<pid> when unset. The bridge
 * never set it, so every dispatched worker's own log_event writes were refused
 * by the Runtime ("Authenticated agent cannot write events for a different
 * source") -- visible on dcp2 once refused tool calls were logged
 * (codex-worker@gpt-5.6-luna, 2026-09-24). The dispatched identity is known
 * here, and it is the identity the worker's token authenticates as.
 */
export function buildWorkerSpawnEnv(
  baseEnv: NodeJS.ProcessEnv,
  agentId: string,
  workerSessionId: string,
  parentSessionId: string | null,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...baseEnv,
    DATACORE_AGENT_ID: agentId,
    DATACORE_WORKER_SESSION_ID: workerSessionId,
  };
  if (parentSessionId !== null && parentSessionId.trim().length > 0) {
    env.DATACORE_PARENT_WORKER_SESSION_ID = parentSessionId;
  }
  return env;
}

export function buildCodexWorkerCommand(
  agentId: string,
  prompt: string,
  taskComplexity: string | undefined,
  config: CliCommandConfig,
): readonly [command: readonly string[], launcher: string, cli: string, modelAlias: string] {
  const { modelAlias: alias } = requireCatalogWorkerModel(agentId, "codex", "Codex");
  // Model selection comes from the same catalog as registry identities, so a
  // hand-written executor profile cannot dispatch a slug the registry never minted.
  // The dcp2 identity is bound to a minted token, but --model overrides
  // config.toml. Overrides use the catalog's Codex aliases; changing the CLI
  // model does not change the authenticated identity.
  const modelOverride = process.env.DATACORE_CODEX_MODEL_OVERRIDE?.trim();
  if (modelOverride && !isCatalogModelAliasForCli(modelOverride, "codex")) {
    throw new Error(
      `DATACORE_CODEX_MODEL_OVERRIDE ${JSON.stringify(modelOverride)} is not in the Codex model override allowlist.`,
    );
  }
  const model = modelOverride || alias;
  const codexBin = resolveCommand(
    process.env.DATACORE_CODEX_BIN || "",
    join(homedir(), ".local", "bin", "codex"),
    "codex",
  );
  if (!codexBin) {
    throw new Error("codex is not installed or not on PATH.");
  }
  const { path: bridgePath, toolBundle } = nativeWorkerBridge(agentId, config, "Codex");
  const command = [
    codexBin,
    "exec",
    // Project workspaces may contain child repos without being git repos.
    "--skip-git-repo-check",
    "-m",
    model,
    // --approve-for-me ALREADY implies the workspace-write sandbox ("route
    // approval requests through automatic review using the workspace-write
    // sandbox"), and the CLI rejects the pair outright:
    //   error: the argument '--sandbox <SANDBOX_MODE>' cannot be used with
    //   '--approve-for-me'
    // Passing both was caught only by executing the built argv against the real
    // binary -- an argv-shape unit test asserts the string and passes happily,
    // because nothing in it knows the two flags are mutually exclusive.
    "--approve-for-me",
    // Task evidence and lifecycle updates require Datacore. An optional MCP
    // server can be silently omitted after failed or slow initialization.
    "-c",
    "mcp_servers.datacore.enabled=true",
    "-c",
    "mcp_servers.datacore.required=true",
    "-c",
    `mcp_servers.datacore.command=${JSON.stringify(bridgePath)}`,
    "-c",
    `mcp_servers.datacore.args=[${JSON.stringify(`--agent-id=${agentId}`)}, ${JSON.stringify(`--tool-bundle=${toolBundle}`)}]`,
    // Codex starts a stdio MCP server with an allowlisted environment only
    // (HOME, LOGNAME, PATH, SHELL, USER, LANG, LC_ALL, TERM, TMPDIR, TZ --
    // codex-rs/rmcp-client DEFAULT_ENV_VARS), not the worker's. The Datacore
    // MCP helper needs the Runtime URL and this worker's bearer token, so it
    // exited at startup and codex silently dropped the server: every codex
    // worker ran without Runtime tools. Luna survived by hand-rolling JSON-RPC;
    // terra could not, never recorded its verdict, and -- briefless -- edited
    // the implementation's file (azure-smoke-e2e-loop-4-review, 2026-09-23).
    //
    // env_vars forwards these by NAME; codex reads the values from its own
    // environment (the bridge spawns it with the full env), so the token never
    // appears on argv. `mcp_servers.<name>.env = {...}` would put it there.
    "-c",
    `mcp_servers.datacore.env_vars=${JSON.stringify([...CODEX_MCP_FORWARDED_ENV_VARS])}`,
  ];
  const effort = codexReasoningEffortForTask(model, taskComplexity);
  if (effort) {
    command.push("-c", `model_reasoning_effort=${JSON.stringify(effort)}`);
  }
  command.push(prompt);
  return [command, "codex", "codex", model] as const;
}

export function buildClaudeCodeLifecycleOperatorCommand(agentId: string, prompt: string, config: CliCommandConfig): readonly [command: readonly string[], launcher: string, cli: string, modelAlias: string] {
  const claudeBin = resolveCommand(
    process.env.DATACORE_CLAUDE_CODE_BIN || "",
    join(homedir(), "bin", "claude"),
    "claude",
  );
  if (!claudeBin) {
    throw new Error("claude is not installed or not on PATH.");
  }
  const bridgePath = join(config.cliWorkerRoot, "support", "datacore-local-mcp-bridge.sh");
  if (!existsSync(bridgePath)) {
    throw new Error(`Missing Datacore MCP bridge for Claude Code lifecycle operator: ${bridgePath}`);
  }
  const mcpConfig = JSON.stringify({
    mcpServers: {
      datacore: {
        command: bridgePath,
        args: [`--agent-id=${agentId}`, "--tool-bundle=lifecycle_operator"],
      },
    },
  });
  return [[
    claudeBin,
    "-p",
    "--permission-mode",
    "bypassPermissions",
    "--mcp-config",
    mcpConfig,
    "--strict-mcp-config",
    "--append-system-prompt",
    "You are Datacore's lifecycle_operator worker. Apply only prepared lifecycle recovery handoffs; do not re-mark, re-judge, implement product changes, or fabricate evidence.",
    prompt,
  ], "claude-code", "claude-code", "lifecycle_operator"] as const;
}

export function buildLegacyDispatchCommand(agentId: string, prompt: string, config: CliCommandConfig): readonly [command: readonly string[], launcher: string, cli: string, modelAlias: string] {
  if (!config.legacyDispatchScript || !existsSync(config.legacyDispatchScript)) {
    throw new Error(`Unsupported worker agent_id: ${agentId}`);
  }
  mkdirSync(config.logDir, { recursive: true });
  const messagePath = join(config.logDir, `datacore-dispatch-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.txt`);
  writeFileSync(messagePath, prompt, "utf8");
  chmodSync(messagePath, 0o600);
  const shellCommand = `trap 'rm -f ${shellQuote(messagePath)}' EXIT INT TERM HUP; exec ${shellQuote(config.legacyDispatchScript)} ${shellQuote(agentId)} --message-file ${shellQuote(messagePath)}`;
  return [["/bin/bash", "-lc", shellCommand], "legacy-dispatch", "legacy-dispatch", agentId] as const;
}

export function genericCommand(agentId: string, prompt: string): readonly [command: readonly string[], launcher: string, cli: string, modelAlias: string] {
  const { family, modelAlias: alias, tool } = resolveWorkerIdentity(agentId);
  const resolved = resolveWorkerBinary(family, tool) || tool;
  // Generic families receive the model identifier explicitly so the CLI
  // does not silently use a different account default.
  return [[resolved, "--model", alias, prompt], tool, tool, alias] as const;
}
