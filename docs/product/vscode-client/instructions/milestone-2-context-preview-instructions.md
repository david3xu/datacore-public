# Datacore VS Code Client Milestone 2 Context Preview Instructions

Last updated: 2026-06-25

## Purpose

Design the Milestone 2 preview before implementation.

Milestone 2 makes Datacore Chat more useful by showing Datacore-native context and by letting the user intentionally attach bounded editor context. This instruction is for the design/preview gate only. Do not implement extension code in this task.

## Baseline

Continue from the completed Milestone 1 chat client:

```text
clients/vscode-extension/
docs/product/vscode-client/reports/milestone-1-implementation-report.md
```

The client already has:

1. a single chat view
2. Runtime health/readiness/auth status
3. honest no-chat-contract messaging
4. task-backed prompt fallback through published Runtime task contracts
5. no dashboard, Mission Control, task board, worker board, timeline/evidence panel, or code-change UI

## First task: preserve the Milestone 1 acceptance record

Before designing Milestone 2, update section 9 of:

```text
docs/product/vscode-client/reports/milestone-1-implementation-report.md
```

Record the current GUI evidence from the manual F5 pass:

1. Extension Development Host launched.
2. Datacore Chat opened.
3. Chat is the visible product surface.
4. No dashboard or Mission Control appeared.
5. Disconnected Runtime state rendered correctly.
6. A submitted prompt did not fabricate an assistant answer.

Also keep the remaining limitation honest if the full live Runtime round-trip was not performed:

1. live Runtime ready/degraded state still needs a running Runtime
2. valid-token task creation still needs a valid token and configured project

This report update preserves what was actually verified and prevents the next milestone from hiding unfinished acceptance evidence.

## Required read order

1. `docs/product/vscode-client/design/product-architecture.md`
2. `docs/product/vscode-client/design/roadmap.md`
3. `docs/product/vscode-client/reports/milestone-1-implementation-report.md`
4. `docs/product/vscode-client/previews/milestone-1-chat-runtime-preview.md`
5. this instruction doc
6. `clients/vscode-extension/README.md`

## Milestone 2 goal

Make Chat better than generic IDE chat by exposing Datacore-native context without turning the client into a dashboard.

User outcomes:

1. The user can see what workspace/file/selection context Chat currently knows.
2. The user can intentionally include or exclude bounded selected text before asking.
3. The user can see whether Datacore memory/search context is available, unavailable, or not used.
4. The user can ask to find prior similar work through a read-only, chat-first affordance if a supported Runtime contract exists.
5. If a contract does not exist, the UI says so honestly and does not invent memory results.

## Preview requirements

Create:

```text
docs/product/vscode-client/previews/milestone-2-context-preview.md
```

The preview must show only chat-related UI states:

1. default chat with workspace/file/selection context chips
2. selected-text available but not attached
3. selected-text intentionally attached, with a visible size/line-count bound
4. selected-text too large and safely refused or summarized as unavailable
5. memory/search context available
6. memory/search context unavailable or Runtime disconnected
7. "Find prior similar work" as either a supported read-only action or an honest disabled/not-supported state
8. prompt submission showing whether context was included and whether memory was used

The preview may be markdown wireframes, static HTML, screenshots, or a screenshot plan. It must be readable without the prior conversation.

## Contract reality to verify during preview

Before proposing any Runtime-backed memory/search behavior, inspect the published contract surface. Use only:

1. `packages/runtime-contracts`
2. `packages/runtime-client`
3. public Runtime HTTP paths already exported by packages
4. existing Milestone 1 adapter boundaries under `clients/vscode-extension/src/runtime/`

Do not import or depend on `services/runtime/src`.

If no suitable published HTTP contract exists for memory/search from a VS Code client, the preview must show the feature as unavailable or not yet supported. Do not invent `/search`, `/memory`, `/chat`, `/conversation`, or streaming endpoints.

## Boundaries

Forbidden in Milestone 2 preview:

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

Allowed in Milestone 2 preview:

1. chat header/status refinements
2. context chips
3. an explicit "Attach selection" control
4. visible context bounds
5. memory/search availability labels
6. read-only "Find prior similar work" if supported by published contracts
7. honest unavailable states when not supported

## Acceptance criteria for the preview

The preview is acceptable only if:

1. Chat remains the only product surface.
2. Context is opt-in and bounded.
3. Token values and selected text are not silently sent.
4. Memory/search behavior is contract-backed or clearly unavailable.
5. No dashboard/prototype feature returns.
6. The preview includes an explicit exclusion checklist.
7. The next implementation scope is clear enough for a developer to execute without guessing.

## Validation

Run:

```bash
./scripts/check-docs.sh
```

## Required output

Return:

1. path to the updated Milestone 1 report
2. path to the new Milestone 2 preview
3. short summary of the proposed Milestone 2 UI direction
4. contract findings for memory/search support
5. explicit statement that no extension implementation code was changed

