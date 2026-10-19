import {
  readyUrlForBaseUrl,
  resolveRuntimeBaseUrlFromEnv,
  runtimeMcpUrlForBaseUrl,
  stripTrailingSlashes,
} from "../http/urls.ts";
import { requireServiceBaseUrlFromEnv } from "../service-endpoints.ts";

export interface BasicLocalEntryEndpoints {
  readonly runtimeBaseUrl: string;
  readonly runtimeMcpUrl: string;
  readonly runtimeReadyUrl: string;
  readonly coordinatorBaseUrl: string;
  readonly coordinatorReadyUrl: string;
  readonly gatewayBaseUrl: string;
  readonly gatewayReadyUrl: string;
}

export function resolveBasicLocalEntryEndpoints(env: NodeJS.ProcessEnv = process.env): BasicLocalEntryEndpoints {
  const runtimeBaseUrl = resolveRuntimeBaseUrlFromEnv(env);
  const coordinatorBaseUrl = stripTrailingSlashes(requireServiceBaseUrlFromEnv(
    env,
    ["DATACORE_COORDINATOR_URL"],
    "COORDINATOR_HTTP_PORT",
    "DATACORE_COORDINATOR_URL or COORDINATOR_HTTP_PORT must be set explicitly.",
  ));
  const gatewayBaseUrl = stripTrailingSlashes(requireServiceBaseUrlFromEnv(
    env,
    ["DATACORE_GATEWAY_URL"],
    "GATEWAY_HTTP_PORT",
    "DATACORE_GATEWAY_URL or GATEWAY_HTTP_PORT must be set explicitly.",
  ));

  return {
    runtimeBaseUrl,
    runtimeMcpUrl: runtimeMcpUrlForBaseUrl(runtimeBaseUrl),
    runtimeReadyUrl: readyUrlForBaseUrl(runtimeBaseUrl),
    coordinatorBaseUrl,
    coordinatorReadyUrl: readyUrlForBaseUrl(coordinatorBaseUrl),
    gatewayBaseUrl,
    gatewayReadyUrl: readyUrlForBaseUrl(gatewayBaseUrl),
  };
}
