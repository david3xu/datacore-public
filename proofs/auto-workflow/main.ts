import { dispatchCommand } from "./command-dispatch";
import { handleRunCommand } from "./run-command";

const usage = [
  "Usage: proof.ts run --runtime-url <mcp-url> [credentials] [--project <project>] [--assigned-to <agent>]",
  "",
  "The runtime URL is always required, explicitly or via DATACORE_RUNTIME_MCP_URL — there is",
  "no auto-discovery fallback. Local runs resolve it the same way hosted runs do: the caller",
  "supplies it. A local caller typically derives it from the active workspace's generated",
  "config before invoking this proof; this proof itself never inspects docker or assumes local.",
  "",
  "Credentials (pick one path):",
  "  --runtime-url <mcp-url> --role <role> --token-env-file <path>",
  "                                          role-based credential discovery from a generated",
  "                                          client-tokens.env",
  "  --runtime-url <mcp-url> --token <token> --source <agent-id>",
  "                                          explicit paired token + agent-id",
  "",
  "Env-var fallbacks: DATACORE_RUNTIME_MCP_URL, DATACORE_TOKEN, DATACORE_CLIENT_TOKEN_ENV_FILE.",
  "",
  "The proof's preflight stage asserts every required MCP tool is available before any",
  "lifecycle call is made; failure is prefixed [preflight: mcp-surface].",
].join("\n");

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  const [command, ...rest] = argv;
  try {
    const result = await dispatchCommand([handleRunCommand], command, rest);
    if (result !== undefined) return result;
    console.error(usage);
    return 2;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}
