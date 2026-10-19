# Phase 5 — Lazy memory access consumer adoption guide

Last updated: 2026-10-05

**Audience**: workers (official Codex, Claude Code, and AgY CLIs, plus other agents)
and operators (Claude Desktop front door) that consume
`front_door_briefing`. Worker task prompts can surface the access recipes;
custom Azure CLI wrappers have been retired.

**Status**: Runtime's current role-guidance contract is v3 and includes
`memory_access_patterns`. Token savings accrue when workers shift from
"pre-load everything" to "search for what I need".

---

## What changed in the contract

`front_door_briefing.role_guidance.contract` bumped from
`datacore_ai_team_role_guidance_v1` to `v2`. The v2 schema adds one
new required field:

```json
"role_guidance": {
  "contract": "datacore_ai_team_role_guidance_v2",
  "front_door_rules": [ ... ],
  "role_boundaries": [ ... ],
  "assignment_patterns": { ... },
  "worker_catalog": [ ... ],
  "memory_access_patterns": {
    "default_strategy": "Use the pre-loaded briefing for what to do NEXT. Use datacore:search (retrieval=memory) for WHY and HISTORY. ...",
    "tool_cost_signal": "Tools, cheapest first: datacore:search < datacore:warm_start < datacore:front_door_briefing. ...",
    "recipes": [
      {
        "intent": "Find prior decisions on a topic",
        "tool": "datacore:search",
        "params": { "retrieval": "memory", "type": "decision" },
        "example": "datacore:search(query=\"<topic>\", retrieval=\"memory\", type=\"decision\")"
      },
      ...
    ],
    "anti_patterns": [ ... ]
  }
}
```

The schema is closed (`additionalProperties: false`). Contract v3 retains the
v2 memory recipes and adds an explicit `model_aliases` list to each worker
catalog entry. `default_model_alias` and `default_worker_pattern` are optional:
some selectable families, including AgY, have no configured default. The
briefing's AgY entry is descriptive; it does not select a model for a task.

---

## Migration for hard-validating consumers

If your consumer validates the `contract` string against a literal:

```typescript
// BEFORE
if (briefing.role_guidance.contract !== "datacore_ai_team_role_guidance_v1") {
  throw new Error("unsupported contract version");
}

// AFTER — accept the current v3 contract
const SUPPORTED_CONTRACTS = new Set([
  "datacore_ai_team_role_guidance_v3",
]);
if (!SUPPORTED_CONTRACTS.has(briefing.role_guidance.contract)) {
  throw new Error(`unsupported contract: ${briefing.role_guidance.contract}`);
}
```

If your consumer treats `role_guidance` as opaque text fed to an LLM,
no migration needed — the new field appears in the prompt and the LLM
makes use of it.

---

## What workers should do

Official Codex, Claude Code, and AgY CLI workers should **default to lazy access**.
The patterns surface concrete recipes for common intents:

| Intent | Tool | Why over briefing |
|--------|------|-------------------|
| Find a prior decision | `datacore:search` (type=decision) | Cheaper than re-fetching briefing |
| Find a past lesson | `datacore:search` (type=lesson) | Cheaper than re-fetching briefing |
| Find what another worker concluded | `datacore:search` (source=...) | Briefing only shows recent N |
| Compressed long-history search | `datacore:search` (memory_kind=session_briefing) | session_briefings amortize event-log cost |
| Mid-task reorient | `datacore:warm_start` | Project-scoped preamble, cheaper than full briefing |

The implementation cost on the worker side is minimal: instead of
calling `front_door_briefing` every step, call `datacore:search` with
a targeted query. The Runtime is unchanged — only the worker's prompt
pattern shifts.

---

## What operators should do

Operators (Claude Desktop driving the front door) typically need the
**full briefing** for assignment and lifecycle decisions. The patterns
are surfaced in role_guidance so the operator can pass them through
to a worker's system prompt when dispatching — but operators
themselves continue using `front_door_briefing`.

---

## What worker-prompt maintainers should do

When composing an official CLI worker's task prompt, include the memory access
patterns from the Runtime contract. This is prompt guidance and does not
require a provider-specific launcher. Pseudocode:

```typescript
// When composing the worker task prompt, read the briefing for patterns
const briefing = await mcp.call("front_door_briefing", { project });
const patterns = briefing.role_guidance.memory_access_patterns;

// Build the worker's system prompt
const systemPrompt = `
You are ${workerAgentId}. ${roleSpecificContent}

## How to access memory efficiently
${patterns.default_strategy}

Tool cost order: ${patterns.tool_cost_signal}

Common recipes:
${patterns.recipes.map(r => `- ${r.intent}: ${r.example}`).join("\n")}

Avoid these anti-patterns:
${patterns.anti_patterns.map(a => `- ${a}`).join("\n")}
`;
```

This is **worker-prompt adoption work** — the Runtime contract is in place;
each executor's task instructions must choose whether and how to surface it.

---

## What NOT to do

- **Do not hardcode the recipes in worker prompts.** The Runtime's
  `memory_access_patterns` is the single source of truth. Prompts should
  refer to the contract instead of defining a competing copy.
- **Do not bypass the const check.** A future v3 might restructure
  the recipe shape; consumers that ignore the contract version will
  break silently.
- **Do not call `datacore:search` for what's in the briefing.** The
  briefing covers what to do NEXT; search covers WHY/HISTORY. Using
  search for "what's my current task" is more expensive than reading
  the briefing.
- **Do not rebuild a worker-side recipe heuristic.** If a recipe is
  missing, file a change against `services/runtime/src/features/memory/
  access-patterns.ts` so every consumer benefits.

---

## Token-savings model

Combined with Phase 4.5 cache hints, the lazy-access pattern shifts
the cost curve:

| Mode | 12-call session (today) |
|------|------------------------|
| Pre-load full briefing every step (today's default) | 1.0× |
| Phase 4.5: cached briefing prefix on stable fields | ~0.4× |
| Phase 4.5 + Phase 5: cached prefix + lazy search-for-history | ~0.2× |

The ~0.2× number assumes a typical task where the worker pre-loads
the briefing ONCE at start (with cached prefix), then makes 8-10
targeted `datacore:search` calls during execution instead of
re-fetching the briefing. Each search call is ~10% the cost of a
fresh briefing call.

---

## Verifying the savings

After worker task prompts adopt the patterns:

1. **Briefing calls per task**: should drop from "every step" to
   "once at start, once at handoff" — typically 2-3 calls per task.
2. **Search calls per task**: should rise to 5-15 — that's the
   trade. Search is much cheaper, so this is net positive.
3. **Total prompt tokens per task**: should drop 50-70% vs.
   pre-Phase-5 baseline. Measure on a fixed task type.

If search calls are NOT rising while briefing calls also stay high,
the worker instructions may not have adopted the pattern. Check the system or
task prompt for `memory_access_patterns.recipes`.
