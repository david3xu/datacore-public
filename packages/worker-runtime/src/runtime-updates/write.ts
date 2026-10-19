import { runtimeTarget, writeWorkerRuntimeHttpJson } from "../runtime-http.ts";

export interface RuntimeWriteInput {
  readonly expectedStatuses: readonly number[];
  readonly forwardedAgentId?: string;
  readonly method: "PATCH" | "POST";
  readonly path: string;
  readonly payload: unknown;
  readonly runtimeToken: string;
  readonly runtimeUrl: string;
}

export async function writeRuntimeJson(input: RuntimeWriteInput): Promise<void> {
  const headers: Record<string, string> = {
    authorization: `Bearer ${input.runtimeToken}`,
  };
  if (input.forwardedAgentId) {
    headers["x-datacore-forwarded-agent"] = input.forwardedAgentId;
  }

  const response = await writeWorkerRuntimeHttpJson(
    runtimeTarget(input.runtimeUrl, input.path).href,
    { method: input.method, headers, payload: input.payload },
  );
  if (input.expectedStatuses.includes(response.status)) return;

  const responseBody = response.bodyText.trim();
  const details = responseBody ? `: ${responseBody.slice(0, 500)}` : "";
  throw new Error(
    `Runtime ${input.method} ${input.path} failed with HTTP ${response.status}${details}`,
  );
}
