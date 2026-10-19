import type { JsonObject } from "./common";
import { fail, jsonObjectOrEmpty } from "./common";

export function assertGatewaySuccess(payload: JsonObject, expectedRequestId: string): void {
  if (payload.provider !== "openai-compatible") fail("Gateway response did not return provider=openai-compatible.");
  if (payload.model !== "gpt-4o-mini") fail("Gateway response did not return model=gpt-4o-mini.");
  if (payload.request_id !== expectedRequestId) fail("Gateway response returned the wrong request_id.");
  const usage = jsonObjectOrEmpty(payload.usage);
  if (!Number.isInteger(usage.total_tokens)) fail("Gateway response did not include usage totals.");
  if (typeof payload.output_text !== "string" || !payload.output_text.startsWith("stub:gpt-4o-mini:")) fail("Gateway response did not return stub provider output.");
}
