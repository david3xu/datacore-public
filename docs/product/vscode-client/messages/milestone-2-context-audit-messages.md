# Datacore VS Code Client Milestone 2 Context Audit Messages

Last updated: 2026-06-25

## Audit message

```text
Audit Datacore VS Code Client Milestone 2 for chat-only scope, bounded opt-in attachment, and honest memory/search behavior.

This is a review task. Do not implement new features. Only make changes if you find a concrete defect that must be fixed before approval.

Read:
1. docs/product/vscode-client/instructions/milestone-2-context-audit-instructions.md
2. docs/product/vscode-client/design/product-architecture.md
3. docs/product/vscode-client/design/roadmap.md
4. docs/product/vscode-client/previews/milestone-2-context-preview.md
5. docs/product/vscode-client/instructions/milestone-2-context-implementation-instructions.md
6. docs/product/vscode-client/reports/milestone-2-implementation-report.md
7. clients/vscode-extension/README.md
8. the actual source under clients/vscode-extension

Audit from source, not only from the report.

Questions:
1. Does Chat remain the only product surface?
2. Does selected-text attachment require explicit user action?
3. Is selected text bounded by one canonical config-backed limit?
4. Are oversize selections refused, not silently truncated?
5. Is attached selected text sent only through POST /api/v1/tasks body.context.metadata?
6. Are metadata values string-shaped and documented?
7. Does the transcript state what context was or was not included?
8. Does memory/search remain honest not_supported / unavailable behavior?
9. Are fake memory/search results avoided?
10. Are MCP, Coordinator, Gateway, worker-supervisor, services/runtime/src, /search, /memory, /chat, /conversation, streaming, /api/v1/warm-start, and /api/v1/events avoided?
11. Are token values never rendered or logged?
12. Are fake assistant answers avoided?
13. Are hidden polling/timers avoided?
14. Do validation and audit grep results match the actual source?
15. Does the report avoid overclaiming manual F5 or live Runtime coverage?

Validation:
- cd clients/vscode-extension && bun run check
- cd clients/vscode-extension && rm -rf out && bun run compile
- ./scripts/check-docs.sh
- Run the boundary audit greps from the audit instruction doc and explain any benign matches.

Required output:
- Start with either "# APPROVE" or "# REWORK NEEDED".
- If APPROVE, include a concise audit summary, answers to the audit questions, validation results, constraints that must carry into Milestone 3, and any remaining manual F5/live Runtime limitation.
- If REWORK NEEDED, list exact file-level issues, why each violates the instructions or preview, required fixes, and validation that must be rerun.
```

## Short paste message

```text
Please audit the completed Datacore VS Code Client Milestone 2 implementation.

Use:
docs/product/vscode-client/instructions/milestone-2-context-audit-instructions.md

Return "# APPROVE" or "# REWORK NEEDED". Audit from the actual source under clients/vscode-extension, not only from the report.
```

