# Datacore VS Code UI/UX Design and Implementation

Last updated: 2026-06-25

## Purpose

This document defines the VS Code UI/UX direction for Datacore as a product client, especially how it should compare with normal AI coding extensions such as Continue, Copilot Chat, Cursor-style chat, and similar tools.

The core product answer is:

> Datacore must first feel like a competent AI coding extension, then reveal its unique autonomous-work model through calm, task-linked visibility.

Do not make users learn Datacore's internal system before the basic assistant experience feels familiar.

## Product stance

Datacore is not differentiated by having another chat box. The differentiation is:

1. user asks from VS Code
2. the ask becomes Runtime-visible work
3. workers can make progress outside the immediate chat turn
4. the user can see what is happening
5. important evidence, blockers, approvals, and outcomes are inspectable
6. future apply/reject/revert actions are permissioned and auditable

The UI must therefore avoid two failures:

| Failure | Why it is wrong |
| --- | --- |
| Generic chat clone | Users get no reason to choose Datacore over Continue/Copilot-style tools |
| Internal dashboard overload | Users see machinery before value and the product feels like an operator console |

The target is **chat-first, live-status, evidence-on-demand**.

The preferred Webview-based skeleton is:

> Sessions/navigation on the left, chat/work conversation on the right, Datacore-specific work cards inside the chat flow, ambient state in the VS Code StatusBar.

## UX principles

1. **Baseline first**: match expected AI extension basics before adding Datacore-specific workflow surfaces.
2. **Progressive disclosure**: show simple state by default; expose timeline/evidence only when expanded.
3. **Live when designed**: active work should feel live once a visible task-update mechanism exists; do not add hidden polling or background timers.
4. **Honest states**: disconnected, unauthorized, no-chat-contract, blocked, failed, waiting, and partial success must be explicit.
5. **Action-centered**: when the user must decide, the UI should make the next action obvious.
6. **Evidence on demand**: changed files, commands, decisions, memory use, and worker notes should be available but not always visible.
7. **Safe edits**: code changes must be previewable and rejectable before they affect user work.
8. **Runtime truth**: the client renders Runtime state; it does not invent worker state or directly control Coordinator/Gateway.

## Baseline UX parity

Before Datacore-specific autonomy becomes prominent, the VS Code client should provide the familiar basics users expect from a modern AI coding extension.

| Capability | MVP behavior | Implementation preference |
| --- | --- | --- |
| Chat input/output | User can ask and see transcript state | VS Code Chat API if suitable, otherwise a WebviewView |
| Live response/status | User sees clear status and designed progress updates | Use explicit refresh/event updates today; add visible task-scoped updates only when the milestone permits it |
| Current editor context | Current file/selection can be attached intentionally | VS Code editor and selection APIs |
| Markdown/code rendering | Assistant text and code blocks render cleanly | Standard markdown renderer and syntax highlighter |
| Runtime connection state | Connected, disconnected, unauthorized, unsupported are clear | Runtime health/readiness/capability APIs |
| Inline or side-by-side diffs | Proposed edits can be previewed when edit UX is designed | VS Code diff editor |
| Accept/reject | User controls code application only after the permission model exists | VS Code-native edit application guarded by Datacore approval contracts |
| Settings/auth | Runtime URL and token are managed safely | VS Code configuration and SecretStorage |

This is the **minimum expected product feel**. Datacore should not ask users to accept task/workflow complexity before this layer is smooth.

## Datacore-specific UX

After baseline parity, Datacore adds the surfaces that normal chat extensions usually do not have.

| Datacore surface | Default presentation | Expanded presentation |
| --- | --- | --- |
| Linked task card | Compact status: created, running, blocked, needs approval, done | Lifecycle, worker, timestamps, task id |
| Worker activity | One-line current activity | Timeline of worker steps |
| Evidence summary | Counts and key facts: files, tests, decisions | Full evidence list and links |
| Context/memory use | "Using selected text", "Memory unavailable", "Found prior work" | Source snippets, memory/event references |
| Approval controls | Clear next action: approve, reject, retry, stop | Detailed rationale and affected files |
| Failure/blocker state | Human-readable blocker | Logs, failed command output, recovery options |

The default UI should answer only:

1. What is Datacore doing now?
2. Does the user need to act?
3. What changed?
4. Can the user stop, inspect, or undo?

Everything deeper is drill-down.

## Primary screen model

The first product screen remains Chat.

```text
Datacore Chat
  Left navigation rail, when width allows
    Sessions
    Recent Runtime work
    Compact filters/search
    Counts for blocked or approval-needed work
  Right chat area
    Transcript
      User prompt
      Datacore response or honest fallback
      Linked task/change/evidence cards, only when work exists
    Composer
      Input
      Context chips
      Mode/status chips
    Optional details
      Task details
      Evidence
      Diffs
  VS Code StatusBar
    Ambient Runtime/task state
```

Do not start with a dashboard, task board, worker board, or Mission Control. Those can exist later only if a chat-driven workflow proves they are necessary.

## Preferred side-panel skeleton

For a custom WebviewView implementation, use a two-area layout that matches real VS Code constraints:

```text
+--------------------------------+--------------------------------------+
| Sessions / navigation           | Chat transcript                      |
| - New Session                   | - User message                       |
| - Today                         | - Datacore response or fallback      |
| - Recent linked tasks           | - Runtime task card when active      |
| - Search/filter                 | - Changed files/evidence card        |
|                                |                                      |
| compact state only              | Composer + context chips             |
+--------------------------------+--------------------------------------+
StatusBar: Datacore · connected · DC-128 running
```

The left side is for navigation and compact state, not for a dashboard.

Allowed in the left side:

1. sessions and conversation history
2. active or recent Runtime-linked tasks
3. compact counts, such as blocked or needs approval
4. filters, search, and lightweight grouping
5. Runtime connection indicator if it does not duplicate the StatusBar noisily

Not allowed in the left side by default:

1. full timeline
2. raw logs
3. worker board
4. evidence table
5. graph/admin UI
6. always-visible controls for actions that do not have Runtime contracts

The right side remains the product surface: ask, read, inspect, and act from the chat flow. Datacore-specific autonomy should appear as inline cards, for example:

1. linked task card
2. changed-files card
3. evidence summary card
4. blocker card
5. approval card, only after the permission contract exists

Responsive behavior:

| Width | Behavior |
| --- | --- |
| narrow side panel | collapse sessions/navigation behind a toggle; chat takes the full panel |
| normal side panel | sessions left, chat right |
| wide panel | allow a wider transcript and richer inline cards, but do not add dashboard-only regions |
| editor opened from card | use VS Code editor/diff area, not the side panel, for file and diff detail |

This skeleton is a WebviewView direction. If the product chooses the native VS Code Chat participant API instead, the same attention model still applies but the layout must use native chat affordances instead of a custom left/right webview.

## Live update model

The product target is that the user should not need to press refresh to know whether active work progressed. The current roadmap still forbids hidden polling/timers, so live updates must be introduced through an explicit milestone and visible task-scoped mechanism.

Minimum live states:

1. Runtime connected or disconnected
2. prompt submitted
3. Runtime task/request created
4. task claimed or waiting
5. worker running
6. worker blocked
7. evidence available
8. approval needed
9. done or failed

Preferred sequence:

| Stage | Transport | Why |
| --- | --- | --- |
| Current roadmap | explicit refresh, prompt submission, configuration changes, and Runtime capability probes | preserves the no-hidden-polling constraint |
| First live milestone | visible, task-scoped update mechanism approved by design, either bounded active-task refresh or Runtime stream | keeps live behavior intentional instead of hidden background work |
| Product hardening | Server-Sent Events or WebSocket from Runtime | lower latency and better long-running task behavior |
| Mature platform | Runtime event stream with resumable cursor | supports background tasks, reconnect, audit, and multi-window consistency |

## Implementation reuse strategy

Do not rebuild commodity UI primitives from scratch.

Use VS Code/platform primitives first:

| Need | Reuse |
| --- | --- |
| commands | VS Code command contributions |
| chat entrypoint | VS Code Chat API if it fits; otherwise WebviewView |
| settings | VS Code configuration |
| secrets | VS Code SecretStorage |
| file context | VS Code workspace/editor APIs |
| diffs | VS Code diff editor |
| safe edits | VS Code WorkspaceEdit |
| lists/details | TreeView or Webview panels |
| icons | Codicons |

Use webview libraries only for presentation:

| Need | Candidate |
| --- | --- |
| component UI | React, Svelte, or plain web components |
| VS Code styling | VS Code theme variables and Codicons |
| markdown | `react-markdown` or equivalent |
| syntax highlighting | Shiki or highlight.js |
| state | small local state store; avoid overbuilding global app state early |

Do not embed another AI-chat product wholesale. Datacore's workflow model is different, and imported assumptions will fight Runtime truth, task state, evidence, and approval semantics.

## Roadmap integration

The milestone numbers are owned by `docs/product/vscode-client/design/roadmap.md`. This document adds UX capability guidance only; do not create a second M0-Mn numbering scheme here.

| Roadmap area | UX capability guidance | Notes |
| --- | --- | --- |
| Chat shell | User opens Datacore and sees a simple chat-first client | No task board, no dashboard |
| Runtime connection | User sees honest connected/disconnected/unsupported state | No fake answers |
| Context parity | User can attach current file/selection and see context chips | Use VS Code APIs |
| Chat-linked visibility | Prompt-created or linked Runtime work is inspectable from chat | Auto-update requires an explicitly designed live-update mechanism |
| Plan/Agent modes | User sees future autonomy affordances as gated modes | Disabled until contracts and permission UX exist |
| Review/governance | User can inspect review, rework, handoff, and governance state | Read-only until action contracts exist |
| Edit preview and apply/reject | User can preview proposed code changes, then explicitly accept/reject only after permission contracts exist | Preview may precede apply; code application must not |

The order is intentional: basic assistant expectations come before heavy autonomous-work UI, and code application comes after or with the permission/approval model.

## Acceptance gates

Baseline UX parity gate:

1. user can open Chat from VS Code
2. user can type a prompt
3. current file/selection context can be shown or attached intentionally
4. Runtime connection states are clear
5. progress state follows the roadmap-approved update mechanism; no hidden polling or background timers
6. unsupported features are explained honestly

Datacore autonomy gate:

1. prompt creates or links Runtime-visible work
2. linked task card follows the roadmap-approved update mechanism
3. current worker/lifecycle state is visible in compact form
4. evidence is available on demand
5. blockers and approvals are prominent
6. no Coordinator/Gateway/internal state is invented by the client

Edit safety gate:

1. proposed code changes are previewed before apply
2. accept/reject is explicit and exists only after the permission/approval contract is designed
3. stale edits are detected or blocked
4. user can see affected files
5. apply/reject actions are recorded through the approved Runtime contract

## Non-goals

Until explicitly designed, do not add:

1. standalone Mission Control
2. worker dashboard as the default screen
3. task board as the default screen
4. hidden autonomous edits
5. shell execution from the extension
6. direct Coordinator or Gateway calls
7. copied Continue/Copilot UI architecture
8. generic `utils` or `components` folders that become junk drawers

## Naming guidance for implementation

Prefer feature-owned names:

```text
src/
  chat/
    chat-controller.ts
    chat-transcript.ts
    chat-composer.ts
    context-chips.ts
  runtime/
    runtime-client-adapter.ts
    runtime-connection-state.ts
    runtime-task-subscription.ts
  work/
    linked-task-card.ts
    work-status-line.ts
    task-evidence-summary.ts
  edits/
    proposed-edit.ts
    diff-preview.ts
    edit-approval.ts
```

Avoid:

```text
src/components/
src/common/
src/shared/
src/utils/
src/new-ui/
src/dashboard/
```

Use a generic folder only when its boundary is truly generic and documented. Otherwise keep files near the product behavior they support.
