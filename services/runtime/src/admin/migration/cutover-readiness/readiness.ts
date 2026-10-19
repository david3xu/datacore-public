import { MCP_PATH } from "../../../platform/contracts/endpoints.js";
import { MCP_TOOL_CONTRACTS } from "../../../platform/contracts/mcp-tools.js";
import { isPlainJsonObject as isPlainObject } from "@datacore/runtime-contracts/json";

import {
  LEGACY_BRIDGE_SUPPORTED_TOOLS,
  LEGACY_BRIDGE_UNSUPPORTED_TOOLS,
} from "../legacy-bridge-tools.js";
import { type McpConfigFile, normalizeToolList } from "./config.js";
import { inspectAzureKeyVaultStdioBridge } from "./bridge-inspection.js";

interface ReadinessConfigAudit {
  readonly authorizationSource:
    | "azure_key_vault_stdio_bridge"
    | "bearer_token_env_var"
    | "env_header"
    | "header"
    | "none";
  readonly expectedUrl?: string;
  readonly issues: readonly string[];
  readonly serverName: string;
  readonly status: "blocked" | "ok";
  readonly url?: string;
}

interface ReadinessToolAudit {
  readonly bridgeOnly: readonly string[];
  readonly legacyPrimary: readonly string[];
  readonly runtimePublic: readonly string[];
  readonly status: "blocked" | "ok";
  readonly unknown: readonly string[];
}

interface CutoverReadinessReport {
  readonly config: ReadinessConfigAudit;
  readonly requiredTools: readonly string[];
  readonly status: "blocked" | "ok";
  readonly tools: ReadinessToolAudit;
}

type AuthorizationSource = ReadinessConfigAudit["authorizationSource"];

function isSupportedRuntimeTransport(value: unknown): boolean {
  return value === "streamable-http" || value === "http";
}
export function assessCutoverReadiness(
  options: {
    readonly config: McpConfigFile;
    readonly expectedUrl?: string;
    readonly requiredTools: readonly string[];
    readonly serverName?: string;
  },
  dependencies: { readonly isExecutable?: (path: string) => boolean } = {},
): CutoverReadinessReport {
  const serverName = options.serverName?.trim() || "datacore";
  const servers = isPlainObject(options.config.mcpServers) ? options.config.mcpServers : {};
  const server = servers[serverName];
  const configIssues: string[] = [];
  let authorizationSource: AuthorizationSource = "none";
  let runtimeUrl: string | undefined;

  if (!server || !isPlainObject(server)) {
    configIssues.push(`mcpServers.${serverName} is missing.`);
  } else {
    const configuredServer = server;
    const usesDirectRuntimeTransport = isSupportedRuntimeTransport(configuredServer.type);
    const bridgeAudit =
      configuredServer.type === "stdio"
        ? inspectAzureKeyVaultStdioBridge(configuredServer, dependencies.isExecutable)
        : undefined;
    if (bridgeAudit && !options.expectedUrl?.trim()) {
      configIssues.push("stdio Datacore bridge audits require an explicit expected runtime endpoint.");
    }
    const usesVerifiedStdioBridge = bridgeAudit !== undefined && bridgeAudit.issues.length === 0;
    const directUrl =
      typeof configuredServer.url === "string" ? configuredServer.url.trim() : undefined;
    const effectiveUrl = usesDirectRuntimeTransport ? directUrl : bridgeAudit?.runtimeUrl;
    runtimeUrl = effectiveUrl;

    if (bridgeAudit) {
      configIssues.push(...bridgeAudit.issues);
    } else if (!usesDirectRuntimeTransport) {
      configIssues.push(
        `mcpServers.${serverName}.type must be "streamable-http", "http", or a verified stdio Datacore bridge.`,
      );
    }

    if (!effectiveUrl) {
      configIssues.push(`mcpServers.${serverName}.url is missing.`);
    } else {
      const url = effectiveUrl;
      if (!url.endsWith(MCP_PATH)) {
        configIssues.push(`mcpServers.${serverName}.url must end with "${MCP_PATH}".`);
      }
      if (options.expectedUrl?.trim() && url !== options.expectedUrl.trim()) {
        configIssues.push(
          `mcpServers.${serverName}.url does not match the expected runtime endpoint.`,
        );
      }
    }

    const hasAuthorizationHeader =
      isPlainObject(configuredServer.headers) &&
      typeof configuredServer.headers.Authorization === "string" &&
      configuredServer.headers.Authorization.trim().length > 0;
    const hasEnvAuthorizationHeader =
      isPlainObject(configuredServer.envHeaders) &&
      typeof configuredServer.envHeaders.Authorization === "string" &&
      configuredServer.envHeaders.Authorization.trim().length > 0;
    const hasBearerTokenEnvVar =
      typeof configuredServer.bearerTokenEnvVar === "string" &&
      configuredServer.bearerTokenEnvVar.trim().length > 0;
    authorizationSource = usesVerifiedStdioBridge
      ? "azure_key_vault_stdio_bridge"
      : hasAuthorizationHeader
        ? "header"
        : hasEnvAuthorizationHeader
          ? "env_header"
          : hasBearerTokenEnvVar
            ? "bearer_token_env_var"
            : "none";

    if (
      !usesVerifiedStdioBridge &&
      !hasAuthorizationHeader &&
      !hasEnvAuthorizationHeader &&
      !hasBearerTokenEnvVar
    ) {
      configIssues.push(
        `mcpServers.${serverName} must provide Authorization via headers.Authorization, envHeaders.Authorization, or bearerTokenEnvVar for runtime primary.`,
      );
    }
  }

  const runtimePublicToolSet = new Set(MCP_TOOL_CONTRACTS.map((contract) => contract.name));
  const bridgeSupportedSet = new Set<string>(LEGACY_BRIDGE_SUPPORTED_TOOLS);
  const legacyPrimarySet = new Set<string>(LEGACY_BRIDGE_UNSUPPORTED_TOOLS);

  const requiredTools = normalizeToolList([...options.requiredTools]);
  const runtimePublic: string[] = [];
  const bridgeOnly: string[] = [];
  const legacyPrimary: string[] = [];
  const unknown: string[] = [];

  for (const tool of requiredTools) {
    if (runtimePublicToolSet.has(tool)) {
      runtimePublic.push(tool);
      continue;
    }

    if (legacyPrimarySet.has(tool)) {
      legacyPrimary.push(tool);
      continue;
    }

    if (bridgeSupportedSet.has(tool)) {
      bridgeOnly.push(tool);
      continue;
    }

    unknown.push(tool);
  }

  const configStatus = configIssues.length === 0 ? "ok" : "blocked";
  const toolStatus =
    bridgeOnly.length === 0 && legacyPrimary.length === 0 && unknown.length === 0
      ? "ok"
      : "blocked";

  return {
    config: {
      authorizationSource,
      expectedUrl: options.expectedUrl,
      issues: configIssues,
      serverName,
      status: configStatus,
      url: runtimeUrl,
    },
    requiredTools,
    status: configStatus === "ok" && toolStatus === "ok" ? "ok" : "blocked",
    tools: {
      bridgeOnly,
      legacyPrimary,
      runtimePublic,
      status: toolStatus,
      unknown,
    },
  };
}
