# Datacore VS Code Client Milestone 3 Chat-Linked Visibility Preview Audit Messages

Last updated: 2026-06-25

## Audit message

```text
Audit the Datacore VS Code Client Milestone 3 chat-linked visibility preview before implementation.

This is a review task. Do not implement extension code. Only edit docs if you find a concrete preview defect that must be fixed before approval.

Use:
docs/product/vscode-client/instructions/milestone-3-chat-linked-visibility-preview-audit-instructions.md

Read:
1. docs/product/vscode-client/design/product-architecture.md
2. docs/product/vscode-client/design/roadmap.md
3. docs/product/vscode-client/previews/milestone-3-chat-linked-visibility-preview.md
4. docs/product/vscode-client/instructions/milestone-3-chat-linked-visibility-implementation-instructions.md
5. docs/product/vscode-client/reports/milestone-2-implementation-report.md
6. packages/runtime-contracts/src/runtime-http-paths.ts
7. packages/runtime-contracts/src/runtime-client-contracts.ts

Audit from the preview and published package contracts only. Do not inspect or depend on services/runtime/src.

Questions:
1. Does the preview keep one chat panel as the only product surface?
2. Is visibility scoped to the single chat-created task_id, not a global list or board?
3. Does the preview use the narrowest sufficient published Runtime HTTP contract?
4. Is RUNTIME_TASK_TEAM_STATE_PATH accurately described as /api/v1/task-team-state?
5. Are RuntimeTaskTeamStateResponse, RuntimeTaskTeamState, and mapRuntimeTaskTeamStateResponse real published exports?
6. Do proposed UI fields map to real RuntimeTaskTeamState fields or the already-created task reference?
7. Are MCP, Coordinator, Gateway, worker-supervisor, and services/runtime/src excluded?
8. Are /search, /memory, /chat, /conversation, streaming, and invented chat/memory contracts avoided?
9. Are refresh rules manual/event-driven only, with no hidden polling/timers?
10. Are disconnected, auth failure, missing project, and no-data states honest and distinct?
11. Are token values never rendered or logged?
12. Are edit/apply/reject/stage/revert/merge/claim/wake controls forbidden?
13. Are dashboard, Mission Control, task board, worker board, timeline/evidence panel, code-change UI, and Plan/Agent selectors forbidden?
14. Is the next implementation scope concrete enough?
15. Does the preview avoid overclaiming live Runtime/F5 validation?

Validation:
- ./scripts/check-docs.sh
- Run the contract/documentation greps from the instruction doc and explain benign exclusion-language matches.

Required output:
- Start with either "# APPROVE" or "# REWORK NEEDED".
- If APPROVE, include a concise audit summary, answers to the audit questions, validation results, constraints that must carry into implementation, and any remaining manual F5/live Runtime limitation.
- If REWORK NEEDED, list exact file-level issues, why each violates roadmap/architecture/contracts/gate, required fixes, and validation that must be rerun.
```

## Short paste message

```text
Please audit the Datacore VS Code Client Milestone 3 preview before implementation.

Use:
docs/product/vscode-client/instructions/milestone-3-chat-linked-visibility-preview-audit-instructions.md

Return "# APPROVE" or "# REWORK NEEDED". Audit from the preview and published package contracts only; do not inspect services/runtime/src or implement extension code.
```

