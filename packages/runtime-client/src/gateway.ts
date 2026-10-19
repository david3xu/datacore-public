import {
  mapRuntimeIdentityResponse,
  type RuntimeIdentityResolution,
  type RuntimeIdentityResponse,
  RUNTIME_AUTH_RESOLVE_PATH,
  RUNTIME_EVENTS_PATH,
} from "@datacore/runtime-contracts";

import { RuntimeClientError } from "./errors.ts";
import {
  buildJsonRequestInit,
  createForwardedAgentHeaders,
  RuntimeHttpTransport,
  type RuntimeHttpTransportOptions,
} from "./transport.ts";

export type { RuntimeIdentityResolution };

export interface RuntimeGatewayEventInput {
  readonly content: string;
  readonly context: Record<string, unknown>;
  readonly forwardedAgentId?: string;
  readonly project?: string;
  readonly source: string;
  readonly type: string;
}

export interface RuntimeClientOptions extends RuntimeHttpTransportOptions {
  readonly serviceBearerToken: string;
}

export class GatewayRuntimeClient extends RuntimeHttpTransport {
  constructor(private readonly options: RuntimeClientOptions) {
    super(options);
  }

  async resolveIdentity(input: {
    readonly bearerToken: string;
    readonly forwardedAgentId?: string;
  }): Promise<RuntimeIdentityResolution> {
    const response = await this.requestWithRuntimeErrorMapping(
      new URL(RUNTIME_AUTH_RESOLVE_PATH, this.options.url),
      input.bearerToken,
      (status) => `Runtime returned ${status} for auth resolution.`,
      {
        headers: createForwardedAgentHeaders(input.forwardedAgentId),
        method: "GET",
      },
    );

    return mapRuntimeIdentityResponse((await this.readJsonBody(response)) as RuntimeIdentityResponse);
  }

  async appendGatewayEvent(input: RuntimeGatewayEventInput): Promise<void> {
    await this.requestWithRuntimeErrorMapping(
      new URL(RUNTIME_EVENTS_PATH, this.options.url),
      this.options.serviceBearerToken,
      (status) => `Runtime returned ${status} for audit append.`,
      buildJsonRequestInit(
        {
          content: input.content,
          context: input.context,
          ...(input.project !== undefined ? { project: input.project } : {}),
          source: input.source,
          type: input.type,
        },
        "POST",
        createForwardedAgentHeaders(input.forwardedAgentId),
      ),
    );
  }

  async checkGatewayAccess(expectedGatewayAgentId: string): Promise<RuntimeIdentityResolution> {
    const identity = await this.resolveIdentity({
      bearerToken: this.options.serviceBearerToken,
    });

    if (identity.legacyShared) {
      throw new RuntimeClientError(
        "Gateway Runtime bearer token must be a per-agent token, not the legacy shared key.",
      );
    }
    if (identity.authenticatedAgentId !== expectedGatewayAgentId) {
      throw new RuntimeClientError(
        `Gateway Runtime bearer token resolves to ${identity.authenticatedAgentId}, expected ${expectedGatewayAgentId}.`,
      );
    }
    if (!identity.scopes.includes("events:write")) {
      throw new RuntimeClientError(
        "Gateway Runtime bearer token must include the events:write scope.",
      );
    }
    if (!identity.scopes.includes("forward_identity")) {
      throw new RuntimeClientError(
        "Gateway Runtime bearer token must include the forward_identity scope.",
      );
    }

    return identity;
  }
}
