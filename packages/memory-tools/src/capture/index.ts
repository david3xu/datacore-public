import type { JsonObject } from "@datacore/runtime-contracts/json";
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { readJsonObject, readStdinJson } from "../shared/json-input.ts";
import { prettyJson } from "@datacore/workspace-tooling/json";

import { parseArgs } from "./args.ts";
import { buildEvent } from "./event.ts";
import { postEvent } from "./runtime.ts";
import type { CaptureArgs } from "./types.ts";

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  let args: CaptureArgs;
  let event: JsonObject;
  try {
    args = parseArgs(argv);
    const payload = args.input ? readJsonObject(args.input) : args.content ? {} : await readStdinJson();
    event = buildEvent(payload, args);
  } catch (error) {
    console.error(`memory capture: invalid input: ${errorMessage(error)}`);
    return 2;
  }

  if (args.dry_run) {
    console.log(prettyJson(event));
    return 0;
  }

  try {
    const response = await postEvent(args.runtime_url, args.token, event, args.timeout);
    console.log(JSON.stringify(response));
    return 0;
  } catch (error) {
    console.error(`memory capture: Runtime delivery failed: ${errorMessage(error)}`);
    return args.strict ? 1 : 0;
  }
}

if (import.meta.main) {
  process.exit(await main());
}
