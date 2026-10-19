import { randomUUID } from "node:crypto";
import {
  discoverFrontDoorCredentials,
  FRONT_DOOR_CREDENTIAL_ROLES,
  type FrontDoorCredentialRole,
} from "@datacore/operator-diagnostics/basic-local-entry";
import { defaultProfileAiWorkerProfiles } from "@datacore/platform-contracts/ai-worker-catalog";
import type { ProofOptions } from "./types";

// Pre-existing env-var contract for the runtime URL, direct-token escape
// hatch, and dispatch-preflight specifics. Held as named constants so this
// module has no inline literal env-var names.
const RUNTIME_MCP_URL_VAR = "DATACORE_RUNTIME_MCP_URL";
const TOKEN_VAR = "DATACORE_TOKEN";
const CLIENT_TOKEN_ENV_FILE_VAR = "DATACORE_CLIENT_TOKEN_ENV_FILE";
const DATACORE_HOME_VAR = "DATACORE_HOME";
const PROOF_PROJECT_VAR = "DATACORE_PROOF_PROJECT";

// Use a declared default-profile implementation identity. Registry families can
// be selectable without having a default model, so the all-model registry is not
// an appropriate source for a default assignee.
function defaultMatchingAssignedTo(): string {
  const worker = defaultProfileAiWorkerProfiles().find((entry) => entry.phases.includes("implementation"));
  if (!worker) {
    throw new Error("AI_WORKER_CATALOG has no default-profile worker declaring the implementation phase.");
  }
  return worker.agent_id;
}
const DEFAULT_MATCHING_ASSIGNED_TO = defaultMatchingAssignedTo();

function readArg(argv: readonly string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  if (i === -1) return undefined;
  const v = argv[i + 1];
  if (!v || v.startsWith("--")) throw new Error(`${name} requires a value.`);
  return v;
}

function isFrontDoorRole(value: string): value is FrontDoorCredentialRole {
  return FRONT_DOOR_CREDENTIAL_ROLES.some((entry) => entry.role === value);
}

function listKnownRoles(): string {
  return FRONT_DOOR_CREDENTIAL_ROLES.map((entry) => entry.role).join(", ");
}

interface ResolvedCredentials {
  readonly token: string;
  readonly source: string;
}

function resolveCredentials(argv: readonly string[]): ResolvedCredentials {
  const role = readArg(argv, "--role");
  const tokenEnvFile = readArg(argv, "--token-env-file") ?? process.env[CLIENT_TOKEN_ENV_FILE_VAR];
  const explicitToken = readArg(argv, "--token") ?? process.env[TOKEN_VAR];
  const explicitSource = readArg(argv, "--source");

  if (role) {
    if (!isFrontDoorRole(role)) {
      throw new Error(`--role must be one of: ${listKnownRoles()}`);
    }
    if (explicitToken || explicitSource) {
      throw new Error(
        "--role is incompatible with --token or --source. Use one credential path: " +
          "either --role <role> with --token-env-file <path>, or --token <token> with --source <agent-id>.",
      );
    }
    if (!tokenEnvFile) {
      throw new Error(
        `--role <role> requires --token-env-file <path> or the ${CLIENT_TOKEN_ENV_FILE_VAR} env var.`,
      );
    }
    const creds = discoverFrontDoorCredentials(role, tokenEnvFile);
    return { token: creds.token, source: creds.agentId };
  }

  if (!explicitToken) {
    throw new Error(
      "Front-door credentials are required. Either pass --role <role> with --token-env-file <path>, " +
        `or pass --token <token> (or set ${TOKEN_VAR}) with --source <agent-id>. ` +
        `Known roles: ${listKnownRoles()}.`,
    );
  }
  if (!explicitSource) {
    throw new Error(
      "--source <agent-id> is required when using --token directly so the runtime auth pairing is explicit. " +
        "It must match the agent-id the token was issued for.",
    );
  }
  return { token: explicitToken, source: explicitSource };
}

export function parseOptions(argv: readonly string[]): ProofOptions {
  const runtimeUrl = readArg(argv, "--runtime-url") ?? process.env[RUNTIME_MCP_URL_VAR];
  const datacoreHome = readArg(argv, "--datacore-home") ?? process.env[DATACORE_HOME_VAR];
  const statusScript = readArg(argv, "--status-script");
  const bunPath = readArg(argv, "--bun-path") ?? process.execPath;
  const project = readArg(argv, "--project") ?? process.env[PROOF_PROJECT_VAR];

  if (!runtimeUrl) throw new Error(`--runtime-url or ${RUNTIME_MCP_URL_VAR} is required`);
  if (!datacoreHome) throw new Error(`--datacore-home or ${DATACORE_HOME_VAR} is required`);
  if (!statusScript) throw new Error("--status-script is required (path to deploy/local-edition/support/datacore-status.ts)");
  if (!project?.trim()) throw new Error(`--project or ${PROOF_PROJECT_VAR} is required`);

  const { token, source } = resolveCredentials(argv);

  return {
    bunPath,
    datacoreHome,
    matchingAssignedTo: readArg(argv, "--matching-assigned-to") ?? DEFAULT_MATCHING_ASSIGNED_TO,
    nonMatchingAssignedTo:
      readArg(argv, "--non-matching-assigned-to") ?? `ghost-agent-${randomUUID().slice(0, 8)}`,
    project: project.trim(),
    runtimeUrl,
    source,
    statusScriptPath: statusScript,
    token,
  };
}
