import { parseArgs, parseStdinJson, required } from "./common";
import { matchesGatewayUsageEvent, matchesNegativeEvents, matchesPositiveEvents, matchesTaskStatus } from "./predicates";

export async function handleQueryMatcherCommand(command: string | undefined, rest: readonly string[]): Promise<number | undefined> {
  if (command === "matches-task-status") {
    const values = parseArgs(rest);
    return matchesTaskStatus(await parseStdinJson(), required(values, "task-id"), required(values, "status"), values.phase ?? "") ? 0 : 1;
  }
  if (command === "matches-positive-events") {
    return matchesPositiveEvents(await parseStdinJson(), required(parseArgs(rest), "task-id")) ? 0 : 1;
  }
  if (command === "matches-negative-events") {
    return matchesNegativeEvents(await parseStdinJson(), required(parseArgs(rest), "task-id")) ? 0 : 1;
  }
  if (command === "matches-gateway-usage-event") {
    const values = parseArgs(rest);
    return matchesGatewayUsageEvent(await parseStdinJson(), required(values, "request-id"), required(values, "task-id"), required(values, "phase")) ? 0 : 1;
  }
  return undefined;
}
