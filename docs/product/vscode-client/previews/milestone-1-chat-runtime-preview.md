# Datacore VS Code Client Milestone 1 Chat Runtime Preview

Last updated: 2026-06-24

## Purpose

This is the design-stage preview prototype for Milestone 1. It is written for a developer who knows nothing about Datacore.

Milestone 1 must make the existing chat shell show Runtime connection truth. It must not turn the client into a dashboard.

## Product context for a fresh developer

Datacore has three important ideas for this milestone:

1. **Chat is the VS Code entry point.** The user should ask Datacore from a chat panel, not navigate a dashboard.
2. **Runtime is the source of truth.** Runtime stores memory, tasks, lifecycle state, and audit events. The VS Code client only talks to published Runtime contracts.
3. **No live chat contract exists yet.** The UI must not fake an assistant answer. If Runtime can only accept a task-backed request, say that clearly.

## Preview layout

The Milestone 1 view remains one chat panel:

```text
+--------------------------------------------------+
| Datacore Chat                                    |
| Runtime: <status>   Project: <project/status>    |
| Identity: <token/auth status>                    |
+--------------------------------------------------+
| Context                                          |
| [workspace] [active file] [selection metadata]   |
+--------------------------------------------------+
| Transcript                                       |
|                                                  |
| User: <prompt>                                   |
| Datacore status: <connection/task/no-chat state> |
|                                                  |
+--------------------------------------------------+
| Ask Datacore...                            Send  |
+--------------------------------------------------+
```

No second panel, board, dashboard, or Mission Control navigation appears.

## State previews

### 1. Runtime not configured

```text
Runtime: Not configured
Identity: No token configured

Datacore status:
Set datacore.runtimeUrl to connect this chat to Runtime.
```

### 2. Runtime disconnected

```text
Runtime: Disconnected
Identity: Token configured

Datacore status:
Could not reach Runtime at http://localhost:43123. Check that Datacore is running.
```

### 3. Runtime ready

```text
Runtime: Ready
Identity: Token configured

Datacore status:
Runtime is ready. Live assistant chat is not available yet.
```

### 4. Unauthorized token

```text
Runtime: Ready
Identity: Unauthorized

Datacore status:
Runtime rejected the configured token. Update datacore.runtimeToken before creating Runtime-backed requests.
```

### 5. No chat contract available

```text
User:
Help me understand this repository.

Datacore status:
Runtime is reachable, but this product version does not expose a chat response contract yet.
```

### 6. Task/request created fallback

```text
User:
Help me understand this repository.

Datacore status:
Created Runtime request task dc-vscode-20260624-001.
Track it in Runtime as task_id=dc-vscode-20260624-001.
```

The task-created state is not an assistant answer. It is only confirmation that Runtime-visible work was created.

## Exclusion checklist

This preview intentionally excludes:

1. Mission Control
2. dashboard
3. task board
4. worker board
5. timeline/evidence panel
6. code-change UI
7. Plan/Agent mode selector
8. apply/reject/edit controls
9. direct MCP/Coordinator/Gateway status

## Acceptance rule

Implementation may start only after this preview is accepted as the Milestone 1 UI direction. Any implementation that adds dashboard-style navigation or visibility boards fails the preview gate.
