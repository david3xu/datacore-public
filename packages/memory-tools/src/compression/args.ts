import { readOptionalString } from "@datacore/lifecycle-vocabulary";
import { parseFlagArgs } from "../shared/cli-args.ts";
import {
  MEMORY_EVENT_TYPES,
  NON_RAW_REDACTION_STATES,
  PHASES,
} from "../shared/memory-vocabulary.ts";
import { parsePositiveInteger } from "../shared/numeric.ts";
import { runtimeArgsFrom } from "../shared/runtime-args.ts";
import type { CompressArgs } from "./types.ts";

export function parseArgs(argv: readonly string[], env = process.env): CompressArgs {
  const parsed = parseFlagArgs(argv, {
    booleans: ["dry_run", "strict"],
    repeatable: ["event_id"],
    allowed: {
      type: MEMORY_EVENT_TYPES,
      phase: PHASES,
      redaction_state: NON_RAW_REDACTION_STATES,
    },
  });
  const runtime = runtimeArgsFrom(parsed, env);
  const limitValue = readOptionalString(parsed.limit);
  if (!limitValue) throw new Error("--limit must be set explicitly.");
  const limit = parsePositiveInteger(limitValue, "--limit");
  const output_source = readOptionalString(parsed.output_source);
  if (!output_source) throw new Error("--output-source must be set explicitly.");
  const redaction_state = readOptionalString(parsed.redaction_state);
  if (!redaction_state) throw new Error("--redaction-state must be set explicitly.");
  return {
    ...parsed,
    ...runtime,
    limit,
    output_source,
    redaction_state,
    event_id: Array.isArray(parsed.event_id) ? parsed.event_id.map(String) : undefined,
  } as CompressArgs;
}
