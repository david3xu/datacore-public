/**
 * Phase 5 (Move 2 from docs/product/phase-5-plus-strategy.md): lazy /
 * agentic memory access patterns.
 *
 * The Runtime exposes these patterns so workers (codex, copilot, future
 * agents) and operators (Claude Desktop front door) know which tool to
 * call when they need context, in declared cost order:
 *
 *   1. datacore:search(retrieval=memory)   — cheapest, project-scoped FTS
 *   2. datacore:warm_start                 — mid-task reorientation
 *   3. datacore:front_door_briefing        — most expensive, operator-side
 *
 * "Lazy" means: pre-loaded briefing covers what to do NEXT; targeted
 * search covers WHY/HISTORY. A worker fixing a typo does not need the
 * worker catalog; a worker investigating an architectural choice does
 * not need recent task team states. Each worker fetches only the slice
 * relevant to its current step.
 *
 * Single source of truth: this module is imported by both
 * front-door briefing role_guidance and (in a follow-up) by
 * warm_start preamble assembly. Adding a recipe here propagates to
 * every consumer without per-consumer edits.
 */

/**
 * Bumped from v2 to v3 when worker model aliases became explicit and catalog
 * families without a configured default could omit the default fields. The
 * const value IS the version marker — consumers that hard-validate it update.
 *
 * Forward-compatible additions (purely additive optional fields) do
 * NOT bump this version. Breaking changes (removed fields, renamed
 * keys, changed required set) DO bump this version.
 */
export const ROLE_GUIDANCE_CONTRACT = "datacore_ai_team_role_guidance_v4" as const;

/**
 * Concrete memory-access patterns surfaced to workers and operators.
 *
 * Structure choice: an object (not a flat string list) so consumers
 * can pick recipes programmatically. The `default_strategy` and
 * `tool_cost_signal` are advisory copy; `recipes` is the actionable
 * surface.
 */
export const MEMORY_ACCESS_PATTERNS = Object.freeze({
  default_strategy:
    "Use the pre-loaded briefing for what to do NEXT. Use datacore:search (retrieval=memory) for WHY and HISTORY. Pull only the slice your current step needs; do not re-fetch a larger briefing when a targeted search will answer.",
  tool_cost_signal:
    "Tools, cheapest first: datacore:search (single FTS query) < datacore:warm_start (project-scoped preamble) < datacore:front_door_briefing (full operator-side context). Prefer the cheapest tool that answers your question.",
  recipes: [
    {
      intent: "Find prior decisions on a topic",
      tool: "datacore:search",
      params: { retrieval: "memory", type: "decision" },
      example: "datacore:search(query=\"<topic>\", retrieval=\"memory\", type=\"decision\")",
    },
    {
      intent: "Find prior lessons on a problem",
      tool: "datacore:search",
      params: { retrieval: "memory", type: "lesson" },
      example: "datacore:search(query=\"<problem>\", retrieval=\"memory\", type=\"lesson\")",
    },
    {
      intent: "Find what another worker concluded",
      tool: "datacore:search",
      params: { retrieval: "memory", source: "<other_worker_agent_id>" },
      example: "datacore:search(query=\"<topic>\", retrieval=\"memory\", source=\"<other_worker_agent_id>\")",
    },
    {
      intent: "Find compressed session_briefings (long-history projects)",
      tool: "datacore:search",
      params: { retrieval: "memory", memory_kind: "session_briefing" },
      example: "datacore:search(query=\"<topic>\", retrieval=\"memory\", memory_kind=\"session_briefing\")",
    },
    {
      intent: "Has this been tried before in this project?",
      tool: "datacore:search",
      params: { retrieval: "memory" },
      example: "datacore:search(query=\"<approach>\", retrieval=\"memory\")",
    },
    {
      // Phase 8: typed handoff scratchpad — write
      intent: "Leave a handoff note for the next worker on this task (rejected approaches, gotchas, half-finished investigations)",
      tool: "datacore:log_event",
      params: {
        type: "note",
        task_id: "<current_task_id>",
        directed_to: "<next_worker_or_phase>",
      },
      example: "datacore:log_event(type=\"note\", project=\"<project>\", source=\"<your_agent_id>\", content=\"Rejected approach X because Y; consider Z next.\", context={task_id: \"<task>\", directed_to: \"review\", tag: \"handoff\"})",
    },
    {
      // Phase 8: typed handoff scratchpad — read
      intent: "Read handoff notes left for you on the current task",
      tool: "datacore:search",
      params: { retrieval: "memory", type: "note", task_id: "<current_task_id>" },
      example: "datacore:search(query=\"handoff\", retrieval=\"memory\", type=\"note\", task_id=\"<current_task>\")",
    },
    {
      intent: "Reorient mid-task without re-fetching the full briefing",
      tool: "datacore:warm_start",
      params: { agent: "<your_agent_id>", task_id: "<current_task_id>" },
      example: "datacore:warm_start(agent=\"<your_agent_id>\", task_id=\"<task>\", budget_tokens=2000)",
    },
  ],
  anti_patterns: [
    "Do not re-fetch a full briefing every step. Use search for targeted context.",
    "Do not pre-load worker catalog when your current step does not involve assignment.",
    "Do not assume an answer is missing because the briefing does not contain it. Search the event log before concluding.",
  ],
});
