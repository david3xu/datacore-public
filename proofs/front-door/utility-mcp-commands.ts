import { parseArgs, required } from "./common";
import { writeMcpInitialize, writeMcpToolCall, writeMcpToolsList } from "./mcp-client";

export async function handleMcpUtilityCommand(command: string | undefined, rest: readonly string[]): Promise<number | undefined> {
  if (command === "mcp-initialize") {
    const values = parseArgs(rest);
    await writeMcpInitialize(required(values, "runtime-url"), required(values, "token"), required(values, "output"));
    return 0;
  }
  if (command === "mcp-tools-list") {
    const values = parseArgs(rest);
    await writeMcpToolsList(required(values, "runtime-url"), required(values, "token"), required(values, "output"));
    return 0;
  }
  if (command === "mcp-tool-call") {
    const values = parseArgs(rest);
    await writeMcpToolCall(
      required(values, "runtime-url"),
      required(values, "token"),
      required(values, "request-id"),
      required(values, "tool-name"),
      required(values, "arguments-json"),
      required(values, "output"),
    );
    return 0;
  }
  return undefined;
}
