import { isJsonObject } from "@datacore/runtime-contracts/json";

type ToolsListShape =
  | { readonly status: "missing-result" }
  | { readonly status: "missing-tools" }
  | { readonly status: "ok"; readonly entries: readonly unknown[] };

export function parseToolsListShape(body: unknown): ToolsListShape {
  if (!isJsonObject(body) || !isJsonObject(body.result)) return { status: "missing-result" };
  if (!Array.isArray(body.result.tools)) return { status: "missing-tools" };
  return { status: "ok", entries: body.result.tools };
}
