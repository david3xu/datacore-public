---
node_id: task-brief
aliases: ["task-brief"]
up: "[[front-door]]"
code_file: services/runtime/src/features/front-door/task-brief.ts
kind: service
layer: front-door
depends_on:
  - services/runtime/src/features/decisions/supersession.ts
  - services/runtime/src/features/facts/service.ts
  - services/runtime/src/features/planning-ledgers/projection-links.ts
  - services/runtime/src/features/planning-ledgers/projection-view.ts
  - services/runtime/src/features/planning-ledgers/projection.ts
  - services/runtime/src/features/planning-ledgers/service.ts
  - services/runtime/src/features/tasks/service.ts
  - services/runtime/src/features/tasks/types.ts
  - services/runtime/src/features/workers/service.ts
  - services/runtime/src/features/workers/sessions.ts
  - services/runtime/src/platform/contracts/bounds.ts
risk: medium
code_sha: cf2bc0509c728ff078545723606bff2a4e8eec2d
last_verified: 2026-06-14
tags: [front-door, lifecycle, task-brief]
---

# task-brief.ts
## Summary
Runtime-side task brief assembly exposes a single `TaskBrief` payload per task so warm_start, dispatched workers, and RTC tooling stop re-scanning the event log.
## Responsibilities
- Pull the canonical Runtime task view plus its team state, lease, blocker history, and `latest_actions` so every field in the published `contracts/mcp/warm_start.json` `task_brief` object has a single authoritative source.
- Enrich the brief with planning-ledger links, decision facts, and worker-session metadata while filtering decisions through ADR 0023 and ensuring ledger entries obey ADR 0020 semantics.
- Degrade gracefully by returning sensible defaults (empty arrays, `null` fields, synthetic event ids) whenever dependent projections fail, keeping warm_start tolerant of partial data.
## Edges
- Depends on Runtime task plumbing: [[tasks]] and [[tasks]] for `TaskView`, dependencies, evidence, and team-state projections.
- Synthesizes decision context via [[facts]] and [[decisions]] so controlling decisions surfacing in warm_start respect supersession filters.
- Bridges planning-ledger references through [[planning-ledgers]], `projection.js`, `projection-links.js`, and `projection-view.js` to map ledger items whose `linkedTaskIds` or explicit `ledger_link` events touch the task.
- Mirrors worker-session and lease projections from [[workers]] and [[workers]] so callers see the same resumable session hints warm_start already uses.
- Normalizes ledger-lookup bounds via [[platform]] to paginate ledger query results safely.
## Decisions
- ADR 0022 binds Runtime to publishing this brief instead of letting every worker recompute it from raw events, giving the warm_start client a single authoritative artifact.
- ADR 0023 requires decision facts to be filtered to non-superseded entries with resolved statuses before appearing in `controlling_decisions`.
- ADR 0020 defines how planning-ledger items and manual `ledger_link` events connect to tasks, which governs what appears in `linked_ledger_items`.
## Risk
- Projection failures (facts, ledgers, worker sessions) already degrade to empty fields; rewrites that reintroduce throw paths will make warm_start unreliable.
- Normalizing `workspace_intent`, `brief_event_id`, and `latest_actions` is contract-critical—changes risk breaking downstream dispatch correlation or workspace intent consumers.
- Field-set drift (phase, evidence lists, blocker structure) can break MCP clients expecting the precise shape published today.
## Open the real code when
- You need to confirm what `pickLatestActions`, `pickLatestBlocker`, or `pickCurrentLease` actually surface so you know which downstream contract is promised.
- You must trace how `collectLinkedLedgerItems` deduplicates between ledger item back-references and explicit link events before relying on `linked_ledger_items` ordering.
- You are handling failure paths where one of `getTaskTeamState`, `listPlanningLedgers`, or `listWorkerSessions` rejects and must ensure the brief still assembles without throwing.
