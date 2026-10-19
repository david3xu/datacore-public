# Datacore VS Code Client Milestone 3 Chat-Linked Visibility Audit Instructions

Last updated: 2026-06-25

## Purpose

Audit the completed Milestone 3 implementation for the chat-only VS Code client.

This is a review task. Do not implement new features. Only make changes if the audit finds a concrete defect that must be fixed before approval.

## Baseline

Milestone 3 should already be implemented under:

```text
clients/vscode-extension/
```

The implementation report should exist at:

```text
docs/product/vscode-client/reports/milestone-3-implementation-report.md
```

## Required read order

1. `docs/product/vscode-client/design/product-architecture.md`
2. `docs/product/vscode-client/design/roadmap.md`
3. `docs/product/vscode-client/previews/milestone-3-chat-linked-visibility-preview.md`
4. `docs/product/vscode-client/instructions/milestone-3-chat-linked-visibility-implementation-instructions.md`
5. `docs/product/vscode-client/reports/milestone-2-implementation-report.md`
6. `docs/product/vscode-client/reports/milestone-3-implementation-report.md`
7. `clients/vscode-extension/README.md`
8. actual source under:
   - `clients/vscode-extension/package.json`
   - `clients/vscode-extension/src/chat/`
   - `clients/vscode-extension/src/runtime/`
   - `clients/vscode-extension/src/shared/`
   - `clients/vscode-extension/src/extension.ts`
9. published contract surfaces:
   - `packages/runtime-contracts/src/runtime-http-paths.ts`
   - `packages/runtime-contracts/src/runtime-client-contracts.ts`

Do not justify the implementation by reading or depending on `services/runtime/src`.

## Audit goal

Decide whether Milestone 3 is acceptable as implemented.

The implementation is acceptable only if it preserves the chat-only product direction, links visibility to exactly the Runtime task created by the current chat flow, uses published Runtime HTTP contracts only, and avoids dashboard/board/timeline/evidence/code-change/edit/polling drift.

## Audit questions

Answer every question from source, not only from the report:

1. Does Chat remain the only product surface?
2. Is linked-task visibility scoped to the single chat-created `task_id`, not a global list or client-side-filtered task board?
3. Is the created `task_id`, `event_id`, and project kept only in memory and replaced by the next chat-created task?
4. Does the adapter fetch only `RUNTIME_TASK_TEAM_STATE_PATH` for linked-task state?
5. Does the adapter build `GET /api/v1/task-team-state?task_id=<id>&project=<project>` and map with `mapRuntimeTaskTeamStateResponse`?
6. Is the task-team-state response structurally guarded before mapping so malformed payloads become visible failures?
7. Are MCP, Coordinator, Gateway, worker-supervisor, and `services/runtime/src` avoided?
8. Are `/search`, `/memory`, `/chat`, `/conversation`, streaming, and invented chat/memory contracts avoided?
9. Is refresh limited to task creation, explicit refresh, and the existing configuration-change refresh, with no hidden polling/timers?
10. Are disconnected, auth failure, missing project, no-token, no-data, and malformed-payload states visible and distinct?
11. Are task, worker, lifecycle, review, and action fields read-only?
12. Are fake assistant answers and fake task/worker/evidence results avoided?
13. Are token values never rendered or logged?
14. Are dashboard, Mission Control, global task list, task board, worker board, timeline/evidence panel, code-change UI, Plan/Agent selectors, and edit/apply/claim/wake controls absent?
15. Do validation and audit grep results match the actual source?
16. Does the implementation report avoid overclaiming manual F5 or live Runtime coverage?

## Required validation

Run:

```bash
cd clients/vscode-extension && bun run check
cd clients/vscode-extension && rm -rf out && bun run compile
./scripts/check-docs.sh
```

Run these audit greps over `clients/vscode-extension/src` and explain any benign matches:

```bash
rg -n "services/runtime/src|child_process|exec\\(|spawn\\(|execSync|spawnSync" clients/vscode-extension/src
rg -n "mcp|coordinator|gateway|worker.?supervisor" clients/vscode-extension/src
rg -n "Mission Control|dashboard|worker board|task board|timeline|evidence|code-change" clients/vscode-extension/src
rg -n "apply|reject|stage|unstage|revert|discard|checkout|merge|worktree" clients/vscode-extension/src
rg -n "setInterval|startAutoRefresh|scheduleRefresh|poll" clients/vscode-extension/src
rg -n "/search|/memory|/chat|/conversation|stream" clients/vscode-extension/src
rg -n "all tasks|task list|task board|worker board|dashboard|Mission Control" clients/vscode-extension/src
```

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
4. constraints that must carry into Milestone 4
5. any remaining manual F5 or live Runtime limitation

If rework is needed, include:

1. exact file-level issues
2. why each issue violates the instructions or preview
3. required fixes
4. validation that must be rerun after fixes

