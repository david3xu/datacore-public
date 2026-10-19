import { isJsonObject } from "@datacore/runtime-contracts/json";
import { RuntimeClientError } from "./errors.ts";

interface ParsedRuntimeError {
  readonly detail?: unknown;
  readonly errorClass?: string;
  readonly message: string;
}

export interface RuntimeHttpTransportOptions {
  readonly caCertPath?: string;
  readonly timeoutMs?: number;
  readonly url: string;
}

export function createForwardedAgentHeaders(
  forwardedAgentId: string | undefined,
): Record<string, string> {
  return forwardedAgentId
    ? { "X-Datacore-Forwarded-Agent": forwardedAgentId }
    : {};
}

export function buildJsonRequestInit(
  body: unknown,
  method: "PATCH" | "POST" = "POST",
  headers?: HeadersInit,
): RequestInit {
  return {
    body: JSON.stringify(body),
    ...(headers !== undefined ? { headers } : {}),
    method,
  };
}

const DEFAULT_RUNTIME_TIMEOUT_MS = 30_000;

export class RuntimeHttpTransport {
  constructor(protected readonly transportOptions: RuntimeHttpTransportOptions) {}

  private runtimeTimeoutMs(): number {
    return this.transportOptions.timeoutMs ?? DEFAULT_RUNTIME_TIMEOUT_MS;
  }

  private async withRuntimeTimeout<T>(operation: Promise<T>): Promise<T> {
    const timeoutMs = this.runtimeTimeoutMs();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        operation,
        new Promise<T>((_, reject) => {
          timeout = setTimeout(() => {
            reject(
              new RuntimeClientError(
                `Timed out after ${timeoutMs}ms waiting for Runtime response.`,
                504,
              ),
            );
          }, timeoutMs);
        }),
      ]);
    } finally {
      if (timeout) {
        clearTimeout(timeout);
      }
    }
  }

  protected async requestWithBearer(
    url: URL,
    bearerToken: string,
    init?: RequestInit,
  ): Promise<Response> {
    let response: Response;
    try {
      response = await this.withRuntimeTimeout(
        fetch(url, {
          ...init,
          headers: {
            Authorization: `Bearer ${bearerToken}`,
            ...(init?.body ? { "Content-Type": "application/json" } : {}),
            ...(init?.headers ?? {}),
          },
          ...(this.transportOptions.caCertPath
            ? {
                tls: {
                  ca: Bun.file(this.transportOptions.caCertPath),
                },
              }
            : {}),
        }),
      );
    } catch (error) {
      if (error instanceof RuntimeClientError) {
        throw error;
      }
      const message = error instanceof Error ? error.message : "unknown fetch failure";
      throw new RuntimeClientError(`Failed to reach Runtime: ${message}`);
    }

    return response;
  }

  protected async requestWithRuntimeErrorMapping(
    url: URL,
    bearerToken: string,
    fallbackMessage: (status: number) => string,
    init?: RequestInit,
  ): Promise<Response> {
    const response = await this.requestWithBearer(url, bearerToken, init);
    if (!response.ok) {
      throw await this.readRuntimeClientError(
        response,
        fallbackMessage(response.status),
      );
    }
    return response;
  }

  protected async readJsonBody(response: Response): Promise<unknown> {
    return await this.withRuntimeTimeout(response.json());
  }

  protected async readRuntimeClientError(response: Response, fallback: string): Promise<RuntimeClientError> {
    const parsed = await this.readErrorPayload(response, fallback);
    return new RuntimeClientError(parsed.message, response.status, {
      detail: parsed.detail,
      errorClass: parsed.errorClass,
    });
  }

  private async readErrorPayload(response: Response, fallback: string): Promise<ParsedRuntimeError> {
    try {
      const payload = await this.readJsonBody(response);
      if (!isJsonObject(payload)) return { message: fallback };
      const nestedError = payload.error;
      if (isJsonObject(nestedError) && typeof nestedError.message === "string") {
        const message = nestedError.message.trim();
        if (message) {
          const errorClass = nestedError.class;
          return {
            detail: nestedError.detail,
            ...(typeof errorClass === "string" && errorClass.trim() ? { errorClass: errorClass.trim() } : {}),
            message,
          };
        }
      }
      if (typeof nestedError === "string" && nestedError.trim()) {
        return { message: nestedError.trim() };
      }
      if (typeof payload.message === "string" && payload.message.trim()) {
        return { message: payload.message.trim() };
      }
    } catch (error) {
      if (error instanceof RuntimeClientError) {
        throw error;
      }
      // Ignore malformed or empty error payloads; fall back to the caller string.
    }

    return { message: fallback };
  }
}
