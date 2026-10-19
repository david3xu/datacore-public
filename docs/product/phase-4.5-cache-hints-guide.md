# Phase 4.5 — Cache hints consumer adoption guide

Last updated: 2026-09-26

**Audience**: consumers of `front_door_briefing` — Claude Desktop's MCP
config / system prompt logic, official Codex and Claude Code worker prompts,
and third-party agents. The optional Local Edition LiteLLM profile is a
separate path; official CLI workers bypass it.

**Status**: Runtime ships cache hints as of this commit. Tokens are
saved only when consumers ACT on the hints. This doc tells consumers
exactly what to do.

---

## The contract Runtime now publishes

Every `front_door_briefing` response includes a `cache_hints` object:

```json
{
  "active_tasks_by_phase": { ... },
  "blockers": [ ... ],
  "next_steps": [ ... ],
  "project_context": { ... },
  "recent_decisions": [ ... ],
  "recent_lessons": [ ... ],
  "role_guidance": { ... },
  "task_team_states": [ ... ],
  "worker_liveness_caveat": "...",
  "worker_summary": { ... },
  "workers": [ ... ],
  "cache_hints": {
    "schema_version": 1,
    "stable_fields": ["role_guidance", "worker_liveness_caveat"]
  }
}
```

**Definition of "stable"**: a sequential pair of briefing calls 5 minutes
apart in the same project will return byte-for-byte identical content
for these fields, barring a project-config change or bundle upgrade.

**Definition of "variable"**: anything NOT in `stable_fields`. Task
state, worker liveness, recent decisions, etc. — changes per call.

The `schema_version` will bump (with backward-compatible additions)
only if the contract changes. Consumers MUST check `schema_version`
before applying the hints; an unrecognized version = treat the
whole response as variable.

---

## What consumers should do with the hints

When constructing an LLM prompt that includes the briefing, split the
response by stable vs variable and apply provider-specific cache
markers to the stable portion.

### Example: Anthropic API (Claude Desktop, claude.ai workers)

```typescript
// Pseudocode for a consumer that wraps the briefing into a prompt.
const briefing = await mcp.call("front_door_briefing", { project });

if (briefing.cache_hints?.schema_version === 1) {
  const stableContent = pickFields(briefing, briefing.cache_hints.stable_fields);
  const variableContent = omitFields(briefing, briefing.cache_hints.stable_fields);

  // Build the LLM messages with cache_control on the stable block.
  const messages = [
    {
      role: "user",
      content: [
        {
          type: "text",
          text: `## Stable project context\n${JSON.stringify(stableContent, null, 2)}`,
          cache_control: { type: "ephemeral" },  // Anthropic prompt cache marker
        },
        {
          type: "text",
          text: `## Current state\n${JSON.stringify(variableContent, null, 2)}`,
          // NO cache_control — varies per call.
        },
      ],
    },
    // ... rest of user/assistant turns ...
  ];
}
```

The stable block is cacheable for ~5 minutes by Anthropic; subsequent
calls in the same session reuse the cached portion at ~10% of original
token cost.

### Example: Azure OpenAI through the optional Local Edition proxy

Azure OpenAI does not currently support Anthropic-style prompt caching.
However, Azure deployments WITH provisioned throughput benefit from
identical-prefix detection — if `stableContent` is included as a stable
prefix in the prompt (always serialized the same way, always positioned
first), the model's input-token cache may still amortize cost across
calls. Test with your specific deployment to confirm.

For non-cached Azure paths, the hints still have value: a consumer can
choose to OMIT the stable block on follow-up calls within a session,
relying on the model's running context window to retain it from the
first call. This trades context-window cost for prompt cost.

### Generic guidance (any provider)

1. Always check `cache_hints.schema_version` first. If unrecognized,
   treat the entire response as variable.
2. Serialize stable content with **stable byte representation** —
   the same field order, the same indentation, the same string encoding
   — across calls. Any difference (whitespace, key order) defeats the
   cache.
3. Place stable content BEFORE variable content in the prompt. Cache
   matchers walk from the start.
4. Re-fetch the briefing whenever the project state could plausibly
   have changed (new tasks, decisions, worker registrations). The
   stable portion stays cacheable; the variable portion just refreshes.

---

## What NOT to do

- **Do not assume `stable_fields` is static.** Future schema versions
  may add or remove fields. Always read the list from the response.
- **Do not cache the entire response.** The variable portion changes
  per call; caching it would serve stale state.
- **Do not bypass the `schema_version` check.** A future v2 might
  include semi-stable fields with different TTL semantics. Treat any
  unknown version as fully-variable to stay safe.
- **Do not rebuild a stable-field detector heuristic in the consumer.**
  Runtime is the source of truth for what's stable; consumers consume
  the hints, they don't derive their own.

---

## When the hints save you tokens (and when they don't)

The cache hits compound by repetition. A single one-shot call against
the briefing saves nothing — the cache write costs the same as a fresh
read. The savings accrue across multiple calls within a session window
(~5 min for Anthropic's ephemeral cache).

Approximate savings model (Anthropic, 1-hour session, 12 briefing calls):

| Mode | Total briefing tokens | Effective cost |
|------|----------------------|----------------|
| No caching | 12 × full briefing | 1.0× |
| Cache hits on stable portion | 12 × (variable + 10% × stable) | ~0.4× |
| Cache hits + briefing budget cap | 12 × (variable + 10% × stable, capped) | ~0.3× |

The Phase 4.5 contract enables the middle row. Combined with the Phase
4 budget cap, you get the bottom row. The combination is what makes
this leverage real.

---

## Verifying the savings

After a consumer adopts the hints, measure:

1. **Cache hit rate** — Anthropic's response headers include cache hit
   info. Should be >60% on the cached portion for a 5+ minute session.
2. **Prompt tokens per call** — should drop ~30-50% on cache hits.
3. **Token cost** — should drop ~50-70% across the same session vs.
   pre-Phase 4.5 baseline.

If hit rate is low (<30%), the most common cause is non-deterministic
serialization of the stable content (whitespace, key order). Stabilize
the serialization first.
