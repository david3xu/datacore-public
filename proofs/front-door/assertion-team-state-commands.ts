import { assertCloseReadyHttpTeamState, assertNegativeTeamState, assertPositiveTeamState, assertReworkHttpTeamState } from "./assertions";
import { parseStdinJson } from "./common";

export async function handleTeamStateAssertionCommand(command: string | undefined): Promise<number | undefined> {
  if (command === "assert-positive-team-state") {
    assertPositiveTeamState(await parseStdinJson());
    return 0;
  }
  if (command === "assert-negative-team-state") {
    assertNegativeTeamState(await parseStdinJson());
    return 0;
  }
  if (command === "assert-rework-http-team-state") {
    assertReworkHttpTeamState(await parseStdinJson());
    return 0;
  }
  if (command === "assert-close-ready-http-team-state") {
    assertCloseReadyHttpTeamState(await parseStdinJson());
    return 0;
  }
  return undefined;
}
