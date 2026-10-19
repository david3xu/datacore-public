import { createHash } from "node:crypto";

import { stableJson, type JsonObject } from "@datacore/runtime-contracts/json";

export function stableContentHash(parts: JsonObject): string {
  return `sha256:${createHash("sha256").update(stableJson(parts)).digest("hex").slice(0, 24)}`;
}
