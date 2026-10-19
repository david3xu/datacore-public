# Datacore for VS Code — Milestone 2 Implementation Report

- **Milestone:** 2 — Create a Runtime-backed task from the current file/selection and show its status.
- **Date:** 2026-06-24
- **Package:** `packages/vscode-extension/`
- **Author (event-log source):** `claude-desktop-local-20260514`
- **Spec followed:** `docs/product/vscode-extension/instructions/milestone-2-task-status-instructions.md`
- **Status:** Implemented and statically validated. Two definition-of-done items (create-from-file, create-from-selection) require a manual `F5` Extension Development Host check; all other items are verified headlessly.

## 1. Summary

Milestone 2 adds the first useful workflow slice on top of the Milestone 1 status shell: from an open file or a selection, the user creates a Runtime-backed Datacore task (`task_start` via `POST /api/v1/tasks`), and the extension renders that task's Runtime-derived state (`GET /api/v1/tasks`) in the dashboard. Connection status (Milestone 1) is preserved unchanged.

The implementation keeps the Milestone 1 contract-first boundary: all Runtime HTTP calls live in `src/datacore-client.ts`; the UI renders Runtime task views and owns no task truth; no Coordinator/Gateway/worker/shell calls; no imports from `services/runtime/src`. Task paths and response types are declared locally at the client boundary so generated contract types can replace them later.

## 2. Scope and non-goals

**In scope (delivered):** `datacore.project` setting; create-task from current file; create-task from selection; task-status rendering from Runtime data; manual refresh (command + dashboard button); specific, visible error handling.

**Non-goals (honored — not implemented):** worker board, timeline/evidence panel, review/rework commands, task claiming, task completion from the UI, Coordinator controls, Gateway controls, LiteLLM integration, local Runtime start/stop, SecretStorage migration, marketplace packaging, Rust components. Periodic/auto-refresh is also **not** in scope; refresh is manual only (see §10 incident).

## 3. Runtime contracts used

All shapes were read from the canonical contracts before coding; the client mirrors them locally.

| Concern | Canonical source | Fact relied on |
| --- | --- | --- |
| Task path | `packages/runtime-contracts/src/runtime-http-paths.ts` | `RUNTIME_TASKS_PATH = "/api/v1/tasks"` |
| Create request | `services/runtime/contracts/http/task-start-request.json` | `additionalProperties:false`; required `source`/`summary`/`task_id`; `task_type` free string; `phase` enum incl. `implementation`; `context` free object; **no task-id pattern** (only `minLength:1`) |
| Endpoints | `services/runtime/contracts/http/openapi.yaml` (`/api/v1/tasks`) | `POST` → `bearerAuth`, `201` = event envelope, `401`/`403`, `422`; `GET` → `bearerAuth`, query `project`/`status`/`assigned_to`/`task_id`/`task_type`/`limit`, `200` = `{count,project,status_filter,total_tasks,tasks[]}` |
| Error body | `services/runtime/contracts/http/_error.json` | `{ error: { class, message, detail? } }` |
| Create response | `services/runtime/contracts/event-schemas/_envelope.json` | `{ event_id, timestamp, project, source, type, content, context? }` |
| Reference client | `packages/runtime-client/src/{coordinator,coordinator/requests,transport}.ts` | `buildStartTaskRequest` sends **no** forwarded-agent header; `POST` sends `Authorization` + `Content-Type`, `GET` sends `Authorization` only |

Two contract facts that shaped the code and are recorded in the instructions doc's "Implementation notes": (a) there is no server-side task-id regex, so the `VSCODE-YYYYMMDD-HHMMSS-<suffix>` id is safe; (b) the forwarded-agent header is optional and is not used for task create/list.

## 4. Files changed

| File | Change |
| --- | --- |
| `src/datacore-client.ts` | Added `TASKS_PATH` (single declaration) and named protocol constants `TASK_SOURCE`/`TASK_TYPE`/`TASK_PHASE`/`CONTEXT_ORIGIN`/`WORKSPACE_INTENT_KIND`; added types `RuntimeTask`, `ListTasksResponse`, `RuntimeEventEnvelope`, `CreateTaskInput`, `ListTasksInput`; extended `ClientError` with a `validation` variant; added type guards and `extractRuntimeError`; added `createTask()` and `listTasks()`; generalized `fetchJson` (query params, optional body, conditional `Content-Type`). Milestone 1 `probeHealth`/`probeReady` unchanged. |
| `src/status.ts` | Added `datacore.project` (key `SETTING_PROJECT`, exported `FQ_PROJECT`); exported `resolveDatacoreConfig` (reads `project` in every branch; renamed from internal `readConfig`); added `project` to `RuntimeStatus`; handled the new `validation` `ClientError` variant in both probe switches. |
| `src/tasks.ts` (new) | `TaskController`: `generateTaskId`, `STATUS_LABELS`/`statusLabel`, `checkCreateReadiness`, `createTask`, `refresh`, `fetchAndSet`, `describeClientError` (exhaustive; surfaces 422 detail), `toTaskInfo`; `TaskView`/`TaskInfo`/`VscodeTaskContext` types. Holds tracked task id/project in memory; never stores or logs the token. |
| `src/dashboard-webview.ts` | `renderDashboardHtml(status, taskView)` now renders a Project row and a Task section; both the activity-bar view and the panel subscribe to **both** controllers; a single Refresh refreshes both. Strict CSP/nonce/escaping preserved; token never rendered. |
| `src/extension.ts` | Instantiates `StatusController` + `TaskController`; registers the 3 existing commands plus `createTaskFromCurrentFile`, `createTaskFromSelection`, `refreshTasks`; `gatherContext` + summary prompt; config watch refreshes both controllers. |
| `package.json` | Added the 3 commands and the `datacore.project` setting; generalized the timeout description; updated the package description. |
| `README.md` | Rewritten for Milestone 2: task flow, status-label table, settings, commands, validation (incl. `check-docs.sh`), architecture, non-goals. |
| `docs/product/vscode-extension/instructions/milestone-2-task-status-instructions.md` | Appended an "Implementation notes" section with the contract details discovered during the build. |

`design/roadmap.md` and `docs/documentation-map.md` were intentionally **not** changed for the Milestone 2 implementation itself: Milestone 2 scope/sequencing/done-criteria did not change versus the roadmap, and no new *authority* documentation file was added.

## 5. Request and response shapes implemented

**Create (`POST /api/v1/tasks`)** — body assembled in `DatacoreClient.buildTaskBody`, keys limited to those allowed by `task-start-request.json`:

```json
{
  "source": "datacore-vscode",
  "project": "<datacore.project>",
  "summary": "<user-edited>",
  "task_id": "VSCODE-YYYYMMDD-HHMMSS-<suffix>",
  "task_type": "vscode.user_request",
  "phase": "implementation",
  "context": {
    "origin": "vscode-extension",
    "workspace_intent": { "kind": "existing_repo", "workspace_path": "<root>" },
    "vscode": {
      "workspace_name": "<name>",
      "file_path": "<relative path>",
      "selection": { "start_line": <n>, "end_line": <n> }
    }
  }
}
```

No selected source text is sent — only the file path and a line range. Current-file uses the whole-file range (`1`..`lineCount`); selection uses the selected range.

**List (`GET /api/v1/tasks`)** — `?project=<p>&task_id=<id>&status=all`; the tracked task is matched by `task_id` in `tasks[]` and projected to the display via `toTaskInfo`.

**Status label mapping** (`STATUS_LABELS`; raw status always shown alongside): `created`→Queued, `assigned`→Worker picked it up, `in_progress`→Working, `blocked`→Needs attention, `rework`→Needs rework, `completed`→Finished, `failed`→Failed. Unmapped statuses fall back to the raw string.

## 6. Error handling

No silent catches; no success-shaped fallbacks. Each condition produces a specific, visible message:

| Condition | Behavior |
| --- | --- |
| Missing runtime URL | Reuses Milestone 1 not-configured; create commands say to set `datacore.runtimeUrl` and open Settings. |
| Missing `datacore.project` | Create disabled; message points to `datacore.project`; opens Settings. |
| No workspace folder | "Open a workspace folder before creating a Datacore task." |
| No active file | "Open a file before creating a Datacore task." |
| No selection (selection command) | "Select code first, or use Create Task from Current File." |
| `401`/`403` | Unauthorized; message points to `datacore.runtimeToken`. |
| `422` | Surfaces the Runtime `error.message` and, when present, a truncated `error.detail`. |
| Timeout / network | Treated as unreachable with the failing path and timeout in the message. |
| Created but not yet in listing | Shown as tracking with a "created but not visible yet — Refresh to retry" message. |

## 7. Definition-of-done compliance

| # | Criterion | Status | Evidence |
| --- | --- | --- | --- |
| 1 | `datacore.project` exists and is required for writes | Done | `package.json` setting; `checkCreateReadiness` blocks when empty |
| 2 | Create a task from current file context | Implemented; needs `F5` | `createTaskFromCurrentFile` → `gatherContext("file")` → `createTask` |
| 3 | Create a task from a selected line range | Implemented; needs `F5` | `createTaskFromSelection` → `gatherContext("selection")` |
| 4 | Created tasks use `POST /api/v1/tasks` | Done | `DatacoreClient.createTask` |
| 5 | Status uses `GET /api/v1/tasks?project=...&task_id=...&status=all` | Done | `DatacoreClient.listTasks` + `TaskController.fetchAndSet` |
| 6 | Rendering uses Runtime response data, not local-only state | Done | `toTaskInfo` maps the `GET` result; no local status machine |
| 7 | Token never logged or displayed | Done | token only builds the `Authorization` header; dashboard shows "Configured"/"Not set"; grep confirms |
| 8 | TypeScript check passes | Done | `bun run check` → exit 0 |
| 9 | Docs guard passes if docs changed | Done | `./scripts/check-docs.sh` → `check-docs: OK` |
| 10 | No generated files staged | Done | `out/`, `node_modules/`, `.DS_Store` git-ignored; package is untracked |

Items 2 and 3 compile and are wired end-to-end but cannot be confirmed headlessly because they require the rendered VS Code UI and live command invocation. They are the only open verification items.

## 8. Validation performed

| Check | Command | Result |
| --- | --- | --- |
| TypeScript strict | `cd packages/vscode-extension && bun run check` | PASS (exit 0) |
| Compile/emit | `bun run compile` | PASS (exit 0) |
| Docs guard | `./scripts/check-docs.sh` | `check-docs: OK` (exit 0) |
| No magic strings | `grep -rE "43123\|localhost\|127.0.0.1\|http(s)?://" src` | none |
| Single path declaration | `grep -rn "/api/v1/tasks" src` | one declaration (`TASKS_PATH`); rest are comments |
| Token hygiene | `grep -rn "token" src` | only settings read, options field, and `Authorization` header build |
| No auto-refresh residue (post-incident) | `grep -rE "setInterval\|startAutoRefresh\|scheduleRefresh\|refreshBackoffMs\|2000\|15000\|1.25" src` | none |

## 9. Judgment calls and deviations

1. **Local path/type declaration over importing `@datacore/runtime-contracts`.** The spec says to isolate task paths/types so generated types can replace them later; the contracts package is Bun/source-oriented and Milestone 1 deliberately avoided workspace-package imports under the extension's Node/CommonJS build. `/api/v1/tasks` is declared once in the client with a comment citing `RUNTIME_TASKS_PATH`.
2. **Current-file line range.** The current-file command sends the whole-file range (`start_line:1`, `end_line:lineCount`) for `context.vscode.selection`, giving a uniform context shape with the selection command. Recorded in the instructions doc.
3. **Protocol values as named constants.** `source`/`task_type`/`phase`/`origin`/`workspace_intent.kind` are fixed by the request contract for this extension; they are named constants declared once in `datacore-client.ts`, not inline literals, to satisfy the no-magic-strings rule while staying auditable.
4. **One config resolver.** `resolveDatacoreConfig` in `status.ts` is the single source for URL/token/timeout/project; both `StatusController` and `TaskController` use it (no duplicate parsing).
5. **Single Refresh refreshes both sections.** The dashboard has one Refresh button that refreshes connection and task state; `Datacore: Refresh Tasks` refreshes the task only.
6. **Tracked task is in-memory for the session.** Not persisted across reloads; persistence was out of scope and avoided to keep the slice thin (noted as a follow-up).

## 10. Incident: Coordinator auto-dispatch edited the working tree

While recording the developer work-tracking task, a real side effect occurred and was remediated.

**What happened.** Logging `task_start` for `VSCODE-M2-TASK-STATUS` (phase `implementation`, with no `decision_ref`/`depends_on`/`parent_task_id`) caused the live Coordinator to treat it as runnable. It claimed and dispatched the task to executor `codex@azure-gpt-5.4`. That worker wrote unrequested code into `packages/vscode-extension/src/tasks.ts` — an auto-refresh polling loop (`startAutoRefresh`/`stopAutoRefresh`/`scheduleRefresh`/`autoRefreshTick` plus `refreshTimer`/`refreshBackoffMs`/`isRefreshing` fields) with hardcoded values `2000` (initial), `15000` (cap), and `1.25` (backoff factor). A separate earlier dispatch to `codex-azure-gpt-5.4-nano` failed a lifecycle gate (`PATCH /api/v1/tasks/...` → `422`: "Implementation tasks cannot become runnable until they link to prior design or decision work") and the task was briefly `blocked`.

**Why it was rejected.** The injected polling is out of Milestone 2 scope (refresh is manual) and the hardcoded `2000`/`15000`/`1.25` values violate the repository rule against hardcoded defaults and magic values.

**Remediation.** `src/tasks.ts` was restored to the reviewed version (manual refresh only; no timers). Re-validated after the revert: `bun run check` → PASS, `./scripts/check-docs.sh` → OK, and a grep confirmed no polling/magic-number residue remains. File mtimes confirm only `tasks.ts` was touched by the worker; the other four source files, `package.json`, `README.md`, and the instructions doc retain their authored content. The tracking task was then closed as `completed` by `claude-desktop-local-20260514`.

**Governance lesson (recorded in the event log).** A bare `implementation`-phase task with no link to prior design/decision work is auto-dispatched by the Coordinator to a worker. Developer work-tracking tasks should either link prior design/decision evidence or avoid the `implementation` phase, to prevent unintended dispatch and working-tree edits.

## 11. Manual verification remaining (`F5`)

From `packages/vscode-extension/`, launch the Extension Development Host (`F5`) and confirm:

1. With no Runtime configured, the connection section shows a clean disconnected/not-configured state.
2. With a Runtime running, the connection shows Connected and the configured project appears.
3. Set `datacore.project`; create a task from the current file; confirm it appears in the Task section from Runtime data.
4. Create a task from a selection; confirm the line range is correct.
5. Use Refresh / `Datacore: Refresh Tasks` and confirm the task state is re-read from the Runtime.

## 12. Event-log references (project `datacore-platform`)

| Event | Type | Source | event_id |
| --- | --- | --- | --- |
| Open tracking task | `task_start` | `claude-desktop-local-20260514` | `019ef7c2-9978-7610-bf93-0e02b6c58df8` |
| Close tracking task | `task_complete` | `claude-desktop-local-20260514` | `019ef7ca-e1e5-70cc-bf92-f40a8f61355f` |
| Governance note (incident) | `note` | `claude-desktop-local-20260514` | `019ef7d0-0677-7528-85d3-5efad16fafa4` |
| Worker self-report (reverted work) | `task_complete` | `codex@azure-gpt-5.4` | `019ef7c5-3673-703f-a0d8-9c55885784ce` |

The worker self-report event remains in the immutable log; its described change (auto-refresh polling) was reverted and is not present in the delivered code.
