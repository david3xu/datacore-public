# Datacore VS Code Client Milestone 2 Context Implementation Instructions

Last updated: 2026-06-25

## Purpose

Implement the accepted Milestone 2 context preview for the chat-only VS Code client.

This milestone adds bounded, opt-in selected-text attachment and honest memory/search status. It does not add real memory/search retrieval, a chat response API, or any dashboard-style surface.

## Baseline

Continue from:

```text
clients/vscode-extension/
docs/product/vscode-client/previews/milestone-2-context-preview.md
docs/product/vscode-client/reports/milestone-1-implementation-report.md
```

Milestone 1 already provides:

1. one chat webview
2. Runtime health/readiness/auth status
3. no-chat-contract messaging
4. task-backed prompt fallback through `POST /api/v1/tasks`
5. distinct transcript entry kinds so Runtime requests are never presented as assistant answers

## Required read order

1. `docs/product/vscode-client/design/product-architecture.md`
2. `docs/product/vscode-client/design/roadmap.md`
3. `docs/product/vscode-client/previews/milestone-2-context-preview.md`
4. this instruction doc
5. `docs/product/vscode-client/reports/milestone-1-implementation-report.md`
6. `clients/vscode-extension/README.md`
7. current source under:
   - `clients/vscode-extension/src/chat/`
   - `clients/vscode-extension/src/runtime/`
   - `clients/vscode-extension/src/shared/`

## Scope

Implement only:

1. context chips refined enough to support attachment state
2. explicit opt-in selected-text attachment
3. one canonical selected-text bound
4. visible selection line/size status
5. oversize refusal
6. context-status transcript entry on submit
7. memory/search header/status lines that honestly say not supported or unavailable
8. disabled "Find prior similar work" affordance with a not-supported explanation
9. existing task fallback carrying attached selection through the published task contract
10. Milestone 2 implementation report

Do not implement real memory/search. The current published front-door surface does not support it.

## Contract decision: attached text in task fallback

Use the existing published task fallback only. Do not add a new endpoint and do not add top-level fields outside the task contract.

Represent selected-text attachment in:

```text
POST /api/v1/tasks
body.context.metadata
```

All metadata values must be strings, matching the current client-local `ChatRequestTaskBody` shape:

```ts
context: { metadata: Record<string, string> }
```

When no selection is attached, keep Milestone 1 behavior and send labels only:

```text
origin
client
workspace
active_file
selection
selection_attached = "false"
memory_status = "not_supported"
memory_used = "false"
```

When a selection is explicitly attached, include bounded selected text and attachment evidence under metadata:

```text
selection_attached = "true"
selection_text = <bounded selected text>
selection_range = <human-readable range label, e.g. Lines 42-67>
selection_line_count = <decimal string>
selection_byte_count = <decimal string>
selection_limit_lines = <decimal string>
selection_limit_bytes = <decimal string>
memory_status = "not_supported"
memory_used = "false"
```

Rationale:

1. `context.metadata` is already the single task-context channel used by the Milestone 1 fallback.
2. The task contract accepts caller-owned context metadata.
3. A bounded selected-text string can safely travel there without inventing a new contract.
4. Keeping the values as strings avoids schema drift in this milestone.

Do not send selected text when the user has not explicitly attached it. Do not silently truncate selected text. If the selection exceeds the configured bound, refuse attachment and keep `selection_attached = "false"`.

## Selection attachment rules

Introduce one canonical attachment-bound definition in client source. Recommended source:

```text
clients/vscode-extension/src/chat/selection-attachment.ts
```

The canonical bound must be backed by VS Code settings declared once in `clients/vscode-extension/package.json`:

```text
datacore.selectionAttachmentMaxLines
datacore.selectionAttachmentMaxBytes
```

Use conservative defaults:

```text
max lines: 80
max bytes: 8192
```

Implementation requirements:

1. Read the bound through one helper; do not scatter numeric literals.
2. If either configured bound is missing, non-numeric, or less than 1, disable attachment and show a visible configuration error in the chat UI.
3. Show the effective bound in the UI whenever a selection is available or attached.
4. Count selected lines from the VS Code selection range.
5. Count selected-text bytes with UTF-8 byte length, not JavaScript character count.
6. If selected text exceeds either bound, disable attach and show why.
7. If selected text is within bounds, let the user attach it explicitly.
8. If attached, show a removable attached-selection chip with line count and byte count.
9. If editor selection changes after attachment, keep the attached snapshot until the user removes it or attaches a new selection. Do not silently replace attached content.

## UI requirements

Keep one chat panel.

Add:

1. memory/search header line:
   - `Memory/Search: Not supported on this Runtime surface`
   - `Memory/Search: Unavailable (Runtime disconnected)`
2. selection attachment control near the existing context chips
3. disabled "Find prior similar work" control with the reason:
   - `Not supported. No published Runtime search contract is available to this client.`
4. transcript entry kinds or labels for:
   - user prompt
   - context status
   - Runtime status
   - memory status
   - Runtime request status

Do not label context, memory, or request lines as assistant answers.

## Prompt submission behavior

On submit:

1. trim and append the user prompt
2. snapshot current context and attached-selection state
3. append a context-status line explaining:
   - workspace
   - active file
   - selection label
   - whether selected text was attached
   - if not attached, whether a selection was available but not sent
4. refresh Runtime status using the existing event-driven probe
5. append Runtime status as in Milestone 1
6. append memory status:
   - disconnected: `Memory: unavailable - Runtime disconnected.`
   - reachable: `Memory: not used - not supported on this Runtime surface.`
7. preserve no-chat-contract messaging
8. if task fallback is attempted, include the metadata fields described above
9. append created `task_id` / `event_id` as a Runtime request status

## Memory/search behavior

Milestone 2 must not perform real memory/search.

Allowed:

1. show not-supported/unavailable labels
2. show disabled "Find prior similar work" with an honest reason
3. preserve design target copy in docs/report only

Forbidden:

1. direct MCP tool calls
2. direct Coordinator or Gateway client usage
3. imports from `services/runtime/src`
4. invented `/search`, `/memory`, `/chat`, `/conversation`, or streaming endpoints
5. fake memory results
6. calling `/api/v1/warm-start` or `/api/v1/events` as a front-door workaround unless a future accepted contract explicitly permits it

## Boundaries

Do not add:

1. Mission Control
2. dashboard
3. task board
4. worker board
5. timeline/evidence panel
6. code-change UI
7. Plan or Agent selector
8. apply/reject/stage/revert/merge behavior
9. shell execution
10. hidden polling or refresh timers
11. fake assistant answers

Token values must never be rendered or logged.

## Report requirement

Create:

```text
docs/product/vscode-client/reports/milestone-2-implementation-report.md
```

The report must include:

1. link to the accepted preview
2. whether implementation matches the preview
3. exact selected-text attachment bound and config keys
4. exact task-body metadata representation
5. prompt-submission behavior
6. memory/search not-supported behavior
7. source layout changes
8. validation results
9. manual F5 status
10. audit grep results
11. confirmation that no dashboard/Mission Control/prototype surfaces were added

## Validation

Run:

```bash
cd clients/vscode-extension && bun run check
cd clients/vscode-extension && rm -rf out && bun run compile
./scripts/check-docs.sh
```

Run audit greps over `clients/vscode-extension/src` and explain benign matches:

```bash
rg -n "services/runtime/src|child_process|exec\\(|spawn\\(|execSync|spawnSync" clients/vscode-extension/src
rg -n "mcp|coordinator|gateway|worker.?supervisor" clients/vscode-extension/src
rg -n "Mission Control|dashboard|worker board|task board|timeline|evidence|code-change" clients/vscode-extension/src
rg -n "apply|reject|stage|unstage|revert|discard|checkout|merge|worktree" clients/vscode-extension/src
rg -n "setInterval|startAutoRefresh|scheduleRefresh|poll" clients/vscode-extension/src
rg -n "/search|/memory|/chat|/conversation|stream" clients/vscode-extension/src
```

## Required output

Return:

1. implementation summary
2. selected-text task metadata shape
3. validation results
4. report path
5. any manual F5 limitation

