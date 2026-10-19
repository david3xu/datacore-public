# Next-stage strategy: shared memory + AI worker token efficiency

**Audience**: project owner deciding what Phase 5/6/7 actually becomes.

**Context**: Phase 4 shipped (commit `0951f03`) — workers now have token_estimate
on reads, budget-capped briefing, stale session eviction, and session_briefing
compression. Existing roadmap names Phase 5 ("Semantic Memory") and Phase 6
("Gateway Support Row"), but neither commits to a concrete contract. This doc
proposes how to fill those slots based on the highest-leverage moves available.

---

## Two threads, one system

The question "save AI worker tokens" and the question "make shared memory
work" are related but not the same:

| Thread | What it optimizes | Phase 4 status |
|--------|-------------------|----------------|
| **Efficiency** — cost per worker call | Tokens spent fetching context | Partially solved (compression, budget cap) |
| **Collaboration** — value per worker call | What a worker learns from prior workers | Barely started (lessons exist; workers can't leave each other notes) |

The five moves below are ranked by leverage × effort. The first three are
mostly Thread 1; the last two are Thread 2.

---

## Move 1 — Prompt caching for stable briefing prefixes (TIER 1)

**What**: structure briefing output so Anthropic's prompt cache absorbs the
stable prefix (worker catalog, project rules, AI worker patterns, recent
lesson summaries) while the variable suffix (current task state, latest
decisions, active workers) stays fresh.

**Why it's tier 1**: Anthropic prompt caching cuts cached-portion costs by
~90%. A worker polling `front_door_briefing` every 5 minutes during a 3-hour
session today re-pays for the entire briefing every call. With caching,
~70% of the briefing is cached, so a 36-call session drops from ~36× full
cost to ~36× (30% full + 70% × 10%) = **~37% of today's cost**. The
prefix vs. suffix split is already implicit in briefing.ts's layer structure
(B1:worker_catalog and B2:recent_lessons are stable; B4:workers_detail and
B5:task_team_states change every call).

**Effort**: ~half day. Adds `cache_control: { type: "ephemeral" }` markers
to the briefing wire format and reshapes the output to put stable layers
first. No new MCP tool, no new schema, no embeddings infrastructure.

**Why it's not on the existing roadmap**: it post-dates the Anthropic cache
GA and isn't in anyone's design doc. Easy to miss; easy to add.

**Recommendation**: ship this as Phase 4.5 (small follow-on) before Phase 5
begins. It's the single highest-leverage move in the system today.

---

## Move 2 — Lazy / agentic memory access (TIER 1)

**What**: change the model from "Runtime pushes a big briefing → worker reads
it" to "Runtime pushes a small briefing → worker calls `search_memory(query)`
when it needs more". Workers fetch only the slice they need for the current
step, in their own words.

**Why it's tier 1**: today's briefing pre-loads context the worker may or may
not use. A worker fixing a typo doesn't need the worker catalog. A worker
investigating an architectural choice doesn't need recent task team states.
Lazy fetching trades round-trips for tokens. Empirically (from Claude Code's
own design): workers given a `search` tool use 30-60% fewer prompt tokens
than workers given pre-loaded context, because they only pull what they need.

**Effort**: 2-3 days. New MCP tool `search_memory(query, limit, ...)` (mostly
exists already as `datacore:search`). The harder piece is reshaping worker
system prompts so they default to "ask, don't assume". Most of that is
prompt engineering, not Runtime code.

**Why it's tier 1 anyway**: it changes the cost model from "every worker
pays full briefing tax" to "every worker pays only what they query for".
That compounds with prompt caching: small cached briefing prefix + lazy
pulls beats large pushed briefing.

**Recommendation**: this is Phase 5. The existing "Semantic Memory" label is
actually a step further (Move 3); this Move 2 is the prerequisite that
makes Move 3 worth shipping.

---

## Move 3 — Semantic retrieval over events (existing roadmap Phase 5)

**What**: an embedding index over the event log so `search_memory(query)`
returns the top-K most *relevant* events, not just the most recent ones.
Today the memory projection filters by type + recency; tomorrow it filters
by semantic similarity.

**Why it's tier 1**: at any non-trivial project history (~1000 events), the
"recent N" filter is a poor proxy for "relevant to my current question".
A worker asking "have we hit this auth bug before?" needs vector similarity
against past lessons, not the last 20 lessons. Semantic retrieval is what
makes a long-history project's memory usable instead of noisy.

**Effort**: high. Needs pgvector or a sidecar embedding store, an embedding
pipeline (per-event embedding at write time + drift-aware re-embedding),
and a retrieval layer. The skeleton exists at
`services/runtime/src/features/memory/relevance-projection.ts` per the
existing roadmap inventory.

**Recommendation**: this is the real Phase 6 (renumbered up). It's the
highest-leverage move when project history is large, but it's also the
most infrastructure-heavy. Ship Move 2 (lazy access) first so the
embedding investment has somewhere to plug into.

---

## Move 4 — Per-worker context profiles (TIER 2)

**What**: each worker family gets a different default briefing slice. A
reviewer gets recent decisions + lessons + the review task's evidence trail.
An implementer gets the task spec + adjacent code structure + active workers.
A coordinator agent gets the staffing dashboard + queue state. Today every
worker gets the full briefing.

**Why it's tier 2**: real savings (maybe 30-40% briefing size reduction per
worker), but not transformational. The bigger wins are upstream (caching,
lazy access). This is "polish efficiency" rather than "change the model".

**Effort**: 1-2 days. The AI worker catalog already names families with
phases (`research/design/decision`, `implementation/rework`, `review`,
`close`). Map family→layer-mask. Apply at briefing assembly time.

**Recommendation**: Phase 7 candidate. Useful, low-risk, but don't ship it
before measuring which layers each family actually reads (so the mask reflects
real usage, not assumption).

---

## Move 5 — Typed handoff scratchpad between workers (TIER 2, collaboration)

**What**: a new event type `task_scratchpad` (or similar) that lets workers
leave durable, structured notes for the next worker in the lifecycle.
Implementer finishes implementation, writes: "the deeper bug was in X;
also worth checking Y; rejected approach Z because of W". The reviewer's
next briefing surfaces this scratchpad alongside the task spec. The next
implementer (if rework) sees the rejected approaches first.

**Why it's tier 2**: this is the actual "shared memory" thread. Today
workers can't leave structured notes for each other — only the planning
ledger (high-level) and lessons (post-task). A scratchpad fills the gap
between "this is the task spec" and "here's everything else worth knowing
about it". Reduces re-derivation cost for downstream workers.

**Effort**: 2 days. New event type + schema, new MCP tool
`task_scratchpad_write`, briefing-side integration so the scratchpad
surfaces in the relevant task's section.

**Why it's not tier 1**: the cost it removes (re-derivation by downstream
workers) is real but bounded. The cost Moves 1-3 remove (prompt tokens on
every call) scales with usage.

**Recommendation**: Phase 8 candidate. Genuine "shared memory" but lower
leverage than the first three.

---

## Recommended phase ordering

```
Phase 4    DONE — token-estimate, budget-capped briefing, eviction, compression
Phase 4.5  Move 1 — Prompt caching markers in briefing                (½ day)
Phase 5    Move 2 — Lazy/agentic memory access via search_memory tool (2-3 days)
Phase 6    Move 3 — Semantic retrieval (embeddings + pgvector)        (~2 weeks)
Phase 7    Move 4 — Per-worker context profiles                       (1-2 days)
Phase 8    Move 5 — Typed handoff scratchpad                          (2 days)
(was 6)    Gateway Support Row — renumber to Phase 9
```

The key observation: **the existing Phase 5 ("Semantic Memory") is actually
two phases worth of work, and the cheaper one comes first.** Moves 1, 2, and
4 together cost ~5 days and likely cut worker token spend by 50-70% for the
common case. Move 3 (embeddings) is the bigger architectural piece that
only pays off once Moves 1+2 are in place.

---

## What NOT to do

- **Don't build a generic agent-memory framework.** LangChain-style abstractions
  hide the actual data model. The current event-sourced shape is the right one
  for this system; the moves above sharpen what's there rather than replace it.
- **Don't pre-compute summaries you don't need.** Eager summarization (e.g.,
  computing a 1-sentence summary for every event at write time) is expensive
  and most of it is never read. Lazy summarization triggered by retrieval is
  strictly better.
- **Don't switch to a real tokenizer server-side.** The `estimateTokens`
  heuristic (chars/4) is precise enough for budget decisions. The cost of a
  real tokenizer (a CPU-bound call per response, or shipping a tokenizer
  library into the runtime container) is not worth the marginal accuracy.
- **Don't ship per-worker profiles (Move 4) before measuring real usage.**
  Today's briefing might already be ignored by 60% of workers in a phase
  Claude doesn't sample. Trim based on data, not assumption.
- **Don't build cross-project memory yet.** Project scoping is a feature, not
  a limitation. Cross-project semantic search becomes valuable AFTER per-project
  semantic search is proven, not before.

---

## How to verify each move actually saved tokens

Before adopting any move as "done", run the same task flow with and without
the change and measure:

1. **Total prompt tokens per session** — primary metric.
2. **Cache hit rate** (after Move 1) — should be >60% for the cached prefix.
3. **Tool calls per task** (after Move 2) — should go UP (workers asking
   instead of pre-reading) while total tokens go DOWN.
4. **Briefing assembly time** — should not increase materially; if it does,
   the move shifted cost from worker to runtime without net win.

Without these measurements, "shared memory + token efficiency" remains a
vibe-based architecture decision. With them, each move proves its worth on
real workloads.
