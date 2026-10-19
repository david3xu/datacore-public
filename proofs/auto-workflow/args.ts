import {
  discoverFrontDoorCredentials,
  FRONT_DOOR_CREDENTIAL_ROLES,
  type FrontDoorCredentialRole,
} from "@datacore/operator-diagnostics/basic-local-entry";
import type { ProofOptions } from "./types";

// Pre-existing env-var contract for the runtime URL and direct-token escape
// hatch. Held as named constants so this module has no inline literal env-var
// names — single source of truth for the parser surface. There is no
// local-discovery fallback: the runtime URL must always be supplied,
// explicitly or via these env vars, whether the target is local or hosted.
const RUNTIME_MCP_URL_VAR = "DATACORE_RUNTIME_MCP_URL";
const TOKEN_VAR = "DATACORE_TOKEN";
const CLIENT_TOKEN_ENV_FILE_VAR = "DATACORE_CLIENT_TOKEN_ENV_FILE";
const PROOF_PROJECT_VAR = "DATACORE_PROOF_PROJECT";

const FLAG_RUNTIME_URL = "--runtime-url";
const FLAG_ROLE = "--role";
const FLAG_TOKEN_ENV_FILE = "--token-env-file";
const FLAG_TOKEN = "--token";
const FLAG_SOURCE = "--source";
const FLAG_PROJECT = "--project";
const FLAG_ASSIGNED_TO = "--assigned-to";

function readArg(argv: readonly string[], name: string): string | undefined {
  const index = argv.indexOf(name);
  if (index === -1) return undefined;
  const value = argv[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`${name} requires a value.`);
  return value;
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
  const role = readArg(argv, FLAG_ROLE);
  const tokenEnvFile = readArg(argv, FLAG_TOKEN_ENV_FILE) ?? process.env[CLIENT_TOKEN_ENV_FILE_VAR];
  const explicitToken = readArg(argv, FLAG_TOKEN) ?? process.env[TOKEN_VAR];
  const explicitSource = readArg(argv, FLAG_SOURCE);

  if (role) {
    if (!isFrontDoorRole(role)) {
      throw new Error(`${FLAG_ROLE} must be one of: ${listKnownRoles()}`);
    }
    if (explicitToken || explicitSource) {
      throw new Error(
        `${FLAG_ROLE} is incompatible with ${FLAG_TOKEN} or ${FLAG_SOURCE}. Use one credential path: ` +
          `either ${FLAG_ROLE} <role> with ${FLAG_TOKEN_ENV_FILE} <path>, or ${FLAG_TOKEN} <token> with ${FLAG_SOURCE} <agent-id>.`,
      );
    }
    if (!tokenEnvFile) {
      throw new Error(
        `${FLAG_ROLE} <role> requires ${FLAG_TOKEN_ENV_FILE} <path> or the ${CLIENT_TOKEN_ENV_FILE_VAR} env var.`,
      );
    }
    const creds = discoverFrontDoorCredentials(role, tokenEnvFile);
    return { token: creds.token, source: creds.agentId };
  }

  if (!explicitToken) {
    throw new Error(
      `Front-door credentials are required. Either pass ${FLAG_ROLE} <role> with ${FLAG_TOKEN_ENV_FILE} <path>, ` +
        `or pass ${FLAG_TOKEN} <token> (or set ${TOKEN_VAR}) with ${FLAG_SOURCE} <agent-id>. ` +
        `Known roles: ${listKnownRoles()}.`,
    );
  }
  if (!explicitSource) {
    throw new Error(
      `${FLAG_SOURCE} <agent-id> is required when using ${FLAG_TOKEN} directly so the runtime auth pairing is explicit. ` +
        "It must match the agent-id the token was issued for.",
    );
  }
  return { token: explicitToken, source: explicitSource };
}

/**
 * Parse CLI argv into `ProofOptions`. `--runtime-url` (or
 * `DATACORE_RUNTIME_MCP_URL`) is always required — there is no
 * auto-discovery fallback. A local run supplies the local Runtime's URL
 * explicitly (e.g. resolved by the caller from the active workspace's
 * generated config) exactly the same way a hosted run supplies the
 * hosted Runtime's URL; the parser itself carries no notion of "local".
 */
export function parseOptions(argv: readonly string[]): ProofOptions {
  const project = readArg(argv, FLAG_PROJECT) ?? process.env[PROOF_PROJECT_VAR];
  if (!project?.trim()) throw new Error(`${FLAG_PROJECT} or ${PROOF_PROJECT_VAR} is required`);
  const assignedTo = readArg(argv, FLAG_ASSIGNED_TO);

  const runtimeUrl = readArg(argv, FLAG_RUNTIME_URL) ?? process.env[RUNTIME_MCP_URL_VAR];
  if (!runtimeUrl) throw new Error(`${FLAG_RUNTIME_URL} or ${RUNTIME_MCP_URL_VAR} is required.`);

  const { token, source } = resolveCredentials(argv);
  return { project: project.trim(), assignedTo, runtimeUrl, token, source };
}
