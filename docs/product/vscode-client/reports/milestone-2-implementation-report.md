# Datacore VS Code Client Milestone 2 Implementation Report

Last updated: 2026-06-25

## Summary

Milestone 2 adds bounded, opt-in selected-text attachment and honest memory/search status to the chat-only VS Code client, on top of the Milestone 1 baseline. It keeps one chat panel. It does not add real memory/search retrieval, a chat-response API, or any dashboard-style surface. Attached selected text travels only through the existing published task contract.

## 1. Accepted preview

This implementation follows the accepted preview:

```text
docs/product/vscode-client/previews/milestone-2-context-preview.md
```

## 2. Does the implementation match the preview?

Yes. The shipped behavior matches the preview's chat-only direction: workspace/file/selection context chips, an explicit opt-in bounded attachment control, an honest `Memory/Search` status line, a disabled "Find prior similar work" affordance, and submission status that states what was included and whether memory was used.

The only intentional non-divergence: the preview's "memory/search available" and the enabled "Find prior similar work" forms were depicted as contract-gated future targets, explicitly not reachable on the current published surface. They are not built in this milestone; the client ships only the honest not-supported / unavailable forms. No dashboard, board, timeline, code-change, or Plan/Agent surface from the exclusion checklist was introduced.

## 3. Selected-text attachment bound and config keys

- Canonical source: `clients/vscode-extension/src/chat/selection-attachment.ts`. It is the only place that reads the bound settings and the only place that computes UTF-8 byte length.
- Settings (declared once in `clients/vscode-extension/package.json`):
  - `datacore.selectionAttachmentMaxLines` — integer, default 80, minimum 1
  - `datacore.selectionAttachmentMaxBytes` — integer, default 8192, minimum 1
- Validation: each must be a positive integer; otherwise `readSelectionLimits()` returns `invalid-config` and attachment is disabled with a visible configuration error in the chat UI.
- Lines are counted from the VS Code selection range (`end.line - start.line + 1`). Bytes are counted as UTF-8 length via `utf8ByteLength` (Node `TextEncoder`), not the JavaScript character count.
- An oversize selection is refused (the attach control is disabled and the reason is shown). Selected text is never silently truncated.
- The effective bound is shown in the UI whenever a selection is available or attached.
- An attached selection is an explicit snapshot held until the user removes it or attaches a new selection; an editor selection change does not replace it.

## 4. Task-body metadata representation

Attached selected text travels only through the existing published task fallback:

```text
POST /api/v1/tasks
body.context.metadata   (Record<string, string>)
```

When nothing is attached, labels only are sent:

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

When a selection is explicitly attached, the bounded text and its measured bounds are added:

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

`selection_text` and the `selection_*` detail fields are present only when the user has attached a selection. No new endpoint and no top-level fields were added. The body is built by `buildChatRequestTaskBody` in `clients/vscode-extension/src/runtime/chat-request.ts`.

## 5. Prompt-submission behavior

`ChatController.runSubmit` does, in order:

1. trim the prompt; if empty, show a warning and append nothing.
2. snapshot the current context and attached-selection state.
3. append the user prompt entry.
4. append a context-status entry explaining workspace, active file, selection label, and whether selected text was attached; if not attached, whether a selection was available but not sent.
5. refresh Runtime status using the existing event-driven probe.
6. append Runtime status (as in Milestone 1).
7. append memory status:
   - disconnected: `Memory: unavailable - Runtime disconnected.`
   - reachable: `Memory: not used - not supported on this Runtime surface.`
8. if the Runtime is not reachable, stop.
9. preserve the no-chat-contract message.
10. attempt the task fallback (carrying the metadata fields above) and append the created `task_id` / `event_id` as a Runtime request status.

At submit, an attached snapshot is re-validated against the current bound: if configuration became invalid or the snapshot now exceeds the bound, it is dropped rather than sent, and the context-status line explains why. Transcript entries are visually distinct (user, context, runtime, memory, request); none is presented as an assistant answer.

## 6. Memory/search not-supported behavior

- Canonical source: `clients/vscode-extension/src/runtime/memory-status.ts` (`deriveMemoryStatus`).
- Header line:
  - reachable: `Memory/Search: Not supported on this Runtime surface`
  - otherwise: `Memory/Search: Unavailable (Runtime disconnected)`
- `memory_used` is always false. `memory_status` is `not_supported` when reachable and `unavailable` otherwise.
- "Find prior similar work" is a disabled control with the reason: `Not supported. No published Runtime search contract is available to this client.`
- No real memory/search is performed. There are no calls to MCP tools, Coordinator/Gateway clients, worker supervisors, `services/runtime/src`, or any invented endpoint, and no fabricated results.

## 7. Source layout changes

New files:

```text
clients/vscode-extension/src/chat/selection-attachment.ts   canonical bound + UTF-8 size
clients/vscode-extension/src/runtime/memory-status.ts        canonical honest memory status
```

Changed files:

```text
clients/vscode-extension/package.json                        two selection-attachment settings
clients/vscode-extension/src/chat/chat-context.ts            readSelectionSnapshot (text + range + line/byte metrics)
clients/vscode-extension/src/chat/chat-messages.ts           attachSelection / removeSelection messages
clients/vscode-extension/src/chat/chat-state.ts              memory headline, AttachmentView, context/memory entry kinds
clients/vscode-extension/src/runtime/runtime-capabilities.ts memory headline in header state
clients/vscode-extension/src/runtime/chat-request.ts         attachment/memory metadata (detail fields only when attached)
clients/vscode-extension/src/runtime/runtime-client-adapter.ts thread attachment/memory into the task body
clients/vscode-extension/src/chat/chat-panel.ts              Memory/Search line, attach control, disabled find-prior control, entry styles, attach/remove handlers
clients/vscode-extension/src/chat/chat-controller.ts         attach/remove, attachment view, submission flow with context + memory status
clients/vscode-extension/README.md                           current-milestone section updated to Milestone 2
```

Unchanged: `src/extension.ts`, `src/commands/*`, `src/shared/*`, `src/runtime/runtime-http.ts`, `src/runtime/runtime-connection.ts`, `tsconfig.json`. The existing configuration, active-editor, and selection watchers in `src/extension.ts` already re-render the attachment preview and pick up the new settings.

## 8. Validation results

- `cd clients/vscode-extension && bun run check` exited 0 (`tsc --noEmit`, no diagnostics).
- `cd clients/vscode-extension && rm -rf out && bun run compile` exited 0; produced `out/extension.js` (38.55 KB) with `vscode` kept external and the runtime contracts inlined (18 modules bundled).
- `./scripts/check-docs.sh` printed `check-docs: OK`.

## 9. Manual F5 status

The same constraint as the Milestone 1 acceptance applies. The client was exercised structurally (typecheck, bundle, and the controller/panel render path), but a live Runtime was not reachable during this work, so the live `POST /api/v1/tasks` round-trip and the on-screen reachable/attached states were not exercised against a running Runtime.

To verify on screen: open `clients/vscode-extension` in VS Code, press `F5`, set `datacore.runtimeUrl`, `datacore.runtimeToken`, and `datacore.project`, select text in an editor, then use "Attach selection" followed by "Ask Datacore". Without a running Runtime, the disconnected path and the honest `Memory/Search: Unavailable (Runtime disconnected)` line render. Setting either selection-attachment value to a non-positive or non-integer value renders the configuration-error path and disables attachment.

## 10. Audit grep results

Run over `clients/vscode-extension/src` (case-sensitive):

```bash
rg -n "services/runtime/src|child_process|exec\(|spawn\(|execSync|spawnSync" clients/vscode-extension/src
rg -n "mcp|coordinator|gateway|worker.?supervisor" clients/vscode-extension/src
rg -n "Mission Control|dashboard|worker board|task board|timeline|evidence|code-change" clients/vscode-extension/src
rg -n "apply|reject|stage|unstage|revert|discard|checkout|merge|worktree" clients/vscode-extension/src
rg -n "setInterval|startAutoRefresh|scheduleRefresh|poll" clients/vscode-extension/src
rg -n "/search|/memory|/chat|/conversation|stream" clients/vscode-extension/src
```

Results:

1. Service internals / process execution: no matches.
2. MCP / Coordinator / Gateway / worker-supervisor: no matches.
3. Mission Control / dashboard / boards / timeline / evidence / code-change: no matches.
4. VCS-style verbs: three matches, all the English word "rejected" inside honest authentication/task status strings (two in `chat-controller.ts`, one in `runtime-client-adapter.ts`). These describe a token or task being rejected by the Runtime; they are not version-control operations. This is the same benign category recorded for Milestone 1.
5. Timers / polling: no matches.
6. Endpoint-shaped strings: matches are relative module-import specifiers only, such as `./chat-panel`, `./chat-context`, `./chat-state`, `./chat-messages`, `../runtime/chat-request`, `../runtime/memory-status`, and `../chat/...`. The substrings `/chat` and `/memory` occur inside these TypeScript import paths. No `/search`, `/conversation`, or `stream` occurs anywhere in the source, and no HTTP endpoint is invented.

## 11. No dashboard / Mission Control / prototype surfaces

Confirmed. The client remains a single chat webview. It adds no Mission Control, dashboard, task board, worker board, timeline/evidence panel, code-change UI, or Plan/Agent selector; no apply/reject/stage/revert/merge behavior; no shell execution; no hidden polling or refresh timers; no fabricated assistant answers; and no fake memory/search results. The token value is never rendered or logged.
