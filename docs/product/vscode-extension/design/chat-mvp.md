# Datacore for VS Code Chat MVP Design

Last updated: 2026-06-24

## Purpose

Chat is the primary Datacore for VS Code product surface. A user should not need to discover Mission Control, Worker Board, Timeline, or Code Changes before understanding how to use Datacore.

The correct product model is:

> Chat starts the work. Mission Control explains and proves the work.

This design defines the first chat milestone. It intentionally keeps chat contract-first and read/create-only until Runtime exposes richer conversation and streaming contracts.

## Primary user journey

The first user journey must be:

1. User opens **Datacore Chat**.
2. User asks a freeform coding question or request.
3. User optionally includes current file or current selection context.
4. Datacore records the request through supported Runtime contracts.
5. The chat shows an immediate, honest response:
   - task/request accepted and linked, or
   - Runtime/chat contract unavailable with a clear next action.
6. User can jump from the chat response to Mission Control surfaces:
   - task detail
   - worker board
   - timeline/evidence
   - code changes/conflicts

The chat must feel like the front door, even if the first milestone can only create/track task-backed requests instead of streaming a full model response.

## Reference UX benchmark

Use Continue-style IDE chat as the reference UX baseline, while keeping Datacore's Runtime-first architecture.

Reference material reviewed for this design:

1. Continue IDE chat quick start: persistent chat, type-and-send, selected-code context, `@` context, response actions.
2. Continue IDE chat context selection: text input, highlighted code, active file, specific files, terminal, git diff.
3. Continue agent quick start: Chat / Plan / Agent mode distinction and explicit tool permission.
4. Continue edit quick start: inline edit/apply/reject is a separate mode, not the default chat behavior.

Baseline patterns to consider:

1. A persistent chat panel inside the IDE, not a dashboard-first flow.
2. A simple prompt box where typing a question is enough to start.
3. Selection-to-chat behavior, similar to "send selected code to chat".
4. Explicit context attachment:
   - highlighted code
   - active file
   - specific file references
   - terminal or git-diff context only when deliberately requested and supported
5. Iterative follow-up questions in one visible transcript.
6. Clear separation between discussion, planning, and agentic/editing modes.
7. Tool or edit actions requiring explicit permission when they become available.

Datacore should not copy Continue blindly. The Datacore difference is that chat-created work must become Runtime-visible task/evidence/workflow state, and Mission Control should explain that work after chat starts it.

## Datacore-native improvements

Datacore Chat should match the familiar IDE-chat entry pattern, then improve it with Datacore-specific workflow features.

| Datacore feature | Chat UX improvement |
| --- | --- |
| Runtime memory | Chat can show "Datacore remembers..." context when memory-backed context is used, instead of making the user repeatedly paste background |
| Task lifecycle | Every non-trivial request can become a trackable task with visible state instead of an opaque chat turn |
| Worker coordination | Chat can show which worker/role is handling or blocked on the request when Runtime has that evidence |
| Timeline and evidence | Responses can link to the evidence trail behind a result, not just the final answer |
| Handoff notes | Chat can surface relevant handoff/context notes for continued work |
| Code change visibility | Chat-created work can link to workspace changes and conflict signals |
| Governance | Future model/tool usage can be auditable through Runtime/Gateway evidence rather than hidden inside the extension |

Milestone 6 does not need to implement every improvement, but it must preserve the product shape:

> Familiar chat entry, Datacore workflow memory and proof behind it.

The MVP should avoid a plain chatbot dead end. If the user asks for work that cannot be answered directly yet, the chat should still create or link a Runtime-visible work item and explain where progress/evidence will appear.

## Product surfaces

| Surface | Role |
| --- | --- |
| Chat | Primary user entry point: ask Datacore to do work, attach context, see request/response status |
| Mission Control dashboard | Transparency surface: status, task, worker, timeline, evidence, code changes |
| Code Changes & Conflicts | Inspection surface: current workspace changes and task linkage |

Do not add more dashboard-first behavior until chat is usable.

## MVP capability model

Milestone 6 has two acceptable runtime modes.

### Mode A — supported chat/conversation contract exists

If a published Runtime HTTP contract exists for chat/conversation, use it through the extension runtime client.

The UI should:

1. send the user message and context through that contract
2. render the returned assistant/worker response
3. preserve returned task/event/conversation ids
4. link those ids to Mission Control surfaces

### Mode B — no supported chat/conversation contract exists

If no published chat/conversation contract exists, do **not** invent one and do **not** call MCP, Coordinator, Gateway, worker supervisors, shell, or backend internals.

Instead implement task-backed chat:

1. User message becomes a Runtime-backed task request using the existing task-create contract.
2. The chat transcript shows the user message plus an assistant status card:
   - request recorded
   - task id
   - current task state when available
   - "response pending in Runtime task workflow" or equivalent honest wording
3. The chat links to Mission Control sections for the selected task.
4. If Runtime is not configured, the chat shows a configuration prompt rather than silently failing.

This still makes chat the front door without pretending a model response exists.

## Request intent model

The chat UI should separate the user's intent from the backend's current capability.

| User intent | MVP behavior |
| --- | --- |
| Ask/explain/discuss | Submit through chat/conversation contract if available; otherwise record a task-backed request honestly |
| Plan/investigate | Defer as a disabled/future Plan mode unless supported Runtime contracts exist |
| Implement/change code | Defer as disabled/future Agent/Edit behavior unless supported contracts and explicit permission UX exist |

Do not silently turn every prompt into an editing workflow. If task-backed fallback is used, label it as a recorded Datacore request, not as an immediate assistant answer.

## Mode model

The chat UI should reserve room for explicit modes even if Milestone 6 implements only one:

| Mode | Milestone 6 status | Meaning |
| --- | --- | --- |
| Chat | Required | Ask, explain, discuss, and create/record Runtime-backed requests |
| Plan | Design placeholder only | Future read-only exploration/planning with Runtime-visible evidence |
| Agent | Design placeholder only | Future tool/edit execution with explicit approval and audit trail |

Do not expose Plan or Agent as working modes until the contracts and permission model exist. If shown, they must be disabled with honest "not available yet" copy.

## Context attachment

Chat may attach:

1. workspace name/path
2. current file path
3. selected line range
4. selection text only if the user explicitly sends it as part of the chat request
5. file references selected through an explicit UI affordance, if implemented
6. git diff or terminal context only as disabled/future affordances unless a safe, explicit, read-only implementation is included

For the first milestone, prefer metadata over full source text. If selected text is included, render and report that choice explicitly. Do not persist large source blobs in extension-local state.

Suggested first-key UX:

1. Enter sends the prompt.
2. A command sends the current selection to chat.
3. A visible context chip shows current file and selected line range.
4. Full selected text is included only through an explicit user action and bounded by implementation limits.

## Transcript model

The transcript is an in-memory VS Code webview model for the first milestone.

Required message kinds:

| Kind | Meaning |
| --- | --- |
| `user` | The user's submitted prompt |
| `assistant-status` | Datacore status response: accepted, blocked, unavailable, or error |
| `task-link` | Task/event/conversation id linked to Mission Control |

Do not implement durable local transcript storage in Milestone 6. Runtime remains the source of truth.

## Runtime boundaries

Allowed:

1. existing health/readiness checks
2. existing task create/list/detail contracts
3. existing search/events reads for task-linked status/evidence
4. a published Runtime chat/conversation contract, if one already exists

Forbidden:

1. direct MCP calls from the extension
2. direct Coordinator, Gateway, worker-supervisor, or shell calls
3. imports from `services/runtime/src`
4. local background worker orchestration
5. hidden polling/timers
6. write controls other than the supported task/chat request create path

## Mission Control linkage

Every chat-created or chat-linked task should be easy to inspect.

Required links/actions:

1. select the linked task in the existing task controller
2. refresh Worker Board / Timeline & Evidence / Code Changes for that task
3. open or focus the existing Datacore view

The dashboard should not be renamed or redesigned in this milestone unless necessary, but user-facing language should treat it as supporting visibility, not the primary UX.

## Memory and workflow context

Milestone 6 should treat Runtime memory and workflow state as Datacore's differentiator, not as dashboard-only data.

Allowed first-step behaviors:

1. When a project is configured, show that Datacore can use project Runtime context.
2. When a task is created, show its lifecycle status and next evidence surface.
3. When task-linked evidence exists, link to it from the transcript.
4. When no memory/evidence is available, say so honestly.

Do not overclaim memory use. If the implementation does not actually query or use memory, the UI and report must say that memory-backed chat context is not implemented yet.

Future design placeholders may include:

1. "Use Datacore memory" context toggle
2. "Find prior similar work" action
3. "Turn this into a task" action for chat-only questions
4. "Show evidence" and "Show worker status" links on assistant/status messages
5. review/rework follow-up actions after task completion

## Non-goals

Do not implement in Milestone 6:

1. full Continue clone behavior
2. inline code completion
3. automatic code edits
4. apply/reject/stage/revert/merge controls
5. local shell execution
6. direct Git CLI calls
7. direct MCP/Coordinator/Gateway calls
8. streaming unless a supported Runtime contract already exists
9. durable local transcript storage
10. multi-conversation history browser
11. marketplace packaging
12. SecretStorage migration
13. working Plan/Agent mode controls
14. automatic terminal/git-diff ingestion

## Definition of done

Milestone 6 is done when:

1. User can open Datacore Chat from the command palette and/or activity bar.
2. User can submit a prompt.
3. Runtime-configured path records the request through a supported Runtime contract.
4. Runtime-unconfigured path is clear and actionable.
5. Chat response includes task/event/conversation ids when available.
6. Chat can focus the existing visibility surface for the linked task.
7. No forbidden backend/control/shell paths are added.
8. A formal implementation report records the actual Runtime mode used.
