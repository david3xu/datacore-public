import { dispatchCommand } from "./command-dispatch";
import { handleMcpAssertionCommand } from "./assertion-mcp-commands";
import { handleTeamStateAssertionCommand } from "./assertion-team-state-commands";

export async function handleAssertionCommand(command: string | undefined, rest: readonly string[]): Promise<number | undefined> {
  return dispatchCommand([
    handleMcpAssertionCommand,
    async (nextCommand) => handleTeamStateAssertionCommand(nextCommand),
  ], command, rest);
}
