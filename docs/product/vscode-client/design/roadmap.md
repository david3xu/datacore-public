# Datacore VS Code Client Roadmap

Last updated: 2026-06-24

## Product promise

> Datacore for VS Code starts as a chat product. Memory, task lifecycle, worker activity, evidence, review, governance, and code changes are added only when they are driven from chat.

## Development rule

Every milestone follows:

1. design
2. preview prototype, when UI direction changes
3. instruction doc
4. implementation
5. validation
6. implementation report
7. audit

No milestone may add hidden worker controls, local shell execution, direct backend internals, or code-edit behavior unless the design and instruction doc explicitly allow it.

For UI-changing work, the preview prototype is a gate, not decoration. It must show the intended user states before code changes begin, and reviewers must reject previews that drift toward dashboard, Mission Control, task-board, worker-board, timeline/evidence, or code-change surfaces before those surfaces are explicitly designed.

## Milestone 0 - Fresh client shell with Chat first

Goal: create the canonical VS Code client under `clients/vscode-extension`.

User outcome:

- The user opens Datacore in VS Code and lands on Chat, not a dashboard.
- The user can type a prompt and see clear Runtime/configuration state.

Scope:

- New workspace app at `clients/vscode-extension`.
- Activity-bar contribution focused on **Datacore Chat**.
- Commands:
  - `Datacore: Open Chat`
  - `Datacore: Ask Datacore`
- Chat UI skeleton:
  - prompt input
  - Enter/send
  - empty transcript
  - current workspace/file/selection context chips
  - Runtime configuration status
- Runtime adapter boundary, but no backend internals.
- No Mission Control placeholder.
- No task board, worker board, timeline, evidence, or code-change sections.

Definition of done:

- F5 opens a fresh Extension Development Host.
- Datacore Chat is the obvious primary UI.
- No dashboard or Mission Control structure exists in the new client source.
- Code compiles and docs guard passes.

## Milestone 1 - Runtime connection and honest chat fallback

Goal: connect Chat to Runtime safely.

User outcome:

- If Runtime is not configured, Chat tells the user what to configure.
- If Runtime is connected but no chat contract exists, Chat explains the current gap honestly.
- If task-backed fallback is available, a prompt can create a Runtime-visible request/task.

Scope:

- Health/readiness checks.
- Runtime capability discovery if available.
- Task-backed request fallback through published task contracts.
- Transcript status cards with task id/event id when available.
- Chat status link for the created/linked task when a supported contract exists.
- No Mission Control, dashboard, task board, worker board, timeline/evidence, or code-change UI.
- Design-stage chat UI preview covering disconnected, ready, unauthorized, no-chat-contract, and task/request-created states before implementation begins.

Definition of done:

- No direct MCP/Coordinator/Gateway calls.
- No fake assistant answer is invented.
- Runtime-created work is inspectable.

## Milestone 2 - Datacore-native context

Goal: make Chat better than generic IDE chat by exposing Datacore memory/workflow context.

User outcome:

- Chat shows whether project context/memory is available.
- User can attach current file/selection intentionally.
- User can see "memory used" or "memory not used" honestly.

Scope:

- Context chips.
- Bounded selected-text attachment if approved.
- Memory/search availability label.
- "Find prior similar work" design placeholder or supported read-only action.

## Milestone 3 - Chat-linked visibility

Goal: add only the visibility that chat results need.

User outcome:

- From a chat result, the user can inspect relevant task lifecycle, worker status, timeline/evidence, or code changes when the chat flow needs them.

Scope:

- Chat-linked task detail.
- Chat-linked worker/evidence/code-change summaries.
- No standalone dashboard unless a later design proves it is necessary.
- No apply/reject/write controls.

## Milestone 4 - Plan and Agent mode design gates

Goal: introduce mode affordances without unsafe behavior.

User outcome:

- User sees Chat, Plan, and Agent as distinct modes.
- Plan/Agent remain disabled unless supported contracts and permission UX exist.

Scope:

- Mode selector.
- Disabled-state explanations.
- Permission UX design for future tool/edit actions.

## Milestone 5 - Review, rework, and governance surfacing

Goal: show Datacore's lifecycle strengths in the client.

User outcome:

- User can see review verdicts, rework needs, handoff notes, and governance evidence where Runtime exposes them.

Scope:

- Read-only review/rework state.
- Handoff notes.
- Gateway/governance evidence when available.

## Non-goals until explicitly designed

1. Continue clone behavior.
2. Inline autocomplete.
3. Automatic code edits.
4. Apply/reject/stage/revert/merge.
5. Shell execution.
6. Direct MCP/Coordinator/Gateway calls.
7. Imports from service internals.
8. Hidden polling/timers; visible task-scoped update mechanisms require explicit milestone design.
9. Marketplace packaging.
