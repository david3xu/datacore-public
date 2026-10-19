# Phase 8 — Typed handoff scratchpad

**Audience**: workers (official Codex and Claude Code CLIs, plus other agents)
that work across lifecycle phases on the same task; maintainers of worker task
prompts.

**Status**: Runtime ships the task-scoped handoff-note convention.
Gap 7's structured summary producer was retired in codebase remediation
Stage 4 (2026-09-26); 0.1.65 release notes preserve its shipped history.
The worker-session parser still accepts old summary fields. The note-based
handoff convention below remains the active cross-worker mechanism.

The actual "shared memory" between workers in a task lifecycle —
where an implementer leaves rejected approaches for the reviewer,
or a reviewer leaves required changes for the next implementer.

---

## The original Phase 8 framing said "new event type"

The strategy doc (`docs/product/phase-5-plus-strategy.md`, Move 5)
proposed a new `task_scratchpad` event type. After codebase
investigation that scope was reduced — see "Why no new event type"
below.

---

## What workers actually do

Phase 8 adds 2 recipes to the `MEMORY_ACCESS_PATTERNS` Runtime
contract introduced in Phase 5. Workers see them through
`front_door_briefing.role_guidance.memory_access_patterns.recipes`:

### Recipe 1: Write a handoff note

```text
intent: Leave a handoff note for the next worker on this task
        (rejected approaches, gotchas, half-finished investigations)

tool:   datacore:log_event
params: { type: "note", task_id: "<current_task_id>", directed_to: "<next_worker_or_phase>" }

example: datacore:log_event(
           type="note",
           project="<project>",
           source="<your_agent_id>",
           content="Rejected approach X because Y; consider Z next.",
           context={ task_id: "<task>", directed_to: "review", tag: "handoff" }
         )
```

**When to write**: at any natural breakpoint in your work — when
you reject an approach, when you discover a constraint, when you
finish a sub-task and the next worker needs context to continue.
The note persists in the event log; it does not block your current
work.

**`directed_to` conventions** (free-form string, but standard values):
- `"review"` — note is for the reviewer
- `"rework"` — note is for the next implementer after rework
- `"implementation"` — note is for the next implementer
- `"<specific_agent_id>"` — targeted at a named worker
- Omit entirely if the note is general task context, not directed

### Recipe 2: Read handoff notes left for you

```text
intent: Read handoff notes left for you on the current task

tool:   datacore:search
params: { retrieval: "memory", type: "note", task_id: "<current_task_id>" }

example: datacore:search(
           query="handoff",
           retrieval="memory",
           type="note",
           task_id="<current_task>"
         )
```

**When to read**: at the start of your work on a task, BEFORE doing
research. The previous worker may have already explored the space and
left signposts. Reading first saves the rediscovery cost.

---

## Why no new event type

The original strategy doc proposed `task_scratchpad` as a new event
type. Investigation showed `note` (existing) + `_memory-context.json`
(existing) already support every field needed:

| Need | Available field |
|------|----------------|
| Scope to a task | `context.task_id` |
| Target a specific worker/phase | `context.directed_to` |
| Phase at write time | `context.phase` |
| Filterable tag (e.g. "handoff") | `context.tag` |
| Free-form structured data | `context.metadata` |
| Searchable | `datacore:search(type=note, task_id=...)` |

Adding a new event type would have:
- Forced every projection to learn about it (memory, search, briefing)
- Introduced parallel infrastructure for what `note` already handles
- Created a "two ways to leave a note" problem (which one do workers
  choose?)

The recipes-only approach delivers the same shared-memory capability
in 4 lines of Runtime code instead of a new schema. This matches the
project's "use existing primitives" discipline.

**Trade-off**: handoff notes are indistinguishable from regular notes
in the event log without checking `context.tag === "handoff"` or
`context.directed_to`. That is acceptable because:
- Workers don't distinguish by event type at read time; they query
  by `task_id` and let the recipe + content speak for itself.
- Future evolution can add a memory_kind value (`"handoff_note"`) to
  `_memory-context.json` if cross-cutting analytics need to count
  handoffs separately. That bump is additive and forward-compatible.

---

## Worker lifecycle scenarios

### Scenario 1: Implementer rejects an approach

```text
[implementer working on task T1, phase=implementation]
… tries approach X, hits a constraint, picks approach Y instead …

implementer: datacore:log_event(
  type="note",
  source="codex-worker@gpt-6-luna",
  content="Tried approach X (caching at the storage layer). Hit a
           consistency problem when concurrent workers write to
           the same key. Switched to approach Y (caching at the
           tool layer) which is what shipped. If a future reviewer
           wonders why X was rejected, see commit <hash>.",
  context={ task_id: "T1", directed_to: "review", phase: "implementation", tag: "handoff" }
)
```

### Scenario 2: Reviewer finds a problem and leaves instructions

```text
[reviewer working on task T1, phase=review]
… review concludes "rework needed" with specific items …

reviewer: datacore:log_event(
  type="note",
  source="codex-review@gpt-6-luna",
  content="Rework needed: (1) error path A doesn't handle null
           correctly — see line 142 of service.ts. (2) test for
           case B is missing. (3) the cache TTL chosen in approach
           Y is too aggressive for production load.",
  context={ task_id: "T1", directed_to: "rework", phase: "review", tag: "handoff" }
)
```

### Scenario 3: Rework implementer reads before starting

```text
[implementer picks up T1 in rework phase]

implementer: datacore:search(
  query="handoff", retrieval="memory", type="note", task_id="T1"
)
# Returns: reviewer's notes from scenario 2 + original implementer's
# notes from scenario 1. Now has full context without rediscovering.
```

---

## What NOT to do

- **Do not write handoff notes for every step.** Notes are for
  inflection points (rejected approach, found constraint, finished
  sub-task), not running commentary.
- **Do not use handoff notes as the primary execution log.** That's
  what task lifecycle events (task_start, task_complete, task_block)
  are for.
- **Do not skip reading handoff notes when picking up a task.** The
  whole value of the convention is the receiving worker actually
  reading what was left.
- **Do not include sensitive data in handoff notes.** Notes are
  searchable across the project; treat them as the same trust
  boundary as decisions and lessons.

---

## How worker prompts can help adoption

Workers don't automatically follow these recipes. Their task instructions can
surface the patterns; the custom Azure CLI wrappers that previously did this
work have been retired.

Pseudocode addition to the worker-prompt guidance already described
in `docs/product/phase-5-lazy-memory-guide.md`:

```typescript
// In the worker task prompt assembly, after the lazy-access
// recipe block from Phase 5 …

const handoffWriteRecipe = patterns.recipes.find(
  (r) => r.intent.startsWith("Leave a handoff note"),
);
const handoffReadRecipe = patterns.recipes.find(
  (r) => r.intent.startsWith("Read handoff notes"),
);

systemPrompt += `

## Handoff scratchpad
Before starting work on a task:
  ${handoffReadRecipe.example}

When you reject an approach or finish a sub-task with context the
next worker needs:
  ${handoffWriteRecipe.example}

Do not write handoff notes for every step — only at inflection points.
`;
```

This is per-executor prompt adoption work. The Runtime contract is now in
place; worker instructions can be updated independently.

---

## Measuring whether the convention is being used

After worker-prompt adoption, query the event log:

```text
# How many handoff notes per active task this week?
datacore:search(
  query="handoff",
  retrieval="memory",
  type="note",
  limit=100
)

# Filter results by context.tag === "handoff" or context.directed_to
# set. Count by source agent_id to see which workers are leaving notes.
```

A healthy adoption pattern: ~1-3 handoff notes per multi-phase task,
predominantly written at phase transitions. Zero notes across many
tasks = adoption hasn't happened yet (update worker instructions). 10+
notes per task = workers are over-using the channel (tune the
system prompt to be more selective).
