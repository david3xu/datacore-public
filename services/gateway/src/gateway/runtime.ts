import type { GatewayConfig } from "../config/index.js";
import { GatewayAuditEmitter } from "../audit/emitter.js";
import { RuntimeIdentityCache } from "../auth/cache.js";
import { GatewayService } from "./service.js";
import { GatewayHealthService } from "../health/service.js";
import {
  gatewayIdleTimeoutSeconds,
  startGatewayHttpServer,
  type RunningGatewayHttpServer,
} from "../http/server.js";
import { GatewayPolicyEngine, loadPolicyDocument, loadPolicyDocumentFromJson } from "../policy/service.js";
import type { ProviderAdapter } from "../provider/contract.js";
import { MockProviderAdapter } from "../provider/mock.js";
import { OpenAiCompatibleProviderAdapter } from "../provider/openai-compatible.js";
import { RuntimeClient } from "../runtime/client.js";

export interface RunningGatewayApp {
  readonly httpPort: number;
  handle(request: Request): Promise<Response>;
  shutdown(): Promise<void>;
}

function buildProviderRegistry(adapter: ProviderAdapter): ReadonlyMap<string, ProviderAdapter> {
  return new Map([[adapter.provider, adapter]]);
}

export function startGatewayApp(config: GatewayConfig): RunningGatewayApp {
  const runtimeClient = new RuntimeClient({
    caCertPath: config.runtimeCaCertPath,
    serviceBearerToken: config.runtimeBearerToken,
    url: config.runtimeUrl,
  });
  const policyDocument = config.policyJson
    ? loadPolicyDocumentFromJson(config.policyJson)
    : loadPolicyDocument(config.policyPath ?? "");
  const policyEngine = new GatewayPolicyEngine(policyDocument);
  const providerAdapter =
    config.provider.adapter === "mock"
      ? new MockProviderAdapter()
      : new OpenAiCompatibleProviderAdapter(config.provider);

  const gatewayService = new GatewayService(
    runtimeClient,
    new RuntimeIdentityCache(
      config.runtimeAuthCacheTtlMs,
      config.runtimeAuthCacheMaxEntries,
    ),
    policyEngine,
    buildProviderRegistry(providerAdapter),
    new GatewayAuditEmitter(runtimeClient, {
      gatewayAgentId: config.gatewayAgentId,
      retryAttempts: config.auditRetryAttempts,
      retryDelayMs: config.auditRetryDelayMs,
    }),
  );

  const healthService = new GatewayHealthService(
    runtimeClient,
    config.gatewayAgentId,
    policyEngine.ruleCount(),
  );
  const httpServer: RunningGatewayHttpServer = startGatewayHttpServer(
    gatewayService,
    healthService,
    config.httpPort,
    // The mock provider answers immediately and has no timeout, so Bun's default
    // suffices; a real provider may take up to its configured timeout.
    config.provider.adapter === "openai-compatible"
      ? gatewayIdleTimeoutSeconds(config.provider.timeoutMs)
      : undefined,
  );

  return {
    handle(request: Request): Promise<Response> {
      return httpServer.handle(request);
    },
    httpPort: httpServer.port,
    async shutdown(): Promise<void> {
      await httpServer.stop();
    },
  };
}
