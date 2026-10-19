import type { JsonObject } from "@datacore/runtime-contracts/json";
import { filterEvents } from "./briefing.ts";
import { fetchEvents } from "./runtime.ts";
import type { CompressArgs } from "./types.ts";

export async function fetchSourceEvents(args: CompressArgs): Promise<JsonObject[]> {
  return filterEvents(await fetchEvents(args), args);
}
