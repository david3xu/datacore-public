# Datacore VS Code Client Milestone 1 Messages

Last updated: 2026-06-24

## Implementation message

```text
Implement Datacore VS Code Client Milestone 1: Runtime connection and honest chat fallback.

Assume you are a developer who knows nothing about Datacore.

Context:
- Datacore Runtime is the source of truth for memory, tasks, lifecycle state, audit events, and search.
- The VS Code extension is only a user-facing front door.
- The product starts with Chat, not a dashboard.
- There is no published Runtime chat/conversation API yet.
- If no chat response contract exists, the client must say that honestly instead of inventing an assistant answer.

Required read order:
1. docs/product/vscode-client/design/product-architecture.md
2. docs/product/vscode-client/design/roadmap.md
3. docs/product/vscode-client/reports/milestone-0-implementation-report.md
4. docs/product/vscode-client/previews/milestone-1-chat-runtime-preview.md
5. docs/product/vscode-client/instructions/milestone-1-runtime-connection-instructions.md
6. clients/vscode-extension/README.md

First gate:
- Before coding the extension, read docs/product/vscode-client/previews/milestone-1-chat-runtime-preview.md. If it is missing or incomplete, create/fix it first.
- The preview must show the chat-only UI direction for Runtime not configured, Runtime disconnected, Runtime ready, unauthorized token, no chat contract available, and task/request created fallback.
- The preview must explicitly confirm it does not include Mission Control, dashboard, task board, worker board, timeline/evidence, or code-change UI.
- Do not start implementation until the preview is accepted as the milestone direction.

Scope:
- Work only in the fresh product client at clients/vscode-extension, plus directly related docs/report updates.
- Keep the UI chat-only.
- Add Runtime health/readiness status handling.
- Add token-safe auth resolve handling when a token is configured.
- Keep prompt submission honest: do not invent assistant answers and do not create a fake chat API.
- If the current published Runtime task contract supports it, implement a task-backed request fallback that creates inspectable Runtime work and shows the task id/event id in the transcript.
- If task fallback is not implemented, explain why in the report and keep the UI honest.

Hard boundaries:
- No Mission Control.
- No dashboard.
- No task board, worker board, timeline/evidence, or code-change UI.
- No direct MCP, Coordinator, Gateway, or worker-supervisor calls.
- No imports from services/runtime/src.
- No shell execution.
- No hidden polling/timers.
- No apply/reject/stage/revert/merge behavior.

Required report:
Create docs/product/vscode-client/reports/milestone-1-implementation-report.md with the accepted preview link, whether implementation matches the preview, Runtime surfaces used, prompt-submission behavior, task fallback status, validation, manual F5 status, audit greps, and confirmation that no dashboard/Mission Control features were added.

Validation:
- cd clients/vscode-extension && bun run check
- cd clients/vscode-extension && rm -rf out && bun run compile
- ./scripts/check-docs.sh
- Run the audit greps from the milestone instructions and document results.
```

## Report message

```text
Write the Datacore VS Code Client Milestone 1 implementation report.

Assume the report reader did not follow the prior conversation. Explain enough Datacore context for the report to stand alone: Chat is the VS Code entry point, Runtime is the source of truth, and no live chat response contract exists yet.

Read:
1. docs/product/vscode-client/instructions/milestone-1-runtime-connection-instructions.md
2. the actual diff for clients/vscode-extension
3. docs/product/vscode-client/reports/milestone-0-implementation-report.md

Create:
docs/product/vscode-client/reports/milestone-1-implementation-report.md

The report must be evidence-based. Include:
- link to docs/product/vscode-client/previews/milestone-1-chat-runtime-preview.md
- whether the implementation matches the accepted preview
- summary of the user-visible behavior
- Runtime surfaces used
- whether task-backed fallback was implemented
- exact prompt-submission path
- disconnected/ready/unauthorized/no-chat-contract states
- source layout changes
- validation commands and results
- manual F5 status
- audit grep commands and results
- confirmation that no Mission Control/dashboard/task-board/worker-board/timeline/evidence/code-change UI was added

Do not describe planned features as implemented.
```

## Audit message

```text
Audit Datacore VS Code Client Milestone 1 for chat-only scope, Runtime boundary safety, and evidence quality.

Assume no prior Datacore context. First verify that the preview, instructions, implementation, and report are understandable to a fresh developer and do not depend on hidden conversation history.

Read:
1. docs/product/vscode-client/design/product-architecture.md
2. docs/product/vscode-client/design/roadmap.md
3. docs/product/vscode-client/previews/milestone-1-chat-runtime-preview.md
4. docs/product/vscode-client/instructions/milestone-1-runtime-connection-instructions.md
5. docs/product/vscode-client/reports/milestone-1-implementation-report.md
6. the actual source diff under clients/vscode-extension

Audit questions:
- Can a developer who knows nothing about Datacore understand the intended Chat-only product direction from the docs?
- Was the preview created and accepted before implementation?
- Does the implementation match the accepted preview?
- Is Chat still the only product surface?
- Did any Mission Control/dashboard/prototype feature return?
- Does the implementation avoid direct MCP, Coordinator, Gateway, worker-supervisor, and services/runtime/src usage?
- Does prompt submission avoid fake assistant answers?
- If task fallback exists, does it create inspectable Runtime work through published contracts?
- Are token values never rendered or logged?
- Are error states explicit rather than silently ignored?
- Do validation and audit-grep results in the report match the source?

Required output:
- Approve only if the implementation satisfies the instruction doc.
- If rework is needed, list concrete file-level issues and the exact behavior to change.
```
