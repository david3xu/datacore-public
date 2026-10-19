import { dispatchCommand } from "./command-dispatch";
import { handleHttpUtilityCommand } from "./utility-http-commands";
import { handleMcpUtilityCommand } from "./utility-mcp-commands";
import { handleProofUtilityCommand } from "./utility-proof-commands";

export async function handleUtilityCommand(command: string | undefined, rest: readonly string[]): Promise<number | undefined> {
  return dispatchCommand([handleProofUtilityCommand, handleMcpUtilityCommand, handleHttpUtilityCommand], command, rest);
}
