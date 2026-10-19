# Datacore VS Code Client Milestone 3 Chat-Linked Visibility Implementation Messages

Last updated: 2026-06-25

## Implementation message

```text
Implement Datacore VS Code Client Milestone 3: chat-linked read-only visibility for the Runtime task created from a chat prompt.

Important gate:
Milestone 3 changes UI. Do not implement until an accepted preview exists at:
docs/product/vscode-client/previews/milestone-3-chat-linked-visibility-preview.md

If that preview does not exist, stop and create/request the preview first.

Read:
1. docs/product/vscode-client/instructions/milestone-3-chat-linked-visibility-implementation-instructions.md
2. docs/product/vscode-client/previews/milestone-3-chat-linked-visibility-preview.md
3. docs/product/vscode-client/design/product-architecture.md
4. docs/product/vscode-client/design/roadmap.md
5. docs/product/vscode-client/reports/milestone-2-implementation-report.md
6. clients/vscode-extension/README.md
7. clients/vscode-extension/src/chat/
8. clients/vscode-extension/src/runtime/
9. packages/runtime-contracts/src/runtime-http-paths.ts
10. packages/runtime-contracts/src/runtime-client-contracts.ts

Goal:
Add only read-only visibility that is linked to the task created by the current chat flow.

Minimum implementation:
1. When a prompt creates a Runtime task, keep task_id, event_id, and project in client memory.
2. Render a chat-linked visibility card or transcript section for that task.
3. Fetch read-only task/team/lifecycle state through published Runtime HTTP contracts only.
4. Show concise status: task id, project, status, phase, assignee, lease/worker liveness, lifecycle readiness, latest action/review summary when present.
5. Add a manual "Refresh linked task" control.
6. Keep visibility scoped to the chat-created task; do not add a global task list or board.

Allowed contract candidates:
- RUNTIME_TASKS_PATH
- RUNTIME_TASKS_PREFIX
- RUNTIME_TASK_TEAM_STATE_PATH
- RUNTIME_WORKER_SESSIONS_PATH

Use the narrowest contract needed by the accepted preview. Do not invent endpoints.

Hard boundaries:
- Keep one chat panel.
- No dashboard.
- No Mission Control.
- No global task list.
- No task board, worker board, timeline/evidence panel, or code-change UI.
- No Plan or Agent selector.
- No apply/reject/stage/revert/merge behavior.
- No shell execution.
- No hidden polling/timers.
- No MCP, Coordinator, Gateway, worker-supervisor, or services/runtime/src usage.
- No fake assistant answers.
- No fake task/worker/evidence results.
- Token values must never be rendered or logged.

State/refresh:
- Store only the current linked task reference in memory.
- Do not persist task state in VS Code storage.
- Refresh only on task creation, explicit user refresh, or existing configuration-change refresh.
- If details cannot be fetched, keep the task id visible and explain the failure.

Required report:
Create docs/product/vscode-client/reports/milestone-3-implementation-report.md with:
1. accepted preview link
2. whether implementation matches preview
3. exact Runtime contracts used
4. UI behavior and states added
5. source layout changes
6. state/refresh behavior
7. error/auth behavior
8. validation results
9. manual F5 status
10. audit grep results
11. confirmation no dashboard/Mission Control/board/timeline/evidence/code-change/edit surfaces were added

Validation:
- cd clients/vscode-extension && bun run check
- cd clients/vscode-extension && rm -rf out && bun run compile
- ./scripts/check-docs.sh
- Run the audit greps from the instruction doc and document results.

Required output:
- implementation summary
- exact Runtime contracts used
- linked-task UI states added
- validation results
- report path
- any manual F5 or live Runtime limitation
```

## Report message

```text
Write the Datacore VS Code Client Milestone 3 implementation report.

Read:
1. docs/product/vscode-client/instructions/milestone-3-chat-linked-visibility-implementation-instructions.md
2. docs/product/vscode-client/previews/milestone-3-chat-linked-visibility-preview.md
3. docs/product/vscode-client/reports/milestone-2-implementation-report.md
4. the actual diff under clients/vscode-extension

Create:
docs/product/vscode-client/reports/milestone-3-implementation-report.md

The report must be evidence-based. Include:
- accepted preview link
- whether implementation matches the preview
- exact Runtime contracts used
- UI behavior and states added
- source layout changes
- state/refresh behavior
- error/auth behavior
- validation commands and results
- manual F5 status
- audit grep commands and results
- confirmation no dashboard/Mission Control/task-board/worker-board/timeline/evidence/code-change/edit surfaces were added

Do not describe global task boards, worker boards, timeline/evidence panels, or code-change UI as implemented.
```

## Audit message

```text
Audit Datacore VS Code Client Milestone 3 implementation for chat-linked read-only visibility and dashboard/board drift.

Use:
docs/product/vscode-client/instructions/milestone-3-chat-linked-visibility-audit-instructions.md

Read:
1. docs/product/vscode-client/instructions/milestone-3-chat-linked-visibility-audit-instructions.md
2. docs/product/vscode-client/instructions/milestone-3-chat-linked-visibility-implementation-instructions.md
3. docs/product/vscode-client/previews/milestone-3-chat-linked-visibility-preview.md
4. docs/product/vscode-client/reports/milestone-3-implementation-report.md
5. docs/product/vscode-client/reports/milestone-2-implementation-report.md
6. the actual source diff under clients/vscode-extension

Audit questions:
1. Does Chat remain the only product surface?
2. Is visibility linked only to chat-created Runtime work?
3. Is there no global task list, task board, worker board, dashboard, or Mission Control?
4. Are all Runtime calls through published HTTP contracts only?
5. Are MCP, Coordinator, Gateway, worker-supervisor, and services/runtime/src avoided?
6. Is refresh manual/event-driven only, with no hidden polling/timers?
7. Are task/worker/lifecycle states read-only?
8. Are fake task/worker/evidence results avoided?
9. Are token values never rendered or logged?
10. Are validation and audit grep results accurate?

Required output:
- APPROVE or REWORK NEEDED.
- If APPROVE, list constraints that must carry into Milestone 4.
- If REWORK NEEDED, list exact file-level fixes.
```

## Audit short paste message

```text
Please audit the completed Datacore VS Code Client Milestone 3 implementation.

Use:
docs/product/vscode-client/instructions/milestone-3-chat-linked-visibility-audit-instructions.md

Return "# APPROVE" or "# REWORK NEEDED". Audit from the actual source under clients/vscode-extension, not only from the report.
```
