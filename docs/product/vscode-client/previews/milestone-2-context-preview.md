# Datacore VS Code Client Milestone 2 Context Preview

Last updated: 2026-06-25

## Purpose

This is the design-stage preview for Milestone 2. It is written for a developer who knows nothing about Datacore, and it is readable without the prior conversation.

Milestone 2 makes Datacore Chat better than generic IDE chat by showing Datacore-native context and by letting the user intentionally attach bounded editor context. This document defines the intended chat UI states only. It is a preview gate, not an implementation. No extension code is written in this task, and implementation may begin only after this preview is accepted.

## Product context for a fresh developer

Datacore is a local-first AI software lifecycle product. The Runtime is the source of truth for memory, tasks, lifecycle state, audit events, and search. The VS Code client is a front door into that Runtime; it is not the Runtime, not a worker, and not a dashboard.

Milestone 1 already shipped and is the baseline:

1. A single chat view is the only product surface.
2. The header shows honest Runtime, project, and identity state.
3. When no chat-response contract exists, the client says so and never fabricates an assistant answer.
4. A submitted prompt can be recorded as an inspectable Runtime task through the published tasks contract; selected file contents are not sent (Milestone 1 sends workspace/file/selection labels only).

Milestone 2 adds, on top of that baseline:

1. A clearer view of the workspace/file/selection context the chat currently knows.
2. An explicit, opt-in control to attach a bounded piece of selected text before asking.
3. An honest label for whether Datacore memory/search context is available, unavailable, or not used.
4. A read-only "Find prior similar work" affordance, only if a published Runtime contract supports it; otherwise an honest disabled state.

## Design principles for this milestone

1. Chat stays the only surface. No board, panel, dashboard, or mode selector is introduced.
2. Context is opt-in and bounded. Nothing beyond the existing labels is sent unless the user attaches it, and an attachment is limited by an explicit, operator-configured bound that is shown in the UI.
3. Nothing is sent silently. The token value is never rendered or logged, and selected text is sent only when the user has attached it; submission states exactly what was included.
4. Memory/search is contract-backed or clearly unavailable. The client never invents memory or search results, and never invents an endpoint.
5. Availability is event-driven. Memory/search availability is resolved during the same explicit probe as Runtime status (on view open, on configuration change, and on submit). There is no hidden polling and there are no timers.

## Contract reality for memory/search (verified)

Before proposing any Runtime-backed memory/search behavior, the published surfaces were inspected: `packages/runtime-contracts`, `packages/runtime-client`, the public Runtime HTTP path constants, and the existing Milestone 1 adapter boundary under `clients/vscode-extension/src/runtime/`. `services/runtime/src` was not inspected or depended upon.

Findings:

1. No front-door search or memory-recall HTTP path is published. `runtime-http-paths.ts` exposes infrastructure and workflow paths (`/health`, `/ready`, `/api/v1/auth/resolve`, `/api/v1/tasks`, planning-ledger, task-team-state, worker-sessions, questions) plus read/graph/maintenance paths (`/api/v1/events`, `/api/v1/warm-start`, `/api/v1/graph/{events,history,neighborhood,snapshot,gaps,stream}`, `/api/v1/memory/compression-candidates`). There is no `/search`, no memory-recall path, and no `/chat`, `/conversation`, or streaming path.
2. Search and memory exist, but only as MCP tools. `runtime-mcp.ts` defines tools including `search` (project-scoped full-text search), `warm_start`, `get_project_graph_neighborhood`, `memory_compress`, and `get_memory_compression_candidates`. Direct MCP calls are forbidden for this client.
3. The shared client package does not give the front door a permitted path. `packages/runtime-client` publishes only `CoordinatorRuntimeClient` and `GatewayRuntimeClient`. Direct Coordinator and Gateway calls are forbidden for this client. The Coordinator client does use `/api/v1/events` and `/api/v1/warm-start`, but those are Coordinator operations, not a sanctioned front-door read API.
4. The published client-facing contract types do not cover search or memory. `runtime-client-contracts.ts` defines identity, task claims, task-team-state, worker-session, review-verdict, task-action, and task-lifecycle-readiness shapes. It defines no search request/response, memory-recall, warm-start-response, or events-query contract.

Conclusion: there is no published, front-door-appropriate HTTP contract that lets the VS Code client perform memory/search or "find prior similar work" within the Milestone boundaries today. Accordingly, this preview shows memory/search and "Find prior similar work" primarily in their honest unavailable / not-supported form. The available and enabled forms are depicted as design targets that are gated behind a future published read-only contract (the most plausible candidate is a front-door read contract layered over the existing `/api/v1/events` and/or `/api/v1/warm-start` paths, defined later in `packages/runtime-contracts`). They are not features shippable on the current surface.

## Preview layout

The Milestone 2 view remains one chat panel. It extends the Milestone 1 header with a memory/search line and adds an explicit attach-selection control and a read-only "Find prior similar work" affordance near the composer.

```text
+----------------------------------------------------------+
| Datacore Chat                                            |
| Runtime: <status>        Project: <project/status>       |
| Identity: <token/auth status>                            |
| Memory/Search: <available | not supported | unavailable> |
+----------------------------------------------------------+
| Context: [workspace] [active file] [selection]           |
|          [ Attach selection ]  (state-dependent)         |
+----------------------------------------------------------+
| Transcript                                               |
|   You: <prompt>                                          |
|   Datacore context: <what was/was not included>          |
|   Datacore runtime: <connection / no-chat-contract>      |
|   Datacore memory: <used / not used / not supported>     |
|   Datacore request: <task_id / event_id when created>    |
+----------------------------------------------------------+
| Ask Datacore...                                   [Send] |
| [ Find prior similar work ]  (supported or disabled)     |
+----------------------------------------------------------+
```

No second panel, board, dashboard, timeline/evidence panel, code-change view, or Plan/Agent selector appears.

## State previews

### 1. Default chat with workspace/file/selection context chips

```text
Runtime: Ready        Project: my-project
Identity: Authenticated as <agent id>
Memory/Search: Not supported on this Runtime surface

Context: [workspace: my-project] [file: src/app/server.ts] [selection: No selection]
         [ Attach selection ]  (disabled - no selection to attach)

Transcript:
  Ask Datacore for help with this workspace. Live assistant chat
  responses are not available in this version yet.

[ Find prior similar work ]  (disabled - not supported)
```

The three context chips always show what the client currently knows. With no editor selection, the attach control is disabled and labelled so.

### 2. Selected text available but not attached

```text
Context: [workspace: my-project] [file: src/app/server.ts] [selection: Lines 42-67 (26 lines)]
         [ Attach selection - 26 lines / ~0.9 KB ]

Note: A selection is available but not attached. It will not be sent
unless you attach it.
```

A selection updates the selection chip. The attach control becomes actionable and previews the size that would be attached. Nothing is sent yet.

### 3. Selected text intentionally attached, with a visible size/line-count bound

```text
Context: [workspace: my-project] [file: src/app/server.ts] [selection: Lines 42-67 (26 lines)]
         [ Attached selection - 26 lines / ~0.9 KB  x ]

Within the attachment limit (<configured max lines> lines / <configured max size>).
This selected text will be included with your next prompt and recorded
with the Runtime request. Use x to remove it.
```

After the user attaches, an "attached" chip shows the exact bound (lines and size) and a remove control. The limit is an explicit operator-configured value surfaced in the UI, not a hidden constant. Attaching is the only way selected text content is sent; this is the deliberate difference from Milestone 1, which sends labels only.

### 4. Selected text too large and safely refused

```text
Context: [workspace: my-project] [file: src/app/server.ts] [selection: Lines 1-1240 (1240 lines)]
         [ Attach selection ]  (disabled - selection too large)

Selection too large to attach: 1240 lines exceeds the configured limit
of <configured max lines> lines. Select a smaller range to attach.
You can still ask without attaching the selection.
```

When the selection exceeds the configured bound, the attach control is disabled and the reason is shown. The selection is refused, not silently truncated, and the prompt can still be sent without it.

### 5. Memory/search context available (design target, contract-gated)

```text
Runtime: Ready        Project: my-project
Identity: Authenticated as <agent id>
Memory/Search: Available (read-only)

Context: [workspace: my-project] [file: src/app/server.ts] [selection: No selection]
         Memory/search context available for this workspace (read-only).

[ Find prior similar work ]  (enabled)
```

This is what the UI looks like only when a supported read-only Runtime search/memory contract is published and reachable. With the current published surface this state is not reachable (see Contract reality); it is included so the implementation target is unambiguous. The client never fabricates results to reach this state.

### 6. Memory/search context unavailable or Runtime disconnected

```text
Case A - not supported by the published surface:
Runtime: Ready        Project: my-project
Memory/Search: Not supported on this Runtime surface
  Datacore memory/search is not available to this client because no
  published read-only contract exists yet.

Case B - Runtime disconnected:
Runtime: Disconnected
Memory/Search: Unavailable (Runtime disconnected)
  Connect to a running Runtime to check memory/search availability.
```

The default today is Case A. Case B reuses the Milestone 1 disconnected handling. In both cases the memory label is honest and "Find prior similar work" is disabled.

### 7. "Find prior similar work" - supported action or honest not-supported state

```text
Default today (not supported):
[ Find prior similar work ]  (disabled)
  Not supported. No published Runtime search contract is available to
  this client.

Design target (contract-gated, read-only):
[ Find prior similar work ]  (enabled)
  You: Find prior similar work
  Datacore memory: 3 related items found (read-only)
    - task_id=<id>  "<title>"   (open in Runtime)
    - event_id=<id> "<summary>" (open in Runtime)
    - task_id=<id>  "<title>"   (open in Runtime)
```

If and only if a published read-only contract exists, the action returns a read-only list of references (task ids / event ids with titles, opened in the Runtime). It performs no writes and offers no apply/edit/stage/revert/merge actions. Without that contract, the control is disabled with an honest reason.

### 8. Prompt submission showing whether context was included and whether memory was used

```text
You:
Why does the server reject large uploads?

Datacore context:
Context included: workspace (my-project), active file (src/app/server.ts),
selection attached (26 lines / ~0.9 KB).

Datacore runtime:
Runtime is ready at http://localhost:43123. Authenticated as <agent id>.
This version does not publish a chat response contract, so there is no
assistant answer yet.

Datacore memory:
Memory: not used - not supported on this Runtime surface.

Datacore request:
Recorded a Runtime request. Track it in the Runtime as task_id=<id>
(event_id=<id>).
```

Every submission states exactly what context was included (and, if a selection was available but not attached, says it was not sent) and whether memory was used. The memory line is honest about the current not-supported reality; when a contract exists it reads "Memory: used - <N> references considered (read-only)". These are honest status lines, visually distinct from one another and never presented as an assistant answer.

## Exclusion checklist

This preview intentionally excludes:

1. Mission Control
2. dashboard
3. standalone task board
4. standalone worker board
5. timeline/evidence panel
6. code-change UI
7. Plan or Agent mode selector
8. apply/reject/stage/revert/merge behavior
9. shell execution
10. direct MCP, Coordinator, Gateway, worker-supervisor, or service-internal calls
11. hidden polling or refresh timers
12. fake assistant answers
13. fake memory/search results

## Next implementation scope (after this preview is accepted)

The following is concrete enough to implement without guessing:

1. Context chips: keep the existing workspace/file/selection chips; no Runtime calls needed.
2. Attach selection: add an explicit opt-in control with three states (no selection -> disabled; selection available -> attachable with size preview; attached -> removable chip showing the bound). Enforce an explicit operator-configured limit (lines and size) that is surfaced in the UI; refuse oversize selections rather than truncating. One canonical place defines the limit and the size calculation. When attached, the bounded selected text is included with the request body; when not attached, behaviour matches Milestone 1 (labels only).
3. Memory/search availability label: add a header label resolved during the existing event-driven probe. With the current published surface it renders "Not supported on this Runtime surface", and "Unavailable (Runtime disconnected)" when disconnected. The available state is wired only when a published read-only contract is added later.
4. Find prior similar work: add a disabled, honest control with a not-supported explanation. The enabled read-only behaviour is implemented only once a published read-only Runtime contract exists.
5. Submission status: append an honest context-status line (what was/was not included) and a memory-status line (used / not used / not supported) alongside the existing Milestone 1 runtime and request status lines.

## Acceptance rule

This preview is acceptable only if Chat remains the only product surface, context is opt-in and bounded, the token value and selected text are never sent silently, memory/search behaviour is contract-backed or clearly unavailable, no dashboard or prototype feature returns, an explicit exclusion checklist is present, and the next implementation scope is clear enough to execute. Implementation may begin only after this preview is accepted as the Milestone 2 UI direction. Any implementation that adds dashboard-style navigation, invents a memory/search endpoint, or fabricates memory results fails the preview gate.
