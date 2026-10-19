export interface RuntimeIdentityResolution {
  readonly authenticatedAgentId: string;
  readonly effectiveAgentId: string;
  readonly forwardedAgentId?: string;
  readonly legacyShared: boolean;
  readonly scopes: readonly string[];
}

export interface RuntimeIdentityResponse {
  readonly authenticated_agent_id: string;
  readonly effective_agent_id: string;
  readonly forwarded_agent_id?: string;
  readonly legacy_shared: boolean;
  readonly scopes: readonly string[];
}

export function mapRuntimeIdentityResponse(
  payload: RuntimeIdentityResponse,
): RuntimeIdentityResolution {
  return {
    authenticatedAgentId: payload.authenticated_agent_id,
    effectiveAgentId: payload.effective_agent_id,
    forwardedAgentId: payload.forwarded_agent_id,
    legacyShared: payload.legacy_shared,
    scopes: [...payload.scopes],
  };
}
