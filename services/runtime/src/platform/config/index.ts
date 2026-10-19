import { ConfigurationError } from "../errors/index.js";
import {
  DEFAULT_SEARCH_BACKEND,
  DEFAULT_STORAGE_BACKEND,
  SEARCH_BACKENDS,
  STORAGE_BACKENDS,
  type SearchBackend,
  type StorageBackend,
} from "../contracts/backends.js";
import { RUNTIME_VERSION } from "../contracts/runtime-identity.js";

const DEFAULT_HTTP_PORT = 43123;
// Stable project values for tests that explicitly enable these guards.
// Neither project is an implicit Runtime gate scope.
export const TASK_EVIDENCE_GATE_CANARY_PROJECT = "auto-workflow-evidence-gate-canary";
export const DEFAULT_TASK_EVIDENCE_GATE_PROJECTS = Object.freeze([] as const);
export const RUNTIME_CURRENT_SOURCE_GATE_CANARY_PROJECT = "auto-workflow-evidence-gate-canary";
export const DEFAULT_RUNTIME_CURRENT_SOURCE_GATE_PROJECTS = Object.freeze([] as const);
export const WORKER_LAUNCHER_PREFLIGHT_CANARY_PROJECT = "auto-workflow-evidence-gate-canary";
const DEFAULT_WORKER_LAUNCHER_PREFLIGHT_GATE_PROJECTS = Object.freeze([
  "*",
] as const);
const WORKER_LAUNCHER_PREFLIGHT_GATE_PROJECTS_ENV =
  "DATACORE_WORKER_LAUNCHER_PREFLIGHT_GATE_PROJECTS";
export const DEFAULT_MCP_SCHEMA_AUDIT_GATE_PROJECTS = Object.freeze([] as const);
const MCP_SCHEMA_AUDIT_GATE_PROJECTS_ENV = "DATACORE_MCP_SCHEMA_AUDIT_GATE_PROJECTS";
export { projectGateIncludes } from "./project-gates.js";

export const DEFAULT_WORKER_PRESENCE_PATH = "/var/lib/datacore/worker-presence.json";
export const DEFAULT_WORKER_REGISTRY_PATH = "/var/lib/datacore/worker-registry.json";
const DEFAULT_RELEVANCE_PROJECTION_MANIFEST_PATH = "/var/lib/datacore/relevance-projection.json";
const SUPPORTED_STORAGE_BACKENDS = new Set<StorageBackend>(STORAGE_BACKENDS);
const SUPPORTED_SEARCH_BACKENDS = new Set<SearchBackend>(SEARCH_BACKENDS);

type RuntimeCurrentSourceStatus = "current-source" | "drifted" | "unknown";

export interface RuntimeCurrentSourceConfig {
  readonly diagnostic?: string;
  readonly image?: string;
  readonly status: RuntimeCurrentSourceStatus;
  readonly version: string;
}

export interface RuntimeConfig {
  readonly databaseUrl: string;
  readonly encryptionKey: string;
  readonly httpApiKey: string;
  readonly httpPort: number;
  readonly mcpSchemaAuditGateProjects?: readonly string[];
  readonly relevanceProjectionEnabled: boolean;
  readonly relevanceProjectionManifestPath: string;
  readonly runtimeCurrentSource: RuntimeCurrentSourceConfig;
  readonly runtimeCurrentSourceGateProjects: readonly string[];
  readonly searchBackend: SearchBackend;
  readonly storageBackend: StorageBackend;
  readonly taskEvidenceGateProjects: readonly string[];
  readonly workerLauncherPreflightGateProjects: readonly string[];
  readonly workerPresencePath?: string;
  readonly workerRegistryPath?: string;
  readonly workflowTemplatesPath?: string;
}

function readRequired(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key]?.trim();
  if (!value) {
    throw new ConfigurationError(
      `Missing required environment variable ${key}.`,
      500,
      { key },
    );
  }

  return value;
}

function readPort(env: NodeJS.ProcessEnv): number {
  const rawPort = env.DATACORE_HTTP_PORT?.trim();
  if (!rawPort) {
    return DEFAULT_HTTP_PORT;
  }

  const parsedPort = Number.parseInt(rawPort, 10);
  if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
    throw new ConfigurationError("DATACORE_HTTP_PORT must be a valid port.", 500, {
      value: rawPort,
    });
  }

  return parsedPort;
}

function readBackend<T extends string>(
  env: NodeJS.ProcessEnv,
  key: "DATACORE_STORAGE_BACKEND" | "DATACORE_SEARCH_BACKEND",
  supportedBackends: Set<T>,
  defaultValue: T,
): T {
  const rawValue = env[key]?.trim() ?? defaultValue;
  if (!supportedBackends.has(rawValue as T)) {
    throw new ConfigurationError(`Unsupported backend for ${key}.`, 500, {
      key,
      value: rawValue,
    });
  }

  return rawValue as T;
}

function readOptionalPath(
  env: NodeJS.ProcessEnv,
  key: "DATACORE_WORKER_PRESENCE_PATH" | "DATACORE_WORKER_REGISTRY_PATH",
  defaultValue: string,
): string {
  const rawValue = env[key]?.trim();
  return rawValue && rawValue.length > 0 ? rawValue : defaultValue;
}

function readOptionalBoolean(
  env: NodeJS.ProcessEnv,
  key: "DATACORE_RELEVANCE_PROJECTION_ENABLED",
  defaultValue: boolean,
): boolean {
  const rawValue = env[key]?.trim().toLowerCase();
  if (!rawValue) {
    return defaultValue;
  }

  if (["1", "true", "yes", "on"].includes(rawValue)) {
    return true;
  }

  if (["0", "false", "no", "off"].includes(rawValue)) {
    return false;
  }

  throw new ConfigurationError(`${key} must be a boolean.`, 500, {
    key,
    value: rawValue,
  });
}

function readRelevanceProjectionManifestPath(env: NodeJS.ProcessEnv): string {
  const rawValue = env.DATACORE_RELEVANCE_PROJECTION_MANIFEST_PATH?.trim();
  return rawValue && rawValue.length > 0
    ? rawValue
    : DEFAULT_RELEVANCE_PROJECTION_MANIFEST_PATH;
}

function readProjectSet(
  env: NodeJS.ProcessEnv,
  key:
    | "DATACORE_RUNTIME_CURRENT_SOURCE_GATE_PROJECTS"
    | "DATACORE_TASK_EVIDENCE_GATE_PROJECTS"
    | typeof MCP_SCHEMA_AUDIT_GATE_PROJECTS_ENV
    | typeof WORKER_LAUNCHER_PREFLIGHT_GATE_PROJECTS_ENV,
  defaultValue: readonly string[],
): readonly string[] {
  const rawValue = env[key]?.trim();
  if (!rawValue) {
    return defaultValue;
  }

  const projects = [
    ...new Set(
      rawValue
        .split(",")
        .map((value) => value.trim())
        .filter((value) => value.length > 0),
    ),
  ];
  if (projects.length === 0) {
    throw new ConfigurationError(`${key} must contain at least one project.`, 500, {
      key,
      value: rawValue,
    });
  }

  return projects;
}

function readRuntimeImage(env: NodeJS.ProcessEnv): string | undefined {
  const image = env.DATACORE_RUNTIME_IMAGE?.trim() || env.DATACORE_IMAGE?.trim();
  return image && image.length > 0 ? image : undefined;
}

function readRuntimeCurrentSourceConfig(env: NodeJS.ProcessEnv): RuntimeCurrentSourceConfig {
  const explicitStatus = env.DATACORE_RUNTIME_CURRENT_SOURCE_STATUS?.trim();
  const image = readRuntimeImage(env);
  if (explicitStatus) {
    if (!["current-source", "drifted", "unknown"].includes(explicitStatus)) {
      throw new ConfigurationError(
        "DATACORE_RUNTIME_CURRENT_SOURCE_STATUS must be one of: current-source, drifted, unknown.",
        500,
        {
          key: "DATACORE_RUNTIME_CURRENT_SOURCE_STATUS",
          value: explicitStatus,
        },
      );
    }

    if (explicitStatus === "drifted" || explicitStatus === "unknown") {
      return {
        diagnostic: "Runtime startup configuration reported the deployed source is not current.",
        image,
        status: explicitStatus,
        version: RUNTIME_VERSION,
      };
    }
  }

  // A positive override is not proof: require the image version/tag below.
  if (!image) {
    return {
      diagnostic:
        "Runtime startup configuration did not include DATACORE_RUNTIME_IMAGE or DATACORE_IMAGE.",
      status: "unknown",
      version: RUNTIME_VERSION,
    };
  }

  const versionTagPrefix = `:${RUNTIME_VERSION}-`;
  if (image.includes(versionTagPrefix)) {
    return {
      image,
      status: "current-source",
      version: RUNTIME_VERSION,
    };
  }

  return {
    diagnostic: `Runtime image ${image} does not include a traceable current-source suffix after version ${RUNTIME_VERSION}.`,
    image,
    status: "drifted",
    version: RUNTIME_VERSION,
  };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): RuntimeConfig {
  return {
    databaseUrl: readRequired(env, "DATACORE_DATABASE_URL"),
    encryptionKey: readRequired(env, "DATACORE_ENCRYPTION_KEY"),
    httpApiKey: readRequired(env, "DATACORE_HTTP_API_KEY"),
    httpPort: readPort(env),
    mcpSchemaAuditGateProjects: readProjectSet(
      env,
      MCP_SCHEMA_AUDIT_GATE_PROJECTS_ENV,
      DEFAULT_MCP_SCHEMA_AUDIT_GATE_PROJECTS,
    ),
    relevanceProjectionEnabled: readOptionalBoolean(
      env,
      "DATACORE_RELEVANCE_PROJECTION_ENABLED",
      false,
    ),
    relevanceProjectionManifestPath: readRelevanceProjectionManifestPath(env),
    runtimeCurrentSource: readRuntimeCurrentSourceConfig(env),
    runtimeCurrentSourceGateProjects: readProjectSet(
      env,
      "DATACORE_RUNTIME_CURRENT_SOURCE_GATE_PROJECTS",
      DEFAULT_RUNTIME_CURRENT_SOURCE_GATE_PROJECTS,
    ),
    searchBackend: readBackend(
      env,
      "DATACORE_SEARCH_BACKEND",
      SUPPORTED_SEARCH_BACKENDS,
      DEFAULT_SEARCH_BACKEND,
    ),
    storageBackend: readBackend(
      env,
      "DATACORE_STORAGE_BACKEND",
      SUPPORTED_STORAGE_BACKENDS,
      DEFAULT_STORAGE_BACKEND,
    ),
    taskEvidenceGateProjects: readProjectSet(
      env,
      "DATACORE_TASK_EVIDENCE_GATE_PROJECTS",
      DEFAULT_TASK_EVIDENCE_GATE_PROJECTS,
    ),
    workerLauncherPreflightGateProjects: readProjectSet(
      env,
      WORKER_LAUNCHER_PREFLIGHT_GATE_PROJECTS_ENV,
      DEFAULT_WORKER_LAUNCHER_PREFLIGHT_GATE_PROJECTS,
    ),
    workerPresencePath: readOptionalPath(
      env,
      "DATACORE_WORKER_PRESENCE_PATH",
      DEFAULT_WORKER_PRESENCE_PATH,
    ),
    workerRegistryPath: readOptionalPath(
      env,
      "DATACORE_WORKER_REGISTRY_PATH",
      DEFAULT_WORKER_REGISTRY_PATH,
    ),
    workflowTemplatesPath: env.DATACORE_WORKFLOW_TEMPLATES_PATH?.trim() || undefined,
  };
}
