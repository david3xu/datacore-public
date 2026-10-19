import { parseEnvText, type EnvFile } from "@datacore/workspace-tooling/env-file";

export function parseEnvContent(content: string): EnvFile {
  const parsed = parseEnvText(content);
  if (content.length === 0) return { ...parsed, order: [] };
  const last = parsed.order.at(-1);
  if (!content.endsWith("\n") || last?.kind !== "raw" || last.value !== "") return parsed;
  return { ...parsed, order: parsed.order.slice(0, -1) };
}
