import type { JsonObject } from "@datacore/runtime-contracts/json";
import { RUNTIME_EVENTS_PATH } from "@datacore/runtime-contracts/runtime-http-paths";
import { booleanFlagValue } from "../shared/cli-args.ts";
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { prettyJson } from "@datacore/workspace-tooling/json";
import { normalizeRuntimeUrl } from "../shared/runtime-url.ts";

import { parseArgs } from "./args.ts";
import { buildBriefingEvent } from "./briefing.ts";
import { postJson } from "../shared/runtime-client.ts";
import { fetchSourceEvents } from "./source-events.ts";
import type { CompressArgs } from "./types.ts";

function strictRequested(argv: readonly string[]): boolean {
  let strict = false;
  for (const token of argv) {
    if (token === "--strict") strict = true;
    else if (token.startsWith("--strict=")) strict = booleanFlagValue(token.slice("--strict=".length));
  }
  return strict;
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  let args: CompressArgs;
  let briefing: JsonObject;
  try {
    args = parseArgs(argv);
    const events = await fetchSourceEvents(args);
    if (events.length === 0) {
      throw new Error("No source observations matched the compression filters.");
    }
    briefing = buildBriefingEvent(events, args);
  } catch (error) {
    const strict = strictRequested(argv);
    console.error(`memory compression: failed to build briefing: ${errorMessage(error)}`);
    return strict ? 1 : 0;
  }

  if (args.dry_run) {
    console.log(prettyJson(briefing));
    return 0;
  }

  try {
    const baseUrl = normalizeRuntimeUrl(args.runtime_url);
    const response = await postJson(`${baseUrl}${RUNTIME_EVENTS_PATH}`, args.token, briefing, args.timeout);
    console.log(JSON.stringify(response));
    return 0;
  } catch (error) {
    console.error(`memory compression: Runtime write failed: ${errorMessage(error)}`);
    return args.strict ? 1 : 0;
  }
}

if (import.meta.main) {
  process.exit(await main());
}
