import { mcpContent, type JsonObject } from "./common";

export function assertMemorySearch(payload: JsonObject): void {
  const expectedSource = process.env.CLAUDE_DESKTOP_AGENT_ID;
  if (!expectedSource) throw new Error("CLAUDE_DESKTOP_AGENT_ID is required for Local Edition memory assertions");
  const content = mcpContent(payload);
  if (content.retrieval !== "memory") throw new Error("Memory search did not use memory retrieval");
  const readModel = content.read_model;
  const optionalProjection = readModel && typeof readModel === "object" && !Array.isArray(readModel) ? (readModel as JsonObject).optional_projection : undefined;
  if (!optionalProjection || typeof optionalProjection !== "object" || Array.isArray(optionalProjection)) throw new Error("Memory search missing optional projection details");
  if ((optionalProjection as JsonObject).status !== "not_configured") throw new Error("Unexpected optional projection status");
  if ((optionalProjection as JsonObject).fallback_read_model !== "postgres_fts") throw new Error("Unexpected fallback read model");
  const results = Array.isArray(content.results) ? content.results.filter((result): result is JsonObject => !!result && typeof result === "object" && !Array.isArray(result)) : [];
  const result = results.find((item) => item.content === "Local Edition memory hook proof observation.");
  if (!result) throw new Error("Memory search did not return proof observation");
  if (result.source !== expectedSource) throw new Error("Unexpected memory result source");
  const context = result.context;
  if (!context || typeof context !== "object" || Array.isArray(context)) throw new Error("Memory result missing context");
  const contextObject = context as JsonObject;
  if (contextObject.memory_kind !== "observation" || contextObject.origin_client !== "local-edition-proof" || contextObject.origin_session_id !== "local-edition-memory-proof" || contextObject.redaction_state !== "no_sensitive_content") {
    throw new Error("Unexpected memory result context");
  }
}

export function assertMemoryBriefing(payload: JsonObject): void {
  const content = mcpContent(payload);
  if (content.retrieval !== "memory") throw new Error("Memory briefing did not use memory retrieval");
  const results = Array.isArray(content.results) ? content.results.filter((result): result is JsonObject => !!result && typeof result === "object" && !Array.isArray(result)) : [];
  const match = results.find((result) => {
    const context = result.context;
    return result.type === "session_briefing" && !!context && typeof context === "object" && !Array.isArray(context) && (context as JsonObject).compression_source === "worker";
  });
  if (!match) throw new Error("Memory briefing did not return worker-compressed session briefing");
  const context = match.context as JsonObject;
  if (context.memory_kind !== "session_briefing" || context.origin_client !== "local-edition-proof" || context.origin_session_id !== "local-edition-memory-proof" || context.redaction_state !== "redacted" || !context.summary_of_event_ids) {
    throw new Error("Unexpected memory briefing context");
  }
}

export function assertWarmStart(payload: JsonObject): void {
  const content = mcpContent(payload);
  if (typeof content.project !== "string" || content.project.trim().length === 0) throw new Error("Warm start missing explicit project");
  if (content.project === "local" || content.project === "quickstart") throw new Error("Warm start used a reserved fallback project");
  if (!Array.isArray(content.layers_included) || !content.layers_included.includes("L5")) throw new Error("Warm start missing L5");
  if (typeof content.preamble !== "string" || !content.preamble.includes("Compressed memory briefing from Runtime observations:") || !content.preamble.includes("Local Edition memory hook proof observation.")) {
    throw new Error("Warm start preamble missing compressed memory briefing");
  }
}
