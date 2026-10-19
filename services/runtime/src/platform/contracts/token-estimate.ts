/**
 * Shared token estimation utility. Single source of truth for the
 * chars-per-token heuristic used across warm_start, front_door_briefing,
 * and memory read responses.
 *
 * Rule: one implementation, one constant. No caller may define its own
 * CHARS_PER_TOKEN — import from here.
 */
export const CHARS_PER_TOKEN = 4;

/**
 * Returns a token estimate for a text string. Uses a conservative
 * chars-per-token heuristic consistent with typical LLM tokenizers for
 * English prose + JSON. Not a substitute for an exact tokenizer, but
 * provides consistent relative sizing across endpoints.
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}
