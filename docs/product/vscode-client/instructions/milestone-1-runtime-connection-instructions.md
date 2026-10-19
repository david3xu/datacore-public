# Datacore VS Code Client Milestone 1 Instructions

Last updated: 2026-06-24

## Purpose

Connect the chat-first VS Code client to Datacore Runtime without pretending a live chat contract exists.

Milestone 1 keeps the product centered on:

```text
clients/vscode-extension/
```

It must not revive the historical dashboard or Mission Control prototype.

## Fresh-developer context

Assume you know nothing about Datacore before starting this milestone.

Datacore is a local-first AI software lifecycle product. Runtime is the source of truth for memory, tasks, lifecycle state, audit events, and search. The VS Code extension is a user-facing client, not a backend service and not a worker.

For this milestone, remember the product in one sentence:

> Datacore for VS Code is a Chat entry point that shows Runtime truth honestly.

Important terms:

| Term | Meaning for this milestone |
| --- | --- |
| Runtime | The Datacore server at the configured URL, default `http://localhost:43123` |
| Runtime-ready | `/health` and `/ready` can be checked through published HTTP surfaces |
| Token | Optional bearer token used only for authenticated Runtime calls; never render its value |
| Project | Datacore project name used when creating Runtime-visible work |
| Task-backed fallback | A prompt becomes an inspectable Runtime task/request when no chat response contract exists |
| Chat contract | A future Runtime conversation/assistant-response API; it does not exist today |

Do not infer product behavior from `packages/vscode-extension` or old dashboard docs. This is a fresh chat client.

## Required read order

1. `docs/product/vscode-client/design/product-architecture.md`
2. `docs/product/vscode-client/design/roadmap.md`
3. `docs/product/vscode-client/reports/milestone-0-implementation-report.md`
4. `docs/product/vscode-client/previews/milestone-1-chat-runtime-preview.md`
5. this instruction doc
6. `clients/vscode-extension/README.md`

Do not use `docs/product/vscode-extension/` or `packages/vscode-extension/` as active product authority.

## Required preview gate

Before implementation starts, read and review the design-stage chat UI preview:

```text
docs/product/vscode-client/previews/milestone-1-chat-runtime-preview.md
```

If the preview does not exist yet, create it before coding. The preview must include a lightweight static mock, wireframe, screenshot plan, or HTML prototype reference that shows only chat-related Milestone 1 states:

1. Runtime not configured
2. Runtime disconnected
3. Runtime ready
4. unauthorized token
5. no chat contract available
6. task/request created fallback

The preview must also include an explicit exclusion checklist confirming it does not introduce:

1. Mission Control
2. dashboard
3. task board
4. worker board
5. timeline/evidence panel
6. code-change UI

Implementation must not start until the preview is accepted as the UI direction for this milestone. If the implementation diverges from the accepted preview, the implementation report must explain why and the audit must decide whether that divergence is acceptable.

## Current contract reality

There is no published Runtime chat/conversation endpoint in the current product surface.

Allowed Runtime surfaces for this milestone:

1. unauthenticated `GET /health`
2. unauthenticated `GET /ready`
3. authenticated `GET /api/v1/auth/resolve`, if token is configured
4. authenticated task creation/listing through the published task HTTP contract, only as a task-backed request fallback
5. shared constants/types from `packages/runtime-contracts`

Forbidden Runtime surfaces:

1. direct MCP calls
2. direct Coordinator/Gateway/worker-supervisor calls
3. imports from `services/runtime/src`
4. local shell execution to simulate Datacore behavior
5. a made-up `/chat`, `/conversation`, or streaming endpoint
6. invented assistant answers

## Product requirements

Milestone 1 should make Chat honest and useful when Runtime is present or absent.

Required user outcomes:

1. If Runtime URL is missing or invalid, Chat explains the configuration problem.
2. If Runtime is down, Chat shows a clear disconnected state.
3. If Runtime health/readiness responds, Chat shows connected/readiness state.
4. If a token is configured, Chat can verify identity through the published auth resolve endpoint.
5. If no chat contract exists, Chat says so plainly.
6. If task-backed fallback is enabled by implementation and supported by the current contracts, a submitted prompt creates a Runtime-visible task/request and the transcript shows the task id or event id.

Do not make the first user success a dashboard interaction. The success path remains: user asks Datacore in Chat.

## UX requirements

Update the chat UI with status cards that are readable in these states:

1. Runtime not configured.
2. Runtime unreachable.
3. Runtime health OK but readiness not ready.
4. Runtime ready.
5. Token missing.
6. Token accepted and identity resolved.
7. Token rejected or unauthorized.
8. Prompt saved as a Runtime task/request.
9. Prompt not sent because no chat contract or fallback is available.

The transcript must distinguish:

1. user prompt
2. local client status
3. Runtime connection status
4. Runtime-created task/request status

Do not label a Runtime task as an assistant answer.

## Implementation requirements

### Runtime adapter

Extend `clients/vscode-extension/src/runtime/` behind a narrow adapter boundary.

Required behavior:

1. read VS Code settings from the existing config helper
2. build Runtime URLs from the configured base URL
3. call `/health` and `/ready` with short bounded requests
4. call `/api/v1/auth/resolve` only when a token exists
5. never render the token value
6. return typed result objects that the chat controller can render without parsing thrown error text

Use published contract constants from `packages/runtime-contracts` where practical. If a shared client method is too Coordinator-specific for a user-facing VS Code client, do not couple the extension to that class just to save code; keep a small local adapter over published HTTP paths or add a neutral package API only if the change is genuinely reusable.

### Prompt submission

Prompt submission must follow this order:

1. append the user prompt locally
2. refresh Runtime status
3. if Runtime is not reachable, append a local status explaining the connection issue
4. if no chat contract exists, append an honest status that chat responses are not yet available
5. if task-backed fallback is implemented, create a Runtime task/request using the published task contract and append the created task id/event id

Suggested task fallback shape:

1. `project`: configured `datacore.project`
2. `source`: `vscode-client`
3. `summary`: a concise summary derived from the prompt
4. `task_id`: deterministic or collision-safe client-generated id
5. `task_type`: `chat_request` or another clearly documented request type
6. `context`: workspace name, active file path, selection range metadata, and a marker that the task originated from VS Code Chat

Do not include selected file contents in Milestone 1 unless a separate explicit context-attachment design exists. Metadata only is enough.

### Error handling

Handle these cases explicitly:

1. invalid Runtime URL
2. network failure
3. timeout
4. non-JSON response
5. HTTP 401/403
6. HTTP 404 for unsupported optional surfaces
7. missing project when task fallback is attempted

Do not silently early-return. Render a clear local status message in Chat.

## Boundaries

Forbidden in Milestone 1:

1. Mission Control
2. dashboards
3. task board or worker board
4. timeline/evidence/code-change panels
5. mode selector for Plan/Agent
6. automatic code edits
7. apply/reject/stage/revert/merge behavior
8. hidden polling or refresh timers
9. direct service-internal imports
10. direct MCP/Coordinator/Gateway calls

Allowed:

1. manual status refresh during view render or prompt submit
2. explicit command to open Chat
3. local transcript state
4. Runtime health/readiness/auth checks
5. task-backed fallback if it uses published Runtime HTTP contracts

## Source expectations

Keep the existing Milestone 0 shape and extend it narrowly:

```text
clients/vscode-extension/src/
  chat/
  commands/
  runtime/
  shared/
```

Add tests only if they can run locally without VS Code UI automation or a live Runtime. If tests are not added, the implementation report must explain what was manually validated.

## Documentation requirements

Create:

```text
docs/product/vscode-client/previews/milestone-1-chat-runtime-preview.md
docs/product/vscode-client/reports/milestone-1-implementation-report.md
```

The report must include:

1. link to the accepted preview
2. whether implementation matches the preview
3. Runtime surfaces used
4. whether task-backed fallback was implemented
5. exact prompt-submission behavior
6. user-visible states for Runtime disconnected, ready, unauthorized, and no chat contract
7. source layout changes
8. validation results
9. manual F5 status
10. audit grep results
11. confirmation that no dashboard/Mission Control features were added

## Validation

Run from repo root unless noted:

```bash
cd clients/vscode-extension && bun run check
cd clients/vscode-extension && rm -rf out && bun run compile
./scripts/check-docs.sh
```

Run audit greps over `clients/vscode-extension/src` and explain benign matches:

```bash
grep -rnE "services/runtime/src|child_process|exec\(|spawn\(|execSync|spawnSync" clients/vscode-extension/src || true
grep -rnE "mcp|coordinator|gateway|worker.?supervisor" clients/vscode-extension/src || true
grep -rnE "Mission Control|dashboard|worker board|task board|timeline|evidence|code-change|code changes" clients/vscode-extension/src || true
grep -rnE "apply|reject|stage|unstage|revert|discard|checkout|merge|worktree" clients/vscode-extension/src || true
grep -rnE "setInterval|startAutoRefresh|scheduleRefresh|poll" clients/vscode-extension/src || true
```

Manual F5 checklist:

1. Chat opens as the primary Datacore view.
2. Disconnected Runtime state is understandable.
3. Ready Runtime state is understandable.
4. Unauthorized token state is understandable.
5. Prompt submission does not invent an assistant answer.
6. If task fallback is implemented, the created task/request is visible in Runtime.
7. No Mission Control/dashboard UI appears.

## Done criteria

Milestone 1 is complete when:

1. A chat-only preview prototype is created and accepted before implementation.
2. Chat can check Runtime health/readiness from VS Code.
3. Token presence is handled safely and identity resolution is attempted only when configured.
4. Prompt submission is honest about missing chat support.
5. Any task-backed fallback creates inspectable Runtime work through published contracts.
6. The client still contains only chat-related surfaces.
7. Validation passes.
8. The Milestone 1 implementation report exists.
