import { parseFlagArgs } from "../shared/cli-args.ts";
import {
  COMPRESSION_SOURCES,
  MEMORY_KINDS,
  MEMORY_EVENT_TYPES,
  PHASES,
  REDACTION_STATES,
} from "../shared/memory-vocabulary.ts";
import { runtimeArgsFrom } from "../shared/runtime-args.ts";
import type { CaptureArgs } from "./types.ts";

export function parseArgs(argv: readonly string[], env = process.env): CaptureArgs {
  const parsed = parseFlagArgs(argv, {
    booleans: ["dry_run", "strict"],
    allowed: {
      type: MEMORY_EVENT_TYPES,
      memory_kind: MEMORY_KINDS,
      phase: PHASES,
      compression_source: COMPRESSION_SOURCES,
      redaction_state: REDACTION_STATES,
    },
  });
  const runtime = runtimeArgsFrom(parsed, env);
  return {
    ...parsed,
    ...runtime,
  } as CaptureArgs;
}
