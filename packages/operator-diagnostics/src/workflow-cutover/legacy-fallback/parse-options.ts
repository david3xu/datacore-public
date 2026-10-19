import { LOG_LEGACY_FALLBACK_DISPLAY_COMMAND } from "../../script-surface";
import { requireValue } from "@datacore/workspace-tooling/cli-args";

export interface LogLegacyFallbackOptions {
  readonly fallbackLog: string;
  readonly occurredAt?: string;
  readonly source: string;
  readonly detail: string;
  readonly now?: Date;
}

export function usage(): string {
  return `Usage: ${LOG_LEGACY_FALLBACK_DISPLAY_COMMAND} [options] <detail> [source]

Append one fallback incident to the Coordinator cutover fallback log.

Options:
  --fallback-log <path>   NDJSON fallback log path. Defaults to DATACORE_CUTOVER_FALLBACK_LOG.
  --occurred-at <time>    ISO-8601 timestamp. Defaults to current UTC time.
  --source <source>       Incident source. Default: operator.
  --help                  Show this help text.

Environment:
  DATACORE_CUTOVER_FALLBACK_LOG       Default fallback log path.
  DATACORE_CUTOVER_OCCURRED_AT        Default incident timestamp for scripted proof runs.`;
}

export function parseOptions(argv: readonly string[], env: NodeJS.ProcessEnv = process.env): LogLegacyFallbackOptions | "help" {
  let fallbackLog = env.DATACORE_CUTOVER_FALLBACK_LOG ?? "";
  let occurredAt = env.DATACORE_CUTOVER_OCCURRED_AT ?? "";
  let source = "operator";
  let sourceSet = false;
  let detail = "";

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    switch (arg) {
      case "--fallback-log": {
        fallbackLog = requireValue(argv, index, "--fallback-log requires a value");
        index += 1;
        break;
      }
      case "--occurred-at": {
        occurredAt = requireValue(argv, index, "--occurred-at requires a value");
        index += 1;
        break;
      }
      case "--source": {
        source = requireValue(argv, index, "--source requires a value");
        index += 1;
        sourceSet = true;
        break;
      }
      case "--help":
        return "help";
      default:
        if (arg.startsWith("--")) throw new Error(`Unknown option: ${arg}`);
        if (!detail) detail = arg;
        else if (!sourceSet) {
          source = arg;
          sourceSet = true;
        } else {
          throw new Error(`Unexpected extra argument: ${arg}`);
        }
    }
  }

  if (!fallbackLog) throw new Error("DATACORE_CUTOVER_FALLBACK_LOG or --fallback-log is required.");
  if (!detail) throw new Error(`Fallback detail is required.\n${usage()}`);
  return { fallbackLog, occurredAt, source, detail };
}
