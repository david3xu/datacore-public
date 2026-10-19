#!/usr/bin/env bun
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { readFileSync } from "node:fs";
import { requireArg } from "./local-process";

export function azureEndpointHost(input: string): string {
  let value = input.trim();
  if (!value) throw new Error("Azure endpoint is required.");
  if (!value.startsWith("http://") && !value.startsWith("https://")) value = `https://${value}`;
  value = value.replace(/\/+$/, "");
  for (const suffix of ["/openai/responses", "/openai", "/responses"]) {
    if (value.endsWith(suffix)) return value.slice(0, -suffix.length);
  }
  return value;
}

export function azureOpenAiBaseUrl(input: string): string {
  let value = input.trim();
  if (!value) throw new Error("Azure endpoint is required.");
  if (!value.startsWith("http://") && !value.startsWith("https://")) value = `https://${value}`;
  value = value.replace(/\/+$/, "");
  if (value.endsWith("/openai/responses")) return value.slice(0, -"/responses".length);
  if (!value.endsWith("/openai")) return `${value}/openai`;
  return value;
}

export function lookupAzureWorkerToken(registryPath: string, agentId: string): string {
  const payload = JSON.parse(readFileSync(registryPath, "utf8")) as unknown;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("Worker registry must be a JSON object.");
  const workers = (payload as { workers?: unknown }).workers;
  if (!Array.isArray(workers)) throw new Error("Worker registry has no workers array.");
  for (const worker of workers) {
    if (!worker || typeof worker !== "object" || Array.isArray(worker)) continue;
    const entry = worker as { agent_id?: unknown; token?: unknown };
    if (entry.agent_id === agentId && typeof entry.token === "string" && entry.token.trim()) return entry.token.trim();
  }
  throw new Error(`No token found for ${agentId}.`);
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  const [command, ...args] = argv;
  try {
    if (command === "azure-endpoint-host") console.log(azureEndpointHost(requireArg(args, 0)));
    else if (command === "azure-openai-base-url") console.log(azureOpenAiBaseUrl(requireArg(args, 0)));
    else if (command === "lookup-worker-token") console.log(lookupAzureWorkerToken(requireArg(args, 0), requireArg(args, 1)));
    else {
      console.error("Usage: local-edition-utils.ts <azure-endpoint-host|azure-openai-base-url|lookup-worker-token> ...");
      return 2;
    }
    return 0;
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}

if (import.meta.main) process.exit(main());
