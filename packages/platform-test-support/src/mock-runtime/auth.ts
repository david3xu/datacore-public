import { randomUUID } from "node:crypto";
import { readOptionalString } from "@datacore/lifecycle-vocabulary";

import {
  errorResponse,
  readBearerToken,
} from "./helpers.ts";
import type {
  AgentRecord,
  AuthIdentity,
  CreateAgentInput,
  Scope,
} from "./types.ts";

export class MockRuntimeAuth {
  private readonly agentsByToken = new Map<string, AgentRecord>();

  constructor(private readonly httpApiKey: string) {}

  async createAgent(input: CreateAgentInput): Promise<{ readonly token: string }> {
    const token = `mock_${randomUUID().replace(/-/g, "")}`;
    this.agentsByToken.set(token, {
      agentId: input.agentId,
      scopes: new Set(input.scopes),
      token,
    });
    return { token };
  }

  authenticate(request: Request, requiredScopes: readonly Scope[]): AuthIdentity | Response {
    const token = readBearerToken(request);
    if (!token) {
      return errorResponse(401, "Missing bearer token.");
    }

    if (token === this.httpApiKey) {
      return {
        authenticatedAgentId: "bootstrap",
        scopes: new Set<Scope>([
          "events:read",
          "events:write",
          "forward_identity",
          "tasks:read",
          "tasks:write",
        ]),
      };
    }

    const agent = this.agentsByToken.get(token);
    if (!agent) {
      return errorResponse(401, "Invalid bearer token.");
    }

    for (const scope of requiredScopes) {
      if (!agent.scopes.has(scope)) {
        return errorResponse(403, `Missing required scope "${scope}".`);
      }
    }

    const forwardedAgentId = readOptionalString(request.headers.get("x-datacore-forwarded-agent"));
    if (forwardedAgentId && !agent.scopes.has("forward_identity")) {
      return errorResponse(403, 'Missing required scope "forward_identity".');
    }

    return {
      authenticatedAgentId: agent.agentId,
      ...(forwardedAgentId ? { forwardedAgentId } : {}),
      scopes: agent.scopes,
    };
  }
}
