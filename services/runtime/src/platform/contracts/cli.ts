/**
 * CLI subcommand registry. This is the CLI analogue of ROUTE_TABLE for
 * HTTP: one canonical declaration of the shipped operator commands,
 * consumed by the CLI transport, docs generation, and parity tests.
 */

interface CliCommandEntry {
  readonly command: string;
  readonly flags?: string;
  readonly handler: string;
  readonly purpose: string;
  readonly requiresRuntime?: boolean;
}

export const CLI_COMMAND_TABLE: readonly CliCommandEntry[] = [
  {
    command: "status",
    flags: "",
    handler: "status",
    purpose: "Show runtime readiness, adapter health, and event/fact counters.",
    requiresRuntime: true,
  },
  {
    command: "migrate",
    flags: "",
    handler: "migrate",
    purpose: "Apply the selected storage adapter's idempotent startup migration.",
    requiresRuntime: true,
  },
  {
    command: "export-events",
    flags:
      "[--project=<name|*>] [--limit=<n>] [--since=<iso>] [--until=<iso>] [--source=<name>] [--type=<event>] [--output=<path>]",
    handler: "exportEvents",
    purpose: "Export events through the same memory-service read path the HTTP API uses.",
    requiresRuntime: true,
  },
  {
    command: "relevance-projection-rebuild",
    flags: "[--project=<name|*>] [--limit=<n>] [--output=<path>]",
    handler: "relevanceProjectionRebuild",
    purpose: "Backfill or rebuild the optional relevance projection manifest from Runtime events.",
    requiresRuntime: true,
  },
  {
    command: "relevance-projection-status",
    flags: "[--project=<name|*>] [--limit=<n>] [--output=<path>]",
    handler: "relevanceProjectionStatus",
    purpose: "Drift-check the optional relevance projection manifest against Runtime events.",
    requiresRuntime: true,
  },
  {
    command: "agent-create",
    flags: "--agent-id=<id> --scopes=<scope[,scope...]>",
    handler: "agentCreate",
    purpose: "Create a per-agent bearer credential and print the token once.",
    requiresRuntime: true,
  },
  {
    command: "agent-revoke",
    flags: "--agent-id=<id>",
    handler: "agentRevoke",
    purpose: "Revoke an active per-agent bearer credential immediately.",
    requiresRuntime: true,
  },
  {
    command: "agent-list",
    flags: "[--include-revoked]",
    handler: "agentList",
    purpose: "List active per-agent credentials, optionally including revoked ones.",
    requiresRuntime: true,
  },
  {
    command: "rotate-key",
    flags: "--key=<DATACORE_HTTP_API_KEY|DATACORE_ENCRYPTION_KEY|POSTGRES_PASSWORD> [--env-file=.env]",
    handler: "rotateKey",
    purpose: "Rotate operator-managed secrets inside an env file.",
  },
  {
    command: "diagnose",
    flags: "[--output=<path>] [--event-limit=<n>] [--log-lines=<n>] [--log-file=<path>]",
    handler: "diagnose",
    purpose: "Create a redacted support bundle with runtime identity, health, ready, env, event-sample, and log-tail snapshots.",
    requiresRuntime: true,
  },
] as const;

export function registeredCliCommands(): Set<string> {
  return new Set(CLI_COMMAND_TABLE.map((entry) => entry.command));
}
