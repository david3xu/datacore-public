import { copyFile, readFile, writeFile } from "node:fs/promises";
import { allocateLoopbackPort } from "@datacore/workspace-tooling/loopback";
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import {
  parseOptionMap as parseOptions,
  requireOption,
} from "@datacore/workspace-tooling/cli-args";
import {
  asJsonObject,
  isJsonObject,
  type JsonObject,
} from "@datacore/runtime-contracts/json";

function objectArray(value: unknown): JsonObject[] {
  return Array.isArray(value) ? value.filter(isJsonObject) : [];
}

function readJson(text: string): JsonObject {
  return asJsonObject(JSON.parse(text));
}

function stringValue(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0) throw new Error(`${label} is required`);
  return value;
}

function assertEqual(actual: unknown, expected: unknown, message: string): void {
  if (actual !== expected) throw new Error(message);
}

function eventContext(event: JsonObject): JsonObject {
  return asJsonObject(event.context ?? {});
}

async function allocatePorts(count: number): Promise<number[]> {
  const ports: number[] = [];
  for (let index = 0; index < count; index += 1) {
    ports.push(await allocateLoopbackPort("Failed to allocate a TCP port"));
  }
  return ports;
}

export async function prepareGatewayQuickstartEnv(options: {
  readonly envFile: string;
  readonly envTemplate: string;
  readonly gatewayPort: string;
  readonly providerPort: string;
  readonly runtimePort: string;
}): Promise<void> {
  if (!(await Bun.file(options.envFile).exists())) await copyFile(options.envTemplate, options.envFile);
  const replacements: Record<string, string> = {
    DATACORE_HTTP_PORT: options.runtimePort,
    GATEWAY_HTTP_PORT: options.gatewayPort,
    PROVIDER_STUB_PORT: options.providerPort,
  };
  const lines = (await readFile(options.envFile, "utf8")).split(/\r?\n/u);
  if (lines.at(-1) === "") lines.pop();
  const seen = new Set<string>();
  const updated = lines.map((line) => {
    for (const [key, value] of Object.entries(replacements)) {
      if (line.startsWith(`${key}=`)) {
        seen.add(key);
        return `${key}=${value}`;
      }
    }
    return line;
  });
  for (const [key, value] of Object.entries(replacements)) {
    if (!seen.has(key)) updated.push(`${key}=${value}`);
  }
  await writeFile(options.envFile, `${updated.join("\n")}\n`, "utf8");
}

export function assertGatewaySuccess(payload: JsonObject, requestId: string): void {
  assertEqual(payload.provider, "openai-compatible", "Expected openai-compatible provider response.");
  assertEqual(payload.model, "gpt-4o-mini", "Expected gpt-4o-mini model response.");
  assertEqual(payload.request_id, requestId, "Allowed response returned the wrong request_id.");
  const outputText = payload.output_text;
  if (typeof outputText !== "string" || !outputText.startsWith("stub:gpt-4o-mini:")) {
    throw new Error("Allowed response did not return stub provider output.");
  }
  const usage = asJsonObject(payload.usage);
  if (!Number.isInteger(usage.total_tokens)) throw new Error("Allowed response did not include usage totals.");
}

export function assertGatewayDenial(payload: JsonObject, status: string, requestId: string): void {
  assertEqual(status, "403", `Expected denied request to return 403, got ${status}.`);
  const error = asJsonObject(payload.error);
  assertEqual(error.code, "policy_denied", `Expected policy_denied error, got ${String(error.code)}.`);
  assertEqual(error.request_id, requestId, "Denied response returned the wrong request_id.");
}

export function assertRuntimeEvents(payload: JsonObject, allowRequestId: string, denyRequestId: string): void {
  const events = objectArray(payload.events);
  const hasEvent = (eventType: string, requestId: string): boolean =>
    events.some((event) => event.type === eventType && eventContext(event).request_id === requestId);
  const missing = [
    ["gateway_request_recorded", allowRequestId],
    ["gateway_usage_recorded", allowRequestId],
    ["gateway_request_recorded", denyRequestId],
    ["gateway_policy_denied", denyRequestId],
  ].filter(([eventType, requestId]) => !hasEvent(stringValue(eventType, "event type"), stringValue(requestId, "request id")));
  if (missing.length > 0) {
    throw new Error(`Missing Runtime events: ${missing.map(([eventType, requestId]) => `${eventType}:${requestId}`).join(", ")}`);
  }
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  const [command, ...rest] = argv;
  try {
    if (command === "allocate-ports") {
      const options = parseOptions(rest);
      const count = Number.parseInt(options.get("--count") ?? "3", 10);
      if (!Number.isInteger(count) || count < 1) throw new Error("--count must be a positive integer");
      console.log((await allocatePorts(count)).join(" "));
      return 0;
    }
    if (command === "prepare-env") {
      const options = parseOptions(rest);
      await prepareGatewayQuickstartEnv({
        envFile: requireOption(options, "--env-file"),
        envTemplate: requireOption(options, "--env-template"),
        gatewayPort: requireOption(options, "--gateway-port"),
        providerPort: requireOption(options, "--provider-port"),
        runtimePort: requireOption(options, "--runtime-port"),
      });
      return 0;
    }
    if (command === "assert-success") {
      const options = parseOptions(rest);
      assertGatewaySuccess(readJson(await Bun.stdin.text()), requireOption(options, "--request-id"));
      return 0;
    }
    if (command === "assert-denial") {
      const options = parseOptions(rest);
      assertGatewayDenial(readJson(await Bun.stdin.text()), requireOption(options, "--status"), requireOption(options, "--request-id"));
      return 0;
    }
    if (command === "assert-events") {
      const options = parseOptions(rest);
      assertRuntimeEvents(readJson(await Bun.stdin.text()), requireOption(options, "--allow-request-id"), requireOption(options, "--deny-request-id"));
      return 0;
    }

    console.error("Usage: quickstart-proof-helpers.ts <allocate-ports|prepare-env|assert-success|assert-denial|assert-events>");
    return 2;
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}

if (import.meta.main) process.exit(await main());
