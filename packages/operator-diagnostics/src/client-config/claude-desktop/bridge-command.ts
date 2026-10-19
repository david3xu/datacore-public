import { resolveCommandCandidates } from "@datacore/workspace-tooling/resolve-binary";
import { resolveRuntimeBaseUrlFromEnv, runtimeMcpUrlForBaseUrl } from "../../http/urls.ts";
import { ensureClaudeDesktopToken, loadClientTokens } from "./env";

export interface BridgeRunOptions {
  readonly rootDir: string;
  readonly tokenEnvPath: string;
  readonly env: NodeJS.ProcessEnv;
  readonly commandCandidates: readonly string[];
}

interface BridgeCommand {
  readonly command: readonly string[];
}

function resolveFirstCommand(candidates: readonly string[], env: NodeJS.ProcessEnv): string {
  const resolved = resolveCommandCandidates(candidates, {
    environmentPath: env.PATH ?? "",
    expandHome: false,
    loginShellFallback: false,
  });
  if (resolved) {
    return resolved;
  }
  throw new Error("Claude Desktop Datacore bridge requires npx for mcp-remote.");
}

function resolveRuntimeMcpUrl(env: NodeJS.ProcessEnv): string {
  return env.DATACORE_RUNTIME_MCP_URL || runtimeMcpUrlForBaseUrl(resolveRuntimeBaseUrlFromEnv(env));
}

export function createBridgeCommand(options: BridgeRunOptions): BridgeCommand {
  const tokens = loadClientTokens(options.tokenEnvPath);
  ensureClaudeDesktopToken(tokens, options.tokenEnvPath);
  const npxCommand = resolveFirstCommand(options.commandCandidates, options.env);
  return {
    command: [
      npxCommand,
      "-y",
      "mcp-remote",
      resolveRuntimeMcpUrl(options.env),
      "--transport",
      "http-only",
      "--allow-http",
      "--header",
      `Authorization:Bearer ${tokens.claudeDesktopToken}`,
    ],
  };
}
