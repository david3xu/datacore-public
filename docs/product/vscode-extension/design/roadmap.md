# Datacore for VS Code Roadmap

Last updated: 2026-06-24

> Superseded: this roadmap belongs to the historical `packages/vscode-extension` prototype. The active fresh-start roadmap is `docs/product/vscode-client/design/roadmap.md`, targeting `clients/vscode-extension/`.

## Purpose

This roadmap turns Datacore into a user-friendly VS Code product in small, usable steps. The primary user interaction is **chat**; dashboards and boards are supporting transparency surfaces.

The strategy is chat-first and extension-first:

> First make a Datacore VS Code extension where a developer can ask Datacore to do work. Then make the resulting work visible, reviewable, and provable.

The extension should start as a thin, reliable UI over the existing Datacore Runtime. Its default entry point is a Datacore chat panel; Mission Control, task lists, worker boards, timelines, evidence, and code-change views explain what chat-triggered work is doing and why it can be trusted.

The extension must also be **Rust-ready by design**. Future Rust components should be able to replace or augment TypeScript services behind the same contracts without forcing a redesign of the VS Code product.

## Development rule

Datacore for VS Code development is **design first, implementation second**.

Every implementation milestone must follow this sequence:

1. Read the relevant roadmap, design, and milestone instruction docs.
2. Confirm the current milestone scope before adding behavior.
3. Implement only behavior covered by the docs.
4. If a needed behavior is not covered, update the relevant Markdown design or instruction doc first.
5. Validate code and docs before handing the milestone back.

Do not add opportunistic features, hidden worker behavior, local shell execution, direct backend internals, or code-edit flows just because they are convenient during implementation. New capability must be designed, documented, and then implemented.

## Product direction

Datacore for VS Code is a standalone competitor in the AI coding workspace category. It should not depend on Continue or present itself as a Continue integration.

Initial promise:

> Datacore lets developers ask for coding work in VS Code, then shows the task, worker activity, evidence, review, rework, memory, and code changes behind the answer.

Long-term promise:

> Datacore is an AI coding workspace where agents remember, coordinate, review, and prove their work.

Product-surface rule:

> Chat is the primary user surface. Mission Control is the transparency surface. Code Changes is an inspection surface. Users should not need to start from a dashboard to understand how to use Datacore.

## Rust-ready extension principles

The extension is TypeScript, but it must not become tightly coupled to TypeScript-only backend internals. It should be a contract-first UI over Datacore product APIs.

Rules:

1. Treat Runtime HTTP/MCP contracts, task views, event envelopes, evidence records, and audit events as the extension's source of truth.
2. Use a typed API client generated from Datacore contracts when available; do not copy backend-only TypeScript types into extension code.
3. Read component identity, health, version, and capability metadata from Runtime/product APIs rather than hardcoding assumptions about TypeScript services.
4. Do not call Coordinator, Gateway, Rust sidecars, or worker supervisors directly unless an accepted contract says that is a supported product API.
5. Render timelines and evidence from language-neutral event/evidence shapes, not from implementation-specific logs.
6. Keep setup and diagnostics aware that a component may be TypeScript, Rust, or mixed, but hide that detail from normal users.
7. Design Gateway, memory indexing, replay/projection, and worker-supervision UI as views over stable facts, not as views over one implementation.

This aligns the extension with [Rust-ready migration roadmap](../../../architecture/rust-ready-migration-roadmap.md): the user-facing APIs stay stable while Rust can later own infrastructure hot paths.

## Phase 0 - Product shell

Goal: create a real VS Code extension that installs, loads, and shows Datacore presence without pretending the dashboard is the final primary UX.

User outcome:

- The user can install "Datacore for VS Code".
- The user sees a Datacore icon in the activity bar.
- The user can open a Datacore surface, with chat planned as the default entry point and the dashboard positioned as work visibility.

Scope:

- VS Code extension scaffold.
- Activity bar entry.
- Basic dashboard / Mission Control webview for connection and visibility.
- Internal extension API-client boundary; all backend calls go through one Datacore client module.
- Commands:
  - `Datacore: Open Dashboard`
  - `Datacore: Show Status`
- Settings:
  - Runtime URL
  - Runtime token

Definition of done:

- Extension runs locally in VS Code extension host.
- Dashboard / Mission Control opens without requiring Datacore internals knowledge.
- Status view can show "not connected" cleanly.
- No UI code imports backend service internals or assumes TypeScript component implementation.

## Phase 1 - Runtime connection

Goal: make the extension connect to Datacore Runtime and show health.

User outcome:

- The user can tell whether Datacore is running.
- The user can configure or discover the local Runtime endpoint.

Scope:

- Runtime health check against `/health` and `/ready`.
- Product capability discovery when available:
  - Runtime version
  - supported API surface
  - enabled components
  - component implementation kind when exposed for diagnostics
- Connection state:
  - not configured
  - disconnected
  - connected
  - unhealthy
- Basic error messages for missing Runtime, bad token, and unhealthy service.
- Command:
  - `Datacore: Connect to Runtime`

Definition of done:

- Extension shows Runtime health accurately.
- Failed connection is visible and actionable.
- No Coordinator or Gateway UI is required yet.
- Extension behavior is driven by Runtime/capability responses, not by hardcoded assumptions about the backend language.

## Phase 2 - Local start and setup helper

Goal: reduce terminal setup by wrapping existing repo/local setup paths.

User outcome:

- The user can start or connect to local Datacore from VS Code.
- The user does not need to remember setup scripts.

Scope:

- Command:
  - `Datacore: Start Local Runtime`
  - `Datacore: Stop Local Runtime`
  - `Datacore: Open Setup`
- Setup page explaining:
  - local Runtime URL
  - token configuration
  - component topology when available
  - where logs/status are shown
- Use existing scripts and product entrypoints rather than duplicating platform logic.
- Keep setup scripts and extension settings generic enough to support future TypeScript or Rust component binaries.

Definition of done:

- A developer can start or connect to Runtime from the extension.
- Setup failure is shown as a user-facing status, not hidden terminal output.
- Component startup/status is presented through product-level names, not language-specific implementation details.

## Phase 2.5 - Chat MVP

Goal: make Datacore usable from the first interaction through a chat panel.

User outcome:

- The user can ask Datacore to work on the current file, selected code, or a freeform request.
- The user can see the response in a familiar chat flow.
- The user can follow from the chat to the task, timeline, evidence, and code changes that explain the work.

Scope:

- Datacore chat panel as the default user entry point.
- Commands:
  - `Datacore: Open Chat`
  - `Datacore: Ask Datacore`
- Message composer with optional current file / selection context.
- Runtime-backed conversation/task handoff:
  - create or continue a Datacore task/conversation through published Runtime contracts
  - preserve the returned task id / event id in the chat transcript
  - link each assistant response to task status, timeline, evidence, and code changes when available
- Honest unavailable states when the Runtime does not yet expose a supported chat/conversation contract.
- No hidden shell execution, no direct Coordinator/Gateway/worker-supervisor calls, and no apply/reject/write controls.

Definition of done:

- A new user can open Datacore Chat, ask a coding question/request, and see what Datacore did or why it cannot run yet.
- Chat-created or chat-linked work appears in the existing visibility surfaces.
- Dashboard / Mission Control is no longer presented as the primary way to use Datacore.
- The chat implementation is contract-first and does not depend on backend TypeScript internals.

## Phase 3 - Task visibility MVP

Goal: show Datacore work as tasks, not as hidden background logs.

User outcome:

- The user can see active work.
- The user can tell whether a task is queued, working, blocked, waiting for review, or finished.

Scope:

- Active task list.
- Task detail panel.
- Runtime-backed task client methods:
  - list tasks
  - create task
  - read task detail
  - refresh task state
- Human-friendly task states:
  - Queued
  - Worker picked it up
  - Working
  - Needs attention
  - Waiting for proof
  - Waiting for review
  - Needs rework
  - Approved
  - Finished
- Commands:
  - `Datacore: Create Task from Selection`
  - `Datacore: Create Task from Current File`
  - `Datacore: Refresh Tasks`

Definition of done:

- User can create a task from VS Code context.
- User can see task status without opening raw Runtime logs.
- Task state comes from Runtime truth, not extension-local state.
- Task rendering depends on Runtime task/evidence contracts, not Coordinator implementation details.

## Phase 4 - Worker visibility

Goal: make background AI workers visible as a team.

User outcome:

- The user can see who is working, what they are doing, and whether they are stalled.

Scope:

- Worker Board.
- Worker cards:
  - worker name/profile
  - current task
  - status
  - last update
  - next expected step
  - blocker/risk indicator
- Worker states:
  - Idle
  - Working
  - Waiting
  - Needs attention
  - Stalled
  - Disabled
- Worker status source abstraction:
  - Runtime task/claim state
  - Coordinator evidence surfaced through Runtime
  - future Rust supervisor evidence surfaced through the same contracts

Definition of done:

- Active workers and assignments are visible.
- Stale or blocked worker state is obvious.
- UI still treats Coordinator/Runtime as the source of truth.
- A future Rust worker supervisor can appear in the same Worker Board without a new UI model.

## Phase 5 - Timeline and evidence

Goal: make trust visible through structured progress and proof.

User outcome:

- The user can inspect what happened, what changed, what was validated, and what review concluded.

Scope:

- Per-task timeline.
- Evidence summary:
  - files changed
  - tests/checks run
  - review verdict
  - rework items
  - blockers
  - handoff notes
  - lessons captured
- Raw Runtime event drill-down for advanced users.
- Event-to-milestone mapper that groups language-neutral Runtime events into user-facing timeline steps.

Definition of done:

- User can understand task progress without reading every event.
- User can drill into raw evidence when needed.
- Missing required evidence is visible.
- Timeline and evidence rendering works for TypeScript and future Rust components as long as they emit Runtime-compatible events/evidence.

## Phase 5.5 - Code change visibility and conflict model

Goal: show AI-produced code changes without mixing together parallel worker edits.

User outcome:

- The user can see which task and worker produced each proposed code change.
- The user can inspect task-owned file lists and diffs.
- The user can see conflicts before applying changes.

Scope:

- Task-scoped change sets.
- File list and diff summary grouped by task and worker.
- Conflict detection for:
  - same file touched by multiple active tasks
  - same range touched by multiple active tasks
  - stale base revision
- Apply/reject actions only after the change set is task-linked and review/evidence state is visible.
- See [Code change visibility and conflict model](change-visibility-and-conflicts.md).

Definition of done:

- Code changes are grouped by task/change set, not shown as one mixed global AI diff.
- Worker visibility and code visibility remain separate views connected by task id.
- Conflict state is explicit and blocks auto-apply.
- Runtime remains source of truth for task/evidence state; Git/workspace state remains source of truth for file diffs.

## Phase 6 - Memory search

Goal: expose Datacore's durable memory as a developer feature.

User outcome:

- The user can search prior decisions, lessons, facts, and handoff notes from VS Code.

Scope:

- Memory search panel.
- Filters:
  - decisions
  - lessons
  - facts
  - handoff notes
  - task-linked events
- Command:
  - `Datacore: Search Memory`
- Search-provider metadata when exposed:
  - Runtime/Postgres FTS
  - future Rust indexer
  - future semantic index

Definition of done:

- Search results are readable and linked to source tasks/events where available.
- Memory is useful without requiring the user to know Runtime event shapes.
- Search UI consumes Runtime-compatible result contracts so a future Rust indexer can replace the implementation without changing UX.

## Phase 7 - Review and rework workflow

Goal: turn Datacore lifecycle into an interactive developer workflow.

User outcome:

- The user can see implementation -> review -> rework -> approval -> close as a first-class process.

Scope:

- Review queue.
- Rework queue.
- Review verdict display.
- Rework item checklist.
- Close-state summary.
- Notifications for:
  - review requested
  - review failed
  - rework started
  - approval
  - task closed
- Review/rework state derived from Runtime lifecycle and evidence contracts, not worker transcript parsing.

Definition of done:

- Review/rework status is understandable at a glance.
- User knows when intervention is needed.
- Lifecycle remains Runtime-backed.
- Future worker implementations can participate if they emit the same lifecycle/evidence events.

## Phase 8 - Mission Control

Goal: combine chat, status, workers, tasks, timeline, memory, evidence, and code changes into a complete transparency dashboard.

User outcome:

- The user has one place to understand all active AI work that started from chat or task commands.

Scope:

- Mission Control dashboard.
- Work summary:
  - active chat/task sessions
  - active tasks
  - blocked tasks
  - workers running
  - review queue
  - recent completions
  - system health
- Attention queue:
  - blockers
  - stalled workers
  - missing evidence
  - failed checks

Definition of done:

- A user can open one view and answer:
  - What did I ask Datacore to do?
  - What is happening?
  - Who is working?
  - What needs my attention?
  - Can I trust completed work?

## Phase 9 - Gateway and governance visibility

Goal: make governed model egress visible after the core workflow is useful.

User outcome:

- The user can see model/provider usage, policy outcomes, and governance evidence when Gateway is part of the topology.

Scope:

- Gateway health.
- Provider/model usage summary.
- Allow/deny policy visibility.
- Governance/audit events in task evidence.
- Component implementation indicator in diagnostics only:
  - TypeScript Gateway
  - Rust Gateway
  - mixed/experimental Gateway
- Gateway capability discovery:
  - policy support
  - provider support
  - audit support
  - compatibility/support status

Definition of done:

- Gateway appears as a governance layer, not the first thing users must understand.
- Model egress visibility is attached to tasks and evidence where possible.
- Switching from TypeScript Gateway to Rust Gateway does not change the extension UX if the same product contracts are supported.

## Phase 10 - Product hardening and marketplace readiness

Goal: prepare the extension for real users.

User outcome:

- The extension is installable, understandable, and safe to try.

Scope:

- Marketplace package metadata.
- Icon and screenshots.
- First-run walkthrough.
- Error states and diagnostics.
- Basic telemetry posture statement if any telemetry exists.
- Documentation:
  - quickstart
  - troubleshooting
  - architecture explanation
  - support status
- Diagnostics page that records:
  - Runtime version
  - component versions
  - component implementation kind when available
  - supported capability flags
  - compatibility/support status

Definition of done:

- A new user can install the extension, connect to Datacore, create a task, see status, and understand what happened.
- Public claims match the actual compatibility/support state in `plan.md`.
- Support bundles are implementation-neutral and useful for TypeScript or Rust component failures.

## Sequencing rule

Do not start with every feature, but do start with the correct primary interaction model.

The winning sequence is:

1. Extension shell.
2. Runtime connection and capability discovery.
3. Local setup helper with component-topology awareness.
4. Chat MVP as the default user entry point.
5. Task visibility through Runtime contracts.
6. Worker visibility through Runtime/Coordinator evidence.
7. Timeline and evidence from language-neutral events.
8. Code-change visibility and conflict signals.
9. Memory search through Runtime-compatible result contracts.
10. Review/rework workflow through lifecycle contracts.
11. Mission Control as the transparency dashboard behind chat.
12. Gateway/governance visibility with Rust-ready implementation switching.
13. Marketplace hardening and implementation-neutral diagnostics.

Each phase should produce a usable extension, not just internal plumbing.

## Non-goals for the first version

- Do not build a full Continue clone first; build a Datacore-native chat tied to tasks, memory, evidence, and review.
- Do not make the dashboard the primary product surface.
- Do not move Runtime, Coordinator, or Gateway logic into the extension.
- Do not require users to understand MCP before they can use Datacore.
- Do not claim full-platform production readiness before the support matrix and cutover gates are closed.
- Do not build UI around TypeScript-only logs, file paths, class names, or in-process objects.
- Do not make the extension call a Rust prototype directly before it is exposed through a supported Datacore product contract.

## First milestone

The corrected first practical product milestone is:

> A developer installs Datacore for VS Code, connects to local Runtime, asks Datacore for help in chat using file/selection context, and can open Mission Control to see the task, worker activity, evidence, and code changes behind the response.

That is enough to prove the product direction before adding deeper multi-agent features. Existing dashboard work remains useful, but it is supporting infrastructure for chat-triggered work rather than the main user entry point.

## Rust-ready first milestone add-on

The first milestone should also prove this architectural rule:

> The extension can show status and tasks using only stable Datacore contracts.

If that rule holds, later migration from TypeScript Gateway/indexing/supervision to Rust implementations becomes a backend compatibility problem, not a VS Code product rewrite.
