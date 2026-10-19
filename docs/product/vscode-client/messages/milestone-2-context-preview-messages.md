# Datacore VS Code Client Milestone 2 Context Preview Messages

Last updated: 2026-06-25

## Preview message

```text
Continue from the completed Datacore VS Code Client Milestone 1 implementation.

This is not a fresh-start task. Do not implement extension code yet. This task creates the Milestone 2 design-stage preview and preserves the Milestone 1 GUI evidence.

Goal:
Design the Milestone 2 Datacore-native context preview for the chat-only VS Code client.

First update:
docs/product/vscode-client/reports/milestone-1-implementation-report.md section 9

Record the current manual GUI evidence:
1. Extension Development Host launched.
2. Datacore Chat opened.
3. Chat is the visible product surface.
4. No dashboard or Mission Control appeared.
5. Disconnected Runtime state rendered correctly.
6. Submitting a prompt did not fabricate an assistant answer.

Keep any remaining limitation honest if a running Runtime, valid token, configured project, or live task round-trip was not available.

Read:
1. docs/product/vscode-client/instructions/milestone-2-context-preview-instructions.md
2. docs/product/vscode-client/design/product-architecture.md
3. docs/product/vscode-client/design/roadmap.md
4. docs/product/vscode-client/reports/milestone-1-implementation-report.md
5. docs/product/vscode-client/previews/milestone-1-chat-runtime-preview.md
6. clients/vscode-extension/README.md

Task:
Create docs/product/vscode-client/previews/milestone-2-context-preview.md.

The preview must show only chat-related Milestone 2 states:
1. default chat with workspace/file/selection context chips
2. selected text available but not attached
3. selected text intentionally attached, with visible size or line-count bound
4. selected text too large and safely refused or shown unavailable
5. memory/search context available
6. memory/search context unavailable or Runtime disconnected
7. "Find prior similar work" as a supported read-only action only if published contracts support it, otherwise an honest disabled/not-supported state
8. prompt submission showing whether context was included and whether memory was used

Before proposing Runtime-backed memory/search behavior, inspect only published surfaces:
- packages/runtime-contracts
- packages/runtime-client
- public Runtime HTTP path constants
- the existing clients/vscode-extension runtime adapter boundary

Do not import or depend on services/runtime/src.

Hard boundaries:
- No Mission Control.
- No dashboard.
- No task board, worker board, timeline/evidence panel, or code-change UI.
- No Plan or Agent mode selector.
- No apply/reject/stage/revert/merge behavior.
- No shell execution.
- No direct MCP, Coordinator, Gateway, worker-supervisor, or service-internal calls.
- No hidden polling or refresh timers.
- No fake assistant answers.
- No fake memory/search results.

Validation:
- ./scripts/check-docs.sh

Required output:
- Path to the updated Milestone 1 report.
- Path to the new Milestone 2 preview.
- Short summary of the Milestone 2 UI direction.
- Contract findings for memory/search support.
- Explicit statement that no extension implementation code was changed.
```

