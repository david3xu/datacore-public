import { randomUUID } from "node:crypto";
import {
  PREFLIGHT_STATUS_BLOCKED,
  PREFLIGHT_STATUS_OK,
} from "@datacore/runtime-contracts/executor-capability-projection";
import {
  assertBlockedShape,
  assertOkShape,
  createTaskAssignedTo,
  failTask,
  wakeAndCapturePreflight,
} from "./preflight";
import { assertPresenceResolvesWithoutFile } from "./presence";
import { assertProjectionFileExists } from "./projection";
import { assertCliMatches, runCliJson } from "./status-cli";
import type { ProofOptions } from "./types";

export async function runProof(options: ProofOptions): Promise<Record<string, unknown>> {
  const projectionAssertion = assertProjectionFileExists(options);

  const suffix = randomUUID().slice(0, 8);
  const matchingTaskId = `dcp-obs2-r1-ok-${suffix}`;
  const blockedTaskId = `dcp-obs2-r1-blocked-${suffix}`;

  let createdMatching = false;
  let createdBlocked = false;
  try {
    await createTaskAssignedTo(options, 1, matchingTaskId, options.matchingAssignedTo);
    createdMatching = true;
    await createTaskAssignedTo(options, 2, blockedTaskId, options.nonMatchingAssignedTo);
    createdBlocked = true;

    const okOutcome = await wakeAndCapturePreflight(options, 3, matchingTaskId, options.matchingAssignedTo);
    assertOkShape(okOutcome);

    const blockedOutcome = await wakeAndCapturePreflight(options, 4, blockedTaskId, options.nonMatchingAssignedTo);
    assertBlockedShape(blockedOutcome);

    // ADR 0028 gate: presence must resolve with no file present. Runs before the
    // CLI assertion so a table-resolution failure is reported as itself rather
    // than as a downstream status mismatch.
    const presenceAssertion = await assertPresenceResolvesWithoutFile(options, 5);

    const cli = runCliJson(options);
    assertCliMatches(cli, [
      { status: PREFLIGHT_STATUS_OK, task_id: matchingTaskId },
      { status: PREFLIGHT_STATUS_BLOCKED, task_id: blockedTaskId },
    ]);

    return {
      blocked_task: blockedOutcome,
      cli_task_count: cli.tasks.length,
      ok_task: okOutcome,
      presence: presenceAssertion,
      projection: projectionAssertion,
      proof: "dispatch_preflight",
      result: "passed",
    };
  } finally {
    if (createdMatching) {
      try { await failTask(options, 90, matchingTaskId); } catch {}
    }
    if (createdBlocked) {
      try { await failTask(options, 91, blockedTaskId); } catch {}
    }
  }
}
