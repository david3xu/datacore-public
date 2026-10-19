interface StubIdentity {
  readonly authenticated_agent_id: string;
  readonly effective_agent_id: string;
  readonly forwarded_agent_id?: string;
  readonly legacy_shared: boolean;
  readonly scopes: readonly string[];
}

export interface StubGatewayEvent {
  readonly content: string;
  readonly context: Record<string, unknown>;
  readonly project?: string;
  readonly source: string;
  readonly type: string;
}

export interface RuntimeStubServer {
  readonly events: StubGatewayEvent[];
  readonly url: string;
  stop(): Promise<void>;
}

interface RuntimeStubOptions {
  readonly callerTokens: Readonly<Record<string, StubIdentity>>;
  readonly gatewayToken: string;
  readonly gatewayTokenIdentity: StubIdentity;
  readonly rejectEventTypes?: ReadonlySet<string>;
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    headers: { "content-type": "application/json" },
    status,
  });
}

function parseBearerToken(value: string | null): string | undefined {
  if (!value) {
    return undefined;
  }
  const match = /^Bearer\s+(.+)$/iu.exec(value.trim());
  return match?.[1]?.trim();
}

function cloneIdentity(identity: StubIdentity): StubIdentity {
  return {
    authenticated_agent_id: identity.authenticated_agent_id,
    effective_agent_id: identity.effective_agent_id,
    forwarded_agent_id: identity.forwarded_agent_id,
    legacy_shared: identity.legacy_shared,
    scopes: [...identity.scopes],
  };
}

export function startRuntimeStubServer(options: RuntimeStubOptions): RuntimeStubServer {
  const events: StubGatewayEvent[] = [];

  const server = Bun.serve({
    fetch: async (request) => {
      const url = new URL(request.url);
      const bearerToken = parseBearerToken(request.headers.get("Authorization"));

      if (request.method === "GET" && url.pathname === "/api/v1/auth/resolve") {
        if (!bearerToken) {
          return jsonResponse({ error: { message: "missing bearer" } }, 401);
        }

        const forwardedAgentId =
          request.headers.get("X-Datacore-Forwarded-Agent")?.trim() || undefined;
        const sourceIdentity =
          bearerToken === options.gatewayToken
            ? options.gatewayTokenIdentity
            : options.callerTokens[bearerToken];

        if (!sourceIdentity) {
          return jsonResponse({ error: { message: "unknown bearer" } }, 401);
        }

        if (
          forwardedAgentId &&
          !sourceIdentity.scopes.includes("forward_identity")
        ) {
          return jsonResponse(
            { error: { message: "forward_identity scope required" } },
            403,
          );
        }

        const resolved = forwardedAgentId
          ? {
              ...cloneIdentity(sourceIdentity),
              effective_agent_id: forwardedAgentId,
              forwarded_agent_id: forwardedAgentId,
            }
          : cloneIdentity(sourceIdentity);

        return jsonResponse(resolved, 200);
      }

      if (request.method === "POST" && url.pathname === "/api/v1/events") {
        if (bearerToken !== options.gatewayToken) {
          return jsonResponse({ error: { message: "gateway token required" } }, 401);
        }

        const payload = (await request.json()) as StubGatewayEvent;
        if (options.rejectEventTypes?.has(payload.type)) {
          return jsonResponse({ error: { message: `rejected ${payload.type}` } }, 503);
        }

        events.push(payload);
        return jsonResponse({ ok: true }, 201);
      }

      return jsonResponse({ error: { message: "not found" } }, 404);
    },
    hostname: "127.0.0.1",
    port: 0,
  });

  return {
    events,
    url: `http://127.0.0.1:${server.port}`,
    async stop(): Promise<void> {
      await server.stop(true);
    },
  };
}
