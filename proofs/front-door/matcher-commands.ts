import { dispatchCommand } from "./command-dispatch";
import { handleQueryMatcherCommand } from "./matcher-query-commands";
import { handleWaitMatcherCommand } from "./matcher-wait-commands";

export { fetchRuntimeJson, waitForRuntimeMatch } from "./runtime-wait";

export async function handleMatcherCommand(command: string | undefined, rest: readonly string[]): Promise<number | undefined> {
  return dispatchCommand([handleQueryMatcherCommand, handleWaitMatcherCommand], command, rest);
}
