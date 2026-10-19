// Canonical Runtime token scopes for Local Edition worker and service identities.

// These unions mirror the MCP role bundles in Runtime. Keep them aligned with
// requiredMcpToolScopesForBundles() in services/runtime/tests/platform.
export const COORDINATOR_TOKEN_SCOPES =
  "events:read,events:write,tasks:read,tasks:write,forward_identity";
export const WORKER_TOKEN_SCOPES =
  "events:read,events:write,facts:read,tasks:read,tasks:write";
export const GATEWAY_TOKEN_SCOPES = "events:write,forward_identity";
export const GATEWAY_CALLER_TOKEN_SCOPES = "events:read";
export const AGENT_TOKEN_SCOPES = "events:read,events:write,facts:read,tasks:read,tasks:write";

/** Scopes required by the host worker bridge to poll intents and author outcomes. */
export const BRIDGE_TOKEN_SCOPES =
  "events:read,events:write,tasks:read,tasks:write,facts:read,forward_identity";
