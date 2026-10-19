import {
  RUNTIME_HEALTH_PATH,
  RUNTIME_READY_PATH,
} from "@datacore/runtime-contracts/runtime-http-paths";
import { discoverComposeUrl, discoverHostBridgeUrls, dockerSnapshot } from "./discovery";
import { probe } from "./probe";
import type {
  ComponentAttempt,
  ComponentAttemptSource,
  ComponentName,
  ComponentSummary,
  InventorySummary,
  Options,
  ProbePath,
} from "./types";
import { stripTrailingSlashes } from "../http/urls.ts";

const probePaths: Record<ComponentName, readonly ProbePath[]> = {
  runtime: [RUNTIME_HEALTH_PATH, RUNTIME_READY_PATH],
  coordinator: ["/ready", "/health", "/healthz"],
  gateway: ["/ready", "/health"],
  provider: ["/health"],
  bridge: ["/health"],
};
const requiredComponents: readonly ComponentName[] = ["runtime", "coordinator", "gateway", "bridge"];

function joinUrl(base: string, path: string): string {
  return `${stripTrailingSlashes(base)}${path}`;
}

async function summarizeComponent(name: ComponentName, baseUrl: string, composeProject: string): Promise<ComponentSummary> {
  const urls: [ComponentAttemptSource, string][] = [["configured", baseUrl]];
  const discoveredUrl = discoverComposeUrl(name, composeProject);
  if (discoveredUrl && discoveredUrl !== baseUrl) urls.push(["compose", discoveredUrl]);
  if (name === "bridge") {
    const known = new Set(urls.map(([, url]) => url));
    for (const bridgeUrl of discoverHostBridgeUrls()) {
      if (!known.has(bridgeUrl)) urls.push(["process", bridgeUrl]);
    }
  }

  const attempts: ComponentAttempt[] = [];
  let healthyUrl: string | null = null;
  for (const [source, candidateBaseUrl] of urls) {
    for (const path of probePaths[name]) {
      const url = joinUrl(candidateBaseUrl, path);
      const result = { source, path, url, ...(await probe(url)) };
      attempts.push(result);
      if (result.ok) {
        healthyUrl = candidateBaseUrl;
        return { base_url: baseUrl, healthy_url: healthyUrl, ok: true, attempts };
      }
    }
  }
  return { base_url: baseUrl, healthy_url: healthyUrl, ok: false, attempts };
}

export async function createInventory(options: Options): Promise<InventorySummary> {
  const components: Partial<Record<ComponentName, ComponentSummary>> = {};
  for (const [name, baseUrl] of options.components) {
    components[name] = await summarizeComponent(name, baseUrl, options.composeProject);
  }
  const missingRequired = requiredComponents.filter((name) => !components[name]?.ok).sort();
  const summary: InventorySummary = {
    status: missingRequired.length ? "degraded" : "ok",
    checked_at_epoch_seconds: Math.floor(Date.now() / 1000),
    components,
    docker: dockerSnapshot(),
  };
  if (missingRequired.length) summary.missing_required = missingRequired;
  return summary;
}
