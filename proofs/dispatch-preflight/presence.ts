import { existsSync } from "node:fs";

import {
  WORKER_FLEET_STATE_SOURCE_FILE,
  WORKER_FLEET_STATE_SOURCE_MISSING,
  WORKER_FLEET_STATE_SOURCE_TABLE,
} from "@datacore/runtime-contracts/worker-fleet-state";

import { asObject, callTool } from "../shared/mcp.ts";
import type { ProofOptions } from "./types";

/**
 * ADR 0028 gate: presence must resolve with no presence file present at all.
 *
 * This is the assertion that makes dropping the worker-registry and
 * worker-presence Key Vault mounts safe. Until presence resolves from Runtime
 * table state, removing those mounts leaves a hosted Runtime with no presence
 * source at all, and the symptom -- every worker reported not live -- is
 * identical to an idle fleet. So the proof checks the source that answered, not
 * merely that an answer came back.
 */

export interface PresenceSourceAssertion {
  readonly configured_presence_path: string;
  readonly file_present: boolean;
  readonly live_count: number;
  readonly source: string;
}

function readPresenceSource(content: Record<string, unknown>): Record<string, unknown> {
  const workers = content.workers;
  if (workers === undefined || workers === null) {
    throw new Error("get_workers returned no workers field.");
  }
  const presence = content.presence_source ?? content.presenceSource;
  if (presence === undefined || presence === null) {
    throw new Error(
      "get_workers returned no presence_source; Runtime is older than ADR 0028 or the projection dropped it.",
    );
  }
  return asObject(presence, "get_workers.presence_source");
}

export async function assertPresenceResolvesWithoutFile(
  options: ProofOptions,
  id: number,
): Promise<PresenceSourceAssertion> {
  const configuredPath = (process.env.DATACORE_WORKER_PRESENCE_PATH ?? "").trim();
  if (!configuredPath) {
    throw new Error(
      "DATACORE_WORKER_PRESENCE_PATH is not set, so this proof cannot tell a table-resolved read from a file-resolved one.",
    );
  }

  const filePresent = existsSync(configuredPath);
  const content = await callTool(options, id, "get_workers", {
    project: options.project,
    source: options.source,
    state: "all",
  });

  const presence = readPresenceSource(content as Record<string, unknown>);
  const source = String(presence.source ?? "");
  const liveCount = Number(presence.live_count ?? presence.liveCount ?? 0);

  if (filePresent) {
    // Not a failure: a local install legitimately has the file. Assert only that
    // the answer names a source, so the field cannot quietly disappear.
    if (source !== WORKER_FLEET_STATE_SOURCE_TABLE && source !== WORKER_FLEET_STATE_SOURCE_FILE) {
      throw new Error(
        `get_workers reported presence source ${JSON.stringify(source)}, expected one of table or file while the presence file exists at ${configuredPath}.`,
      );
    }
  } else {
    if (source === WORKER_FLEET_STATE_SOURCE_MISSING) {
      throw new Error(
        `No presence file at ${configuredPath} and Runtime resolved presence as missing. This is exactly the hosted failure ADR 0028 removes: dropping the Key Vault mounts is not safe until this resolves from table state.`,
      );
    }
    if (source !== WORKER_FLEET_STATE_SOURCE_TABLE) {
      throw new Error(
        `No presence file at ${configuredPath} but presence resolved from ${JSON.stringify(source)} rather than Runtime table state.`,
      );
    }
  }

  return {
    configured_presence_path: configuredPath,
    file_present: filePresent,
    live_count: liveCount,
    source,
  };
}
