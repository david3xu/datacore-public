import type {
  GatewayUsageRecord,
  NormalizedGatewayRequest,
  ProviderAdapter,
  ProviderAdapterResult,
} from "./contract.js";
import type { OpenAiCompatibleProviderSettings } from "../config/index.js";
import { isPlainJsonObject } from "@datacore/runtime-client/gateway-contracts";
import { errorMessageOrFallback } from "@datacore/workspace-tooling/error-message";

interface OpenAiCompatibleChoiceMessage {
  readonly content?: string | readonly OpenAiCompatibleContentPart[];
}

interface OpenAiCompatibleChoice {
  readonly message?: OpenAiCompatibleChoiceMessage;
}

interface OpenAiCompatibleContentPart {
  readonly text?: string;
  readonly type?: string;
}

interface OpenAiCompatibleUsage {
  readonly completion_tokens?: number;
  readonly prompt_tokens?: number;
  readonly total_tokens?: number;
}

interface OpenAiCompatibleResponse {
  readonly choices?: readonly OpenAiCompatibleChoice[];
  readonly error?: {
    readonly message?: string;
  };
  readonly usage?: OpenAiCompatibleUsage;
}

function readResponseMessage(payload: unknown, fallback: string): string {
  if (!isPlainJsonObject(payload)) {
    return fallback;
  }

  const error = payload.error;
  if (isPlainJsonObject(error) && typeof error.message === "string" && error.message.trim()) {
    return error.message.trim();
  }

  return fallback;
}

function readContentParts(parts: readonly OpenAiCompatibleContentPart[]): string {
  const textParts: string[] = [];
  for (const part of parts) {
    if (typeof part.text === "string") textParts.push(part.text);
  }
  const text = textParts.join("");

  if (!text.trim()) {
    throw new Error("Provider response did not include any text output.");
  }

  return text;
}

function readOutputText(payload: OpenAiCompatibleResponse): string {
  const choice = payload.choices?.[0];
  const content = choice?.message?.content;

  if (typeof content === "string" && content.trim()) {
    return content;
  }
  if (Array.isArray(content)) {
    return readContentParts(content);
  }

  throw new Error("Provider response did not include a usable completion.");
}

function readUsageInteger(value: unknown, field: string): number {
  if (!Number.isInteger(value) || Number(value) < 0) {
    throw new Error(`Provider response usage.${field} must be a non-negative integer.`);
  }
  return Number(value);
}

function readUsage(payload: OpenAiCompatibleResponse): GatewayUsageRecord {
  const usage = payload.usage;
  if (!usage) {
    throw new Error("Provider response did not include usage metrics.");
  }

  return {
    input_tokens: readUsageInteger(usage.prompt_tokens, "prompt_tokens"),
    output_tokens: readUsageInteger(usage.completion_tokens, "completion_tokens"),
    total_tokens: readUsageInteger(usage.total_tokens, "total_tokens"),
  };
}

function resolveProviderRequestUrl(baseUrl: string, requestPath: string): URL {
  const base = new URL(baseUrl);
  const request = new URL(requestPath, "http://datacore-gateway.local");
  const basePath = base.pathname.replace(/\/+$/u, "");
  const requestPathname = request.pathname.replace(/^\/+/u, "");
  base.pathname = [basePath, requestPathname].filter((segment) => segment.length > 0).join("/") || "/";
  base.search = request.search;
  base.hash = request.hash;
  return base;
}

async function readJsonResponse(
  response: Response,
  signal: AbortSignal,
): Promise<OpenAiCompatibleResponse> {
  try {
    return (await response.json()) as OpenAiCompatibleResponse;
  } catch {
    if (signal.aborted) {
      throw new DOMException("Provider response timed out.", "AbortError");
    }
    throw new Error("Provider returned invalid JSON.");
  }
}

export class OpenAiCompatibleProviderAdapter implements ProviderAdapter {
  readonly provider = "openai-compatible";

  constructor(private readonly options: OpenAiCompatibleProviderSettings) {}

  async execute(request: NormalizedGatewayRequest): Promise<ProviderAdapterResult> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.options.timeoutMs);

    let responseReceived = false;
    try {
      const response = await fetch(resolveProviderRequestUrl(this.options.baseUrl, this.options.requestPath), {
        body: JSON.stringify({
          messages: [
            {
              content: request.input,
              role: "user",
            },
          ],
          model: request.model,
          stream: false,
        }),
        headers: {
          Authorization: `Bearer ${this.options.apiKey}`,
          "Content-Type": "application/json",
        },
        method: "POST",
        signal: controller.signal,
      });
      responseReceived = true;

      const payload = await readJsonResponse(response, controller.signal);
      if (!response.ok) {
        throw new Error(
          readResponseMessage(payload, `Provider returned HTTP ${response.status}.`),
        );
      }

      return {
        outputText: readOutputText(payload),
        usage: readUsage(payload),
      };
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        throw new Error(
          `Timed out after ${this.options.timeoutMs}ms waiting for provider response.`,
        );
      }
      if (responseReceived) {
        throw error;
      }
      const detail = errorMessageOrFallback(error, "unknown provider failure");
      throw new Error(`Failed to reach provider: ${detail}`);
    } finally {
      clearTimeout(timeout);
    }
  }
}
