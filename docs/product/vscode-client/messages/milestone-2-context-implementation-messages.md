# Datacore VS Code Client Milestone 2 Context Implementation Messages

Last updated: 2026-06-25

## Implementation message

```text
Implement Datacore VS Code Client Milestone 2: bounded opt-in context attachment and honest memory/search status.

This is not a fresh-start task. Continue from the completed Milestone 1 implementation and the approved Milestone 2 preview.

Read:
1. docs/product/vscode-client/instructions/milestone-2-context-implementation-instructions.md
2. docs/product/vscode-client/previews/milestone-2-context-preview.md
3. docs/product/vscode-client/reports/milestone-1-implementation-report.md
4. clients/vscode-extension/README.md
5. clients/vscode-extension/src/runtime/chat-request.ts
6. clients/vscode-extension/src/chat/chat-context.ts
7. clients/vscode-extension/src/chat/chat-controller.ts

Goal:
Implement only the approved Milestone 2 scope:
1. keep one chat panel
2. add bounded opt-in selected-text attachment
3. show memory/search status honestly as unavailable/not-supported
4. show submission status saying whether selected text was attached and whether memory was used
5. keep task fallback through the published Runtime task contract
6. do not implement real memory/search

Task-body decision:
Attached selected text must travel only through the existing task fallback:
POST /api/v1/tasks body.context.metadata

Use string metadata fields:
- selection_attached
- selection_text
- selection_range
- selection_line_count
- selection_byte_count
- selection_limit_lines
- selection_limit_bytes
- memory_status
- memory_used

When no selection is explicitly attached, do not send selected text. Send labels only and selection_attached="false".

Selection bound:
- Define one canonical helper/source for selection attachment limits.
- Back it with VS Code settings:
  - datacore.selectionAttachmentMaxLines
  - datacore.selectionAttachmentMaxBytes
- Use defaults:
  - 80 lines
  - 8192 bytes
- If config is invalid, disable attachment and show a visible configuration error.
- Refuse oversize selection. Do not silently truncate.
- Show effective line/byte bound in the UI.
- Keep attached text as an explicit snapshot until removed or replaced; do not silently replace it when editor selection changes.

Memory/search:
- Do not implement real memory/search.
- Do not call MCP, Coordinator, Gateway, worker supervisors, services/runtime/src, /search, /memory, /chat, /conversation, streaming endpoints, /api/v1/warm-start, or /api/v1/events as a workaround.
- Header/status should honestly say:
  - Runtime disconnected: Memory/Search unavailable
  - Runtime reachable: Memory/Search not supported on this Runtime surface
- "Find prior similar work" must be disabled with an honest not-supported reason.
- No fake memory/search results.

Hard boundaries:
- No Mission Control.
- No dashboard.
- No task board, worker board, timeline/evidence panel, or code-change UI.
- No Plan or Agent selector.
- No apply/reject/stage/revert/merge behavior.
- No shell execution.
- No hidden polling or refresh timers.
- No token value rendered or logged.
- No fake assistant answers.

Required report:
Create docs/product/vscode-client/reports/milestone-2-implementation-report.md with:
1. accepted preview link
2. whether implementation matches preview
3. selected-text bound and config keys
4. exact task-body metadata representation
5. prompt-submission behavior
6. memory/search not-supported behavior
7. source layout changes
8. validation results
9. manual F5 status
10. audit grep results
11. confirmation that no dashboard/Mission Control/prototype surfaces were added

Validation:
- cd clients/vscode-extension && bun run check
- cd clients/vscode-extension && rm -rf out && bun run compile
- ./scripts/check-docs.sh
- Run the audit greps from the instruction doc and document results.

Required output:
- implementation summary
- selected-text task metadata shape
- validation results
- report path
- any manual F5 limitation
```

## Report message

```text
Write the Datacore VS Code Client Milestone 2 implementation report.

Read:
1. docs/product/vscode-client/instructions/milestone-2-context-implementation-instructions.md
2. docs/product/vscode-client/previews/milestone-2-context-preview.md
3. the actual diff under clients/vscode-extension
4. docs/product/vscode-client/reports/milestone-1-implementation-report.md

Create:
docs/product/vscode-client/reports/milestone-2-implementation-report.md

The report must be evidence-based. Include:
- accepted preview link
- whether implementation matches the preview
- user-visible context attachment behavior
- selected-text bound and config keys
- exact task-body metadata representation
- prompt submission behavior
- memory/search not-supported behavior
- source layout changes
- validation commands and results
- manual F5 status
- audit grep commands and results
- confirmation that no Mission Control/dashboard/task-board/worker-board/timeline/evidence/code-change UI was added

Do not describe planned memory/search as implemented.
```

## Audit message

```text
Audit Datacore VS Code Client Milestone 2 implementation for chat-only scope, attachment safety, and honest memory/search behavior.

Read:
1. docs/product/vscode-client/instructions/milestone-2-context-implementation-instructions.md
2. docs/product/vscode-client/previews/milestone-2-context-preview.md
3. docs/product/vscode-client/reports/milestone-2-implementation-report.md
4. the actual source diff under clients/vscode-extension

Audit questions:
1. Does Chat remain the only product surface?
2. Does selected-text attachment require explicit user action?
3. Is selected text bounded by one canonical config-backed limit?
4. Are oversize selections refused, not silently truncated?
5. Is selected text sent only through POST /api/v1/tasks body.context.metadata?
6. Are metadata values string-shaped and documented?
7. Does the UI state exactly what context was or was not included?
8. Does memory/search remain honest not-supported/unavailable behavior?
9. Are fake memory/search results avoided?
10. Are MCP, Coordinator, Gateway, worker-supervisor, services/runtime/src, /search, /memory, /chat, /conversation, streaming, /api/v1/warm-start, and /api/v1/events avoided?
11. Are token values never rendered or logged?
12. Are fake assistant answers avoided?
13. Do validation and audit grep results match the source?

Required output:
- APPROVE or REWORK NEEDED.
- If APPROVE, list constraints that must carry into the next milestone.
- If REWORK NEEDED, list exact file-level fixes.
```

