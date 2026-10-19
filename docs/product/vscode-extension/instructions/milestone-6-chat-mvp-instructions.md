# Datacore for VS Code Milestone 6 Instructions

Last updated: 2026-06-24

## Development rule

Follow **roadmap -> milestone design -> implementation -> validation -> implementation report -> audit**.

Milestone 6 is a **chat-first pivot**. Chat is now the primary user surface; the existing dashboard is supporting Mission Control / transparency.

Before writing code, read:

1. `docs/product/vscode-extension/design/roadmap.md`
2. `docs/product/vscode-extension/design/chat-mvp.md`
3. `docs/product/vscode-extension/design/audit-and-drift-checklist.md`
4. `docs/product/vscode-extension/reports/milestone-5.5-implementation-report.md`
5. this milestone instruction doc

Before implementation, also review current IDE chat UX patterns from Continue or comparable tools. The implementation report must include a short "UX reference check" section explaining which patterns were adopted, deferred, or intentionally rejected.

Also review Datacore's existing differentiators before implementation:

1. Runtime memory/search
2. task lifecycle state
3. worker/team visibility
4. timeline and evidence
5. code-change/conflict visibility
6. handoff notes
7. Gateway/governance audit direction

The implementation report must include a "Datacore fit check" explaining how the chat improves on generic IDE chat by connecting to these surfaces, and which Datacore-native improvements are deferred.

If implementation discovers that a required Runtime chat/conversation contract is missing, do not invent one. Use the task-backed fallback defined below and report the gap explicitly.

## Purpose

Make Datacore usable from a chat panel.

User outcome:

> The user can open Datacore Chat, ask for coding help with optional file/selection context, and see the resulting Datacore task/request plus links into Mission Control.

Engineering outcome:

> Chat becomes the front door while preserving the contract-first architecture and the existing read-only visibility surfaces.

## Product rule

Use the model from `design/chat-mvp.md`:

> Chat starts the work. Mission Control explains and proves the work.

Do not add more dashboard-first product behavior in this milestone. Any dashboard/Mission Control changes should only support chat-created or chat-linked work.

Do not build a generic chatbot that stops at a text reply. The Datacore MVP must connect chat turns to Runtime-visible memory, task, evidence, worker, or code-change state whenever supported by existing contracts.

## Required implementation mode

First inspect the existing extension runtime client and published Runtime contracts.

### Preferred mode — supported chat/conversation contract

If a supported Runtime HTTP chat/conversation contract already exists, implement chat against that contract through the extension runtime client.

The implementation report must cite the contract path, request shape, response shape, and returned ids.

### Fallback mode — task-backed chat MVP

If no supported chat/conversation contract exists, implement task-backed chat using existing task creation/list/detail/search surfaces.

Required behavior:

1. User submits a prompt in the chat panel.
2. Extension records it as a Runtime task request using the existing task-create path.
3. The transcript shows:
   - the user's prompt
   - an assistant/status response that the request was recorded
   - the task id/event id returned by Runtime
   - current status if available
   - an honest message that a direct assistant answer is not available until Runtime exposes a supported chat/conversation contract
4. User can focus Mission Control for the linked task.

Do not call MCP, Coordinator, Gateway, worker supervisors, shell commands, or backend internals to simulate chat.

## In scope

Milestone 6 may add:

1. A Datacore Chat webview/panel.
2. Commands:
   - `Datacore: Open Chat`
   - `Datacore: Ask Datacore`
3. A chat controller under `packages/vscode-extension/src/controllers/`.
4. Chat webview rendering under `packages/vscode-extension/src/webview/` or a clearly named subdirectory.
5. Runtime-client methods only for published Runtime contracts already in use or clearly documented.
6. Prompt submission with optional current file/selection metadata.
7. Transcript entries for user prompt, Datacore status response, and task/event/conversation links.
8. A focus/open action that connects the chat result to the existing visibility surface.
9. README updates describing chat as the primary UX and dashboard as Mission Control.
10. A formal implementation report.

Milestone 6 must also make chat the default extension entry point:

1. Activity-bar entry opens or emphasizes Datacore Chat first.
2. `Datacore: Open Chat` is the primary command.
3. Dashboard/Mission Control remains reachable, but not as the first-run mental model.
4. User-facing copy must not describe the dashboard as the main product surface.

## Required UX

The chat panel must include:

1. A title that clearly says **Datacore Chat**.
2. A prompt input.
3. A send action.
4. A visible runtime/configuration state.
5. A current-context summary:
   - no workspace
   - workspace only
   - current file
   - selected line range
6. Transcript rendering:
   - user message
   - Datacore status/assistant message
   - linked task/event/conversation ids when available
7. A button or link to inspect the linked task in Mission Control.
8. A visible mode affordance or mode statement:
   - **Chat** is active
   - **Plan** is unavailable/deferred unless explicitly implemented by supported contracts
   - **Agent** is unavailable/deferred unless explicitly implemented by supported contracts and approval UX
9. A clear context affordance inspired by IDE chat tools:
   - send selected code/context
   - include active file metadata
   - future file-reference affordance if not implemented
10. Follow-up prompts in the same transcript for the current session.
11. Datacore-specific status affordances when data is available:
   - task lifecycle state
   - worker/team state link
   - evidence/timeline link
   - code changes/conflicts link
   - memory/context availability label

The first screen should make it obvious that the user starts by asking Datacore, not by browsing the dashboard.

## Continue-style UX baseline

Milestone 6 should be benchmarked against these Continue-style patterns, adapted to Datacore:

| Pattern | Milestone 6 expectation |
| --- | --- |
| Chat panel is the primary UI | Required |
| User can type a question and press Enter/send | Required |
| Selected code can be sent as context | Required if safely bounded; otherwise explicit deferred state |
| Active file context can be attached | Required as metadata; full content only if explicitly chosen and bounded |
| `@`-style specific context references | Optional/deferred, but the report must say whether it was implemented |
| Chat/Plan/Agent distinction | Required as a UX model; only Chat should be active unless supported contracts exist |
| Apply/insert/copy response actions | Copy may be allowed; apply/insert are deferred unless explicitly designed and safe |
| Tool/edit permission prompts | Deferred, but Agent-mode design must not bypass explicit permission |

Do not implement a dashboard-shaped chat. The user's first successful action should be asking Datacore for help.

The implementation report must cite the specific reference surfaces reviewed, such as IDE chat quick start, context selection, agent mode, and edit mode. The goal is not to copy their design; it is to prove the implementation considered the expected IDE-chat baseline before making Datacore-specific choices.

## Datacore-native UX requirements

Milestone 6 must intentionally map chat to Datacore features.

Required:

1. For any chat-created task, show the Runtime task id and lifecycle state when available.
2. Provide an "Inspect in Mission Control" path that focuses task detail plus supporting visibility.
3. If timeline/evidence exists for the linked task, expose a visible link or status summary.
4. If worker/team state exists for the linked task, expose a visible link or status summary.
5. If code-change/conflict data exists for the linked task, expose a visible link or status summary.
6. Show a clear memory/context status:
   - "memory not used in this MVP"
   - "project context available"
   - "memory-backed context used"
   - or another truthful state backed by implementation.

Deferred but should be designed as placeholders, not implemented silently:

1. "Use Datacore memory" toggle
2. "Find prior similar work"
3. "Turn this into a task" for chat-only questions
4. "Ask review worker" or review/rework follow-up
5. governance/model-usage details from Gateway

The UI must not claim Datacore memory, workers, evidence, or governance were used unless the implementation actually reads or records that state through supported contracts.

## Context rules

Allowed context:

1. workspace name/path
2. current file path
3. selected line range
4. selected text only if the user action explicitly sends it

For this milestone, prefer metadata over source text. If selected text is sent, the implementation report must state exactly where it goes and how large inputs are bounded.

Do not render or log Runtime tokens.

Required interaction details:

1. Enter sends the prompt unless the UI explicitly documents another send action.
2. The user can submit without context.
3. The user can attach current file/selection context through a clear action.
4. Current context is visible before send.
5. If selected text is too large or unsupported, fail visibly with a bounded-context message.

## Source layout expectations

Use the Milestone 5.1 structure.

Expected new or changed areas:

```text
packages/vscode-extension/src/
  controllers/
    chat-controller.ts
  webview/
    chat.ts or chat/
    messages.ts
  commands/
    chat.ts
  runtime/
    client.ts
    types.ts
    guards.ts
  shared/
    config.ts
    escape.ts
  extension.ts
  package.json
```

This is directional. Keep files cohesive and below the established soft size limit. Do not put Runtime HTTP calls in webview code. Do not put VS Code UI logic in runtime code.

## Runtime and workspace boundaries

Allowed:

1. `/health` and `/ready`
2. existing task create/list/detail contracts
3. existing task/event search reads
4. a published Runtime chat/conversation HTTP contract, if present

Forbidden:

1. direct MCP calls from the extension
2. direct Coordinator/Gateway/worker-supervisor calls
3. shell execution
4. `child_process`, `exec`, `spawn`, `execSync`, `spawnSync`
5. imports from `services/runtime/src`
6. background polling/timers
7. apply/reject/stage/revert/merge controls
8. hidden worker lifecycle controls such as wake/claim/release/resume/approve/close

## Package manifest requirements

Update `packages/vscode-extension/package.json` only as needed.

Expected:

1. Add `datacore.openChat`.
2. Add `datacore.askDatacore`.
3. Keep existing commands.
4. Do not add new settings unless the implementation report justifies them.
5. Do not change `main` unless there is a strong reason.

If adding a new view id, preserve the existing Datacore activity bar container.

## Documentation requirements

Update documentation in the same change.

Required:

1. Update `packages/vscode-extension/README.md` so Chat is the primary usage path and Mission Control is supporting visibility.
2. Create the implementation report at:

```text
docs/product/vscode-extension/reports/milestone-6-implementation-report.md
```

The report must include:

1. summary of the chat UX
2. selected implementation mode (supported chat contract or task-backed fallback)
3. Runtime contracts used
4. request/response shapes
5. file/context handling
6. transcript model
7. Mission Control linkage
8. commands/settings changes
9. files changed
10. validation command results
11. audit grep results
12. manual `F5` status
13. limitations and data gaps
14. features intentionally not implemented
15. event id if a Runtime tracking note is logged
16. UX reference check against Continue-style IDE chat patterns
17. Datacore fit check covering memory, task lifecycle, worker visibility, evidence, code changes, handoff, and governance

Implementation reports are audit/evidence artifacts. Do not add them to `docs/documentation-map.md` unless they become active authority docs.

## Validation

Before handoff, run from `packages/vscode-extension/`:

```bash
bun run check
rm -rf out && bun run compile
```

Run from repo root:

```bash
./scripts/check-docs.sh
```

Run audit greps over `packages/vscode-extension/src` and include exact output/benign-match explanation in the report:

```bash
grep -rnE "setInterval|startAutoRefresh|scheduleRefresh|refreshBackoffMs|2000|15000|1.25" src || true
grep -rn "services/runtime/src" src || true
grep -rnE "child_process|exec\(|spawn\(|execSync|spawnSync|wake_worker|claim|release|resume|review|rework|approve|complete|close" src || true
grep -rnE "apply|reject|stage|unstage|revert|discard|checkout|merge|worktree|auto.?apply|auto.?merge" src || true
grep -rnE "mcp|coordinator|gateway|worker.?supervisor" src || true
```

Also verify:

1. no token is rendered
2. no direct MCP/Coordinator/Gateway call exists
3. no shell/process execution exists
4. chat is reachable from command palette
5. prompt submission handles unconfigured Runtime clearly
6. prompt submission with configured Runtime records or sends through a supported Runtime path

## Manual F5 checklist

Manual validation is required because VS Code webviews and command palette behavior cannot be fully proven headlessly.

In Extension Development Host:

1. Run `Datacore: Open Chat`.
2. Confirm the chat panel opens and is the obvious primary UI.
3. Submit a prompt with no Runtime configured; confirm clear configuration guidance.
4. Configure Runtime/project.
5. Submit a prompt without file context.
6. Submit a prompt with current file context.
7. Submit a prompt with selected line range context.
8. Confirm returned task/event/conversation ids render when available.
9. Confirm "Inspect in Mission Control" focuses the existing Datacore visibility surface.
10. Confirm existing task list, Worker Board, Timeline & Evidence, and Code Changes still render.
11. Confirm no token is shown.
12. Confirm no polling/auto-refresh behavior appears.

## Done criteria

Milestone 6 is complete when:

1. Chat is implemented as the first-class user entry point.
2. It uses only supported Runtime contracts.
3. It has honest fallback behavior if direct chat response contracts do not exist.
4. It links chat-created work to Mission Control.
5. Existing M2-M5.5 behavior remains intact.
6. Validation and audit greps are green/benign.
7. Report exists at the required path.
8. Manual F5 status is documented.
