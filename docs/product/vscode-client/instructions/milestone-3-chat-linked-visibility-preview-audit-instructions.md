# Datacore VS Code Client Milestone 3 Chat-Linked Visibility Preview Audit Instructions

Last updated: 2026-06-25

## Purpose

Audit the Milestone 3 design-stage preview before implementation begins.

This is a review task. Do not implement extension code. Only edit docs if you find a concrete preview defect that must be fixed before approval.

## Baseline

The Milestone 3 preview should exist at:

```text
docs/product/vscode-client/previews/milestone-3-chat-linked-visibility-preview.md
```

Milestone 3 implementation must remain blocked until this preview is accepted.

## Required read order

1. `docs/product/vscode-client/design/product-architecture.md`
2. `docs/product/vscode-client/design/roadmap.md`
3. `docs/product/vscode-client/previews/milestone-3-chat-linked-visibility-preview.md`
4. `docs/product/vscode-client/instructions/milestone-3-chat-linked-visibility-implementation-instructions.md`
5. `docs/product/vscode-client/reports/milestone-2-implementation-report.md`
6. `packages/runtime-contracts/src/runtime-http-paths.ts`
7. `packages/runtime-contracts/src/runtime-client-contracts.ts`

Do not inspect `services/runtime/src` to justify the preview. The VS Code client must rely only on published package contracts.

## Audit goal

Decide whether the Milestone 3 preview is acceptable as the UI and contract gate for implementation.

The preview is acceptable only if it keeps Chat as the only product surface, scopes visibility to the single task created by the current chat flow, uses published Runtime HTTP contracts only, and excludes dashboard/board/edit/polling drift.

## Audit questions

Answer every question from the preview and published package contracts:

1. Does the preview keep one chat panel as the only product surface?
2. Is linked-task visibility scoped to the single chat-created `task_id`, not a global list or client-side-filtered board?
3. Does the preview use the narrowest sufficient published Runtime HTTP contract?
4. Is `RUNTIME_TASK_TEAM_STATE_PATH` accurately described as `/api/v1/task-team-state`?
5. Are `RuntimeTaskTeamStateResponse`, `RuntimeTaskTeamState`, and `mapRuntimeTaskTeamStateResponse` real published exports?
6. Do the proposed UI fields map to real `RuntimeTaskTeamState` fields or to the already-created task reference (`task_id`, `event_id`, `project`)?
7. Does the preview explicitly avoid MCP, Coordinator, Gateway, worker-supervisor, and `services/runtime/src` dependencies?
8. Does it avoid `/search`, `/memory`, `/chat`, `/conversation`, streaming, and invented chat/memory contracts?
9. Are refresh rules event-driven/manual only, with no hidden polling or timers?
10. Are disconnected, auth failure, missing project, and no-data states distinct and honest?
11. Does the preview keep token values out of rendered UI and logs?
12. Does it forbid edit/apply/reject/stage/revert/merge/claim/wake controls?
13. Does it forbid dashboard, Mission Control, task board, worker board, timeline/evidence panel, code-change UI, and Plan/Agent selectors?
14. Is the "next implementation scope" concrete enough to implement without guessing?
15. Does the preview avoid overclaiming live Runtime/F5 validation?

## Required validation

Run:

```bash
./scripts/check-docs.sh
```

Run these contract/documentation checks and explain findings:

```bash
rg -n "RUNTIME_TASK_TEAM_STATE_PATH|RuntimeTaskTeamStateResponse|RuntimeTaskTeamState|mapRuntimeTaskTeamStateResponse" packages/runtime-contracts/src
rg -n "dashboard|Mission Control|task board|worker board|timeline|evidence|code-change|Plan|Agent" docs/product/vscode-client/previews/milestone-3-chat-linked-visibility-preview.md
rg -n "mcp|Coordinator|Gateway|worker-supervisor|services/runtime/src|/search|/memory|/chat|/conversation|stream" docs/product/vscode-client/previews/milestone-3-chat-linked-visibility-preview.md
rg -n "setInterval|poll|timer|auto-refresh|apply|reject|stage|revert|merge|claim|wake" docs/product/vscode-client/previews/milestone-3-chat-linked-visibility-preview.md
```

Matches in the preview are expected when they appear in explicit exclusion or boundary language. Flag matches only when the preview asks implementation to add a forbidden surface or behavior.

## Required output

Return one of:

```text
# APPROVE
```

or:

```text
# REWORK NEEDED
```

If approved, include:

1. concise audit summary
2. answers to the audit questions
3. validation results
4. constraints that must carry into implementation
5. any remaining manual F5 or live Runtime limitation

If rework is needed, include:

1. exact file-level issues
2. why each issue violates the roadmap, architecture, published contracts, or milestone gate
3. required fixes
4. validation that must be rerun after fixes

