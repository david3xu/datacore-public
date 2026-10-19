# Datacore for VS Code — Milestone 5.5 Implementation Report

- **Milestone:** 5.5 — read-only code-change visibility (Code Changes & Conflicts).
- **Date:** 2026-06-24
- **Package:** `packages/vscode-extension/`
- **Author (event-log source):** `claude-desktop-local-20260514`
- **Spec followed:** `docs/product/vscode-extension/instructions/milestone-5.5-code-change-visibility-instructions.md`
- **Design basis:** `docs/product/vscode-extension/design/change-visibility-and-conflicts.md`
- **Status:** Complete and statically validated. One definition-of-done item (manual `F5` visual confirmation) is open and must be run by a human with a live Runtime + a VS Code Extension Development Host; all other items are verified headlessly.

## 1. Summary of the implemented code-change visibility

Milestone 5.5 adds a new **read-only** dashboard section, **Code Changes &
Conflicts**, at position 7 (after Timeline & Evidence, before Actions). It
shows three things, each honestly bounded by what the available data
supports:

1. **Workspace Git changes** — the current index / working-tree / merge
   changes of every open repository, read through the built-in VS Code Git
   extension API (never `git` via shell). Each change shows its
   repository-relative path, a human change-kind label, the repository folder
   name, and a link status.
2. **Task-linked evidence** — for the selected task, structured changed-file
   paths extracted from the existing `GET /api/v1/search` (`retrieval=events`)
   results via each event's `context.artifact_paths`. When the Runtime reports
   no structured changed-file evidence, the section says so verbatim:
   "Task-linked code-change evidence: not reported by Runtime for <task>."
3. **Conflict signals** — a read-only summary that reports only what the data
   supports. Base revision and changed ranges are not in the Runtime contract,
   so they are reported as not available rather than guessed.

Each workspace change is classified as **task-linked**, **possibly-related**
(always labelled unverified), **unlinked**, or **unknown**. The UI never
implies that an unlinked workspace change was produced by a Datacore worker.
An optional **Open Diff** action opens a read-only `HEAD`↔working-tree diff
through `vscode.diff` + the Git API's `git:`-scheme URI; it never applies,
stages, reverts, discards, checks out, or writes.

No apply/reject/write/lifecycle/worker-control behavior was added, no shell
or Git-CLI execution was added, no new Runtime read or write API was added,
and no polling/timers were added. Existing Milestone 2–5.1 behavior is
unchanged.

## 2. Files changed

**New (4 files, 741 lines):**

| File | Lines | Purpose |
| --- | --- | --- |
| `src/workspace/types.ts` | 97 | Minimal structural mirror of the built-in `vscode.git` API (read-only subset) + `GIT_STATUS` codes + the normalized `WorkspaceChange` / `GitReadResult` / `OpenDiffResult` boundary types. |
| `src/workspace/git.ts` | 126 | The read-only workspace Git boundary: `readWorkspaceGitState()` and `openReadonlyDiff()`. Uses the Git extension API + `vscode.diff`; no child_process/exec/spawn; no writes. |
| `src/controllers/code-changes-controller.ts` | 410 | `CodeChangesController`: assembles the view-model — reads workspace Git state, fetches selected-task evidence via the existing `getEventSearch`, classifies link status, computes conflict signals, exposes `refresh`/`selectTask`/`clear`/`openDiff`. |
| `src/webview/sections/code-changes.ts` | 108 | The section renderer. Renders paths/labels/counts only (never full source), all values HTML-escaped, with a read-only Open Diff button per change. |

**Changed (8 files):**

| File | Before → after | Change |
| --- | --- | --- |
| `src/shared/labels.ts` | 94 → 145 | Added `linkStatusLabel` (Datacore link taxonomy) and `changeKindLabel` (the `vscode.git` Status enum → human kind). |
| `src/webview/messages.ts` | 84 → 95 | Added the read-only `openDiff` inbound message + `codeChanges` dispatch; `select` now also calls `codeChanges.selectTask`. |
| `src/webview/dashboard.ts` | 208 → 232 | Threaded the `CodeChangesController`/`CodeChangesView` through `renderDashboardHtml`, `setWebviewHtml`, and both providers; inserted the section at position 7; wired `data-open-diff` buttons to post `openDiff`. |
| `src/commands/refresh.ts` | 22 → 28 | `reloadAll` now also refreshes code changes for the selected task. |
| `src/commands/create-task.ts` | 131 → 137 | `runCreateTask` now also refreshes code changes after a task is created. |
| `src/extension.ts` | 104 → 110 | Instantiate `CodeChangesController` (disposed via subscriptions); thread it through the provider, panel, create, and reload flows; register the `datacore.showCodeChanges` command. |
| `package.json` | 10 → 11 commands | Added the `datacore.showCodeChanges` command contribution ("Show Code Changes", category "Datacore"). No settings or activation-event changes. |
| `README.md` | 288 → 328 | Documented the new section, command, link-status/conflict behavior, architecture (`src/workspace/`), and limitations. |

No file exceeds 600 lines; the largest module is `controllers/timeline-controller.ts` (423), unchanged by this milestone.

## 3. Runtime data sources used

Runtime stays the source of truth for task id, project, worker identity,
lifecycle/evidence/review state, and the audit trail. This milestone consumes
**only existing read endpoints** through the shared `DatacoreClient`; it adds
no Runtime read or write API.

| Source | How it is used |
| --- | --- |
| `GET /api/v1/search` (`retrieval=events`, scoped by `task_id`) | The single Runtime read for code evidence. `CodeChangesController.fetchEvidence` calls the existing `DatacoreClient.getEventSearch({ project, taskId, query: taskId, limit })`. Structured changed-file paths are taken from each result's `context.artifact_paths`; event `content` + `snippet` provide the weak/unstructured text used only for `possibly-related`. |

The instruction also permits the Timeline view-model and
`GET /api/v1/task-team-state` evidence fields as sources. This implementation
uses the search read only, fetched independently by the controller (a small
duplicate read, consistent with the Milestone 5 team-state double-read
trade-off) so the controller stays self-contained and does not couple to the
timeline or worker-board controllers. No new endpoint was introduced;
`/api/v1/events` remains documented-but-unwired (no `task_id` filter).

## 4. Git/workspace data sources used

Git/workspace state stays the source of truth for actual file content, the
set of current modified/added/deleted files, repository status, and diffs.

| Source | How it is used |
| --- | --- |
| `vscode.extensions.getExtension("vscode.git")` → `getAPI(1)` | Resolved (and activated if needed) in `workspace/git.ts`. If absent, not enabled, or the API throws, the section shows "Git state unavailable" with the reason. |
| `api.repositories` → `repo.rootUri`, `repo.state.indexChanges` / `workingTreeChanges` / `mergeChanges` | Read to build the `WorkspaceChange[]`: repository-relative path (forward-slashed), absolute fsPath, raw `Status` code, and source group. If there are no repositories, the section shows "No Git repository detected". |
| `api.toGitUri(fileUri, "HEAD")` + `vscode.commands.executeCommand("vscode.diff", base, file, title)` | `openReadonlyDiff()` opens a read-only `HEAD`↔working-tree diff. The left side is a read-only `git:`-scheme URI. Nothing is staged, reverted, discarded, checked out, applied, or written. |

No `git` binary is invoked. There is no `child_process`, `exec`, `spawn`,
`execSync`, or `spawnSync` in extension code (see §11).

## 5. Request/response and API shapes consumed

**Runtime search (existing).** `DatacoreClient.getEventSearch` issues
`GET /api/v1/search?q=<taskId>&project=<project>&retrieval=events&task_id=<taskId>&limit=50`.
The controller reads, per result, the existing `SearchEventResult` fields:

- `context?: Record<string, unknown>` — the controller reads
  `context.artifact_paths` when it is an array of non-empty strings; these are
  the **structured** task-linked file paths. `artifact_paths` is an allowed
  top-level context key in the Runtime event schema, so this is structured,
  not scraped.
- `content: string` and `snippet: string` — concatenated and lower-cased into
  the **unstructured** text used only to mark `possibly-related`.

No other search fields are interpreted for linking. The `read_model` wrapper
is not typed; raw enum-like fields elsewhere remain `string`.

**VS Code Git API (existing, structural mirror in `workspace/types.ts`).**
Read-only subset consumed: `GitExtension { enabled; getAPI(1) }`;
`API { repositories; toGitUri(uri, ref) }`;
`Repository { rootUri; state }`;
`RepositoryState { workingTreeChanges; indexChanges; mergeChanges }`;
`Change { uri; originalUri; renameUri?; status }`. The `Status` enum is
mirrored as the `GIT_STATUS` const (codes 0–18) and mapped to a human label
by `changeKindLabel`.

**Webview messages.** One new inbound message: `{ type: "openDiff"; changeId: string }`.
`changeId` is an opaque, controller-assigned id (e.g. `change-0`) that is unique per render even across multi-root repositories sharing a repo-relative path; the handler
resolves it back to the listed change and opens a read-only diff. No outbound
message shape changed.

## 6. Link-status model

Each workspace change is classified relative to the **selected task**:

| Status | When assigned | UI label |
| --- | --- | --- |
| `task-linked` | A structured evidence path (`context.artifact_paths`) corresponds to the change path: normalized (forward-slashed, lower-cased, leading `./` and `/` stripped) and equal, or one path ends with `"/" + other`. | "Task-linked" |
| `possibly-related` | No structured match, but the change's basename (with an extension, length ≥ 4) appears in the task's unstructured event text. Always shown as unverified. | "Possibly related (unverified)" |
| `unlinked` | Evidence was determinable (a task is selected, Runtime is configured, the search succeeded — whether or not it reported structured paths) and nothing matched. | "Unlinked" |
| `unknown` | Link is not determinable: no task selected, Runtime not configured/invalid, no project, or the evidence fetch errored. | "Unknown" |

`evidenceState` records why evidence is or is not present:
`not-selected` (no task), `not-configured` (Runtime URL/project unset or
config invalid), `not-reported` (search succeeded, zero structured paths —
the verbatim "not reported by Runtime" message), `reported` (≥ 1 structured
path), or `error` (search failed; the client error is surfaced). Workspace
changes are read and shown **independently of Runtime configuration**, so
they remain visible (with `unknown` link status) even when the Runtime is not
configured. An unlinked change is never presented as worker output.

## 7. Conflict-signal model

The conflict summary is read-only and reports only what the available data
supports. Two standing honest notes are always shown:

- **Base revision:** "not reported by Runtime; stale-base and rebase risk
  cannot be evaluated." (The Runtime contract carries no base-revision field.)
- **Range-level conflict detection:** "not available; Runtime evidence does
  not report changed ranges."

Beyond the notes, the controller emits signal rows only where data supports
them:

| Signal | Condition |
| --- | --- |
| `insufficient-metadata` | Emitted when no task is selected, when Runtime evidence is unavailable (not-configured/error), or when the search reported no structured changed-file evidence (not-reported). The detail states which case applies. |
| `task-file-also-unlinked-change` | When the task **does** report structured evidence: a file the task references whose basename also appears as a workspace change that did **not** structurally link (classified `possibly-related` or `unlinked`). This is the one data-supported overlap signal. |

The cross-task / same-file-in-multiple-task-groups conflict from the design
doc is **not** evaluated: only the selected task's evidence is in view this
milestone, which the conflict message states explicitly. No conflict-safety
claim is made; the section never says changes are safe to apply.

## 8. UI behavior and section order

Dashboard order is now eight sections:

1. Connection
2. Project
3. Task List
4. Task Detail
5. Worker Board
6. Timeline & Evidence
7. **Code Changes & Conflicts**
8. Actions

The new section renders three sub-blocks — **Workspace changes** (a message
line plus one card per change: path, change-kind label, repo folder · group,
an optional link-detail line, and an Open Diff button), **Task-linked
evidence** (a message line; the structured evidence paths as cards when
reported; an error callout when the fetch failed), and **Conflict signals**
(a message line, any signal rows, then the base-revision and range notes) —
followed by a "Last checked" row. It shows file paths, labels, and counts
only; never full source text. Every dynamic value is HTML-escaped and the
strict CSP / per-render nonce are unchanged. Both surfaces (activity-bar view
and editor panel) use the single `renderDashboardHtml`. Selecting a task in
the Task List now also reclassifies code changes; Refresh and task creation
also reload them. There is no polling or auto-refresh. Clicking Open Diff
posts the read-only `openDiff` message; if the change is no longer listed or
the diff cannot be opened, a warning is shown.

## 9. Command and settings changes

**Commands:** one added — `datacore.showCodeChanges` ("Show Code Changes",
category "Datacore"): focuses the activity-bar view and reloads workspace
changes + the selected task's link status. Total commands: 10 → 11. The
existing ten command ids and behaviors are unchanged.

**Settings:** none added, removed, or renamed (`datacore.runtimeUrl`,
`datacore.runtimeToken`, `datacore.requestTimeoutMs`, `datacore.project`).

**Activation events / manifest:** `activationEvents` is unchanged
(`onView:datacore.statusView`); `main` is unchanged (`./out/extension.js`);
the view id is unchanged (`datacore.statusView`).

## 10. Validation command results

Run from `packages/vscode-extension/` unless noted:

| Check | Command | Result |
| --- | --- | --- |
| TypeScript strict | `bun run check` (`tsc --noEmit`) | PASS (exit 0) |
| Compile/emit | `bun run compile` (`tsc -p ./`) from a clean `out/` | PASS (exit 0) |
| Docs guard | `./scripts/check-docs.sh` (repo root) | `check-docs: OK` (exit 0) |
| Command count | `package.json` `contributes.commands` | 11 (was 10) |

**Emitted JavaScript.** `find out -type f -name '*.js' | sort` returns 31
files mirroring `src/` (was 27 before this milestone; +4 for the new
`out/workspace/types.js`, `out/workspace/git.js`,
`out/controllers/code-changes-controller.js`,
`out/webview/sections/code-changes.js`). `out/extension.js` (the manifest
`main`) is present. `out/` was regenerated from empty (`rm -rf out && bun run
compile`) and was not hand-edited.

**Source tree.** `find src -maxdepth 3 -type f | sort` → 31 `.ts` files. Git
logic lives only in `src/workspace/`; Runtime HTTP lives only in
`src/runtime/` (the controller calls the shared client, it does not issue HTTP
itself); `src/webview/` makes no Runtime calls.

**Line counts (no file over ~600).** Largest modules:
`controllers/timeline-controller.ts` (423), `controllers/task-controller.ts`
(420), `controllers/worker-board-controller.ts` (417), `runtime/client.ts`
(414), `controllers/code-changes-controller.ts` (410). New files:
`workspace/types.ts` (97), `webview/sections/code-changes.ts` (108),
`workspace/git.ts` (126).

## 11. Audit grep results

All five instruction greps were run over `packages/vscode-extension/src`.

**Grep 1 — polling/timer/backoff**
`grep -rnE "setInterval|startAutoRefresh|scheduleRefresh|refreshBackoffMs|2000|15000|1.25" src` → **no matches.** No timers/backoff were added; the only `setTimeout` in the package remains the Milestone 1 fetch-abort timer in `runtime/client.ts` (not matched by this grep).

**Grep 2 — backend-internal imports**
`grep -rn "services/runtime/src" src` → **one match**, a comment in `runtime/client.ts`; not an import. The new `workspace/` and code-changes code import nothing from `services/runtime/src`.

**Grep 3 — Runtime paths**
`grep -rnE "/api/v1/(tasks|task-team-state|worker-sessions|search|events)" src` → the four path **constants** are declared once each in `runtime/endpoints.ts` (`TASKS_PATH`, `TASK_TEAM_STATE_PATH`, `WORKER_SESSIONS_PATH`, `SEARCH_PATH`); all other hits are doc comments (in `runtime/*`, `shared/labels.ts`, and three controllers — including the `code-changes-controller.ts` header comment naming `GET /api/v1/search`). There is **no `"/api/v1/events"` string** in the source. The new code adds no path literal (the controller calls `getEventSearch`).

**Grep 4 — worker-control / lifecycle-write / shell residue**
`grep -rnE "child_process|exec\(|spawn\(|execSync|spawnSync|wake_worker|claim|release|resume|review|rework|approve|complete|close" src` → **benign matches only**:

| Category | Examples | Why safe |
| --- | --- | --- |
| New non-goals comment | `workspace/git.ts:4` ("never uses child_process/exec/spawn, and never stages,") | comment stating the prohibition |
| Lease/session fields | `claimant_agent_id`, `claimed_at`, `resume_supported` (runtime/types.ts, guards.ts, worker-board-controller.ts) | read-only fields rendered as-is |
| Status / event labels | `rework`, `completed`, `closed`, `task_complete`, `task_review_verdict` (shared/labels.ts) | label vocabulary; raw value preserved |
| Review-verdict rendering | `reviewVerdict`/`reviewSource`/… and "Latest review" (timeline-controller.ts, worker-board-controller.ts, sections) | read-only evidence display |
| `preview` substring | `preview` / `row.preview` (timeline-controller.ts, timeline-evidence.ts) | "preview" contains "review" |
| Comments | "completes …" (errors.ts); "starts, stops, claims, releases, wakes, or resumes" (worker-board-controller.ts); "worker-control, review/rework write" (messages.ts) | non-goals comments |

`exec\(` did **not** match `vscode.commands.executeCommand(` (no `exec(` substring). **Hard check:** `grep -rnE "child_process|require\(['\"]child_process|\.exec\(|\.spawn\(|execSync|spawnSync|wake_worker" src` returns **only** the `workspace/git.ts:4` comment — no actual shell/process execution and no `wake_worker` call exists.

**Grep 5 — apply/reject/stage/revert/discard/checkout/merge/worktree/auto**
`grep -rnE "apply|reject|stage|unstage|revert|discard|checkout|merge|worktree|auto.?apply|auto.?merge" src` → **benign matches only**:

| Category | Examples | Why safe |
| --- | --- | --- |
| Read-only Git merge group | `mergeChanges` (workspace/types.ts, workspace/git.ts), `GitChangeGroup = … "merge"` | the Git API's read-only merge-conflict change group; only read, never resolved |
| `(staged)` change-kind labels | `shared/labels.ts:122–126` ("Modified (staged)", …) | display labels for git's index/staged change kinds; no staging behavior |
| Token-`rejected` text | runtime/errors.ts, runtime/client.ts (×5), status-controller.ts (×2), endpoints.ts comment | bearer-token rejection messages |
| Non-goals comments | workspace/git.ts (×2), webview/sections/code-changes.ts, webview/messages.ts, code-changes-controller.ts | comments stating apply/reject/stage/revert/merge are not implemented |

No apply/reject/stage/unstage/revert/discard/checkout/worktree/auto-apply/
auto-merge **behavior** exists. The only `merge` usage reads
`repo.state.mergeChanges`; the only `stage` usages are the `(staged)` labels;
the only `reject` usages are token-rejection text. The Open Diff path uses
`vscode.diff` only (no apply/stage/revert).

## 12. Manual `F5` status

**Pending — to be run by a human with a live Runtime + a VS Code Extension
Development Host.** No VS Code UI renders in this headless environment, and
the workspace Git API and `vscode.diff` cannot be exercised without a running
editor. The TypeScript check, compile, docs guard, and audit greps all pass.
Run the checklist from the instruction doc:

1. Launch the Extension Development Host from `packages/vscode-extension/`.
2. Confirm all existing sections still render in order.
3. Confirm Code Changes & Conflicts appears after Timeline & Evidence and
   before Actions.
4. Confirm task list/detail, Worker Board, and Timeline & Evidence still work.
5. Confirm current Git workspace changes are visible when a repository has
   modifications.
6. Confirm no-repository and Git-unavailable states show their messages.
7. Confirm selected-task link status is honest (`task-linked`,
   `possibly-related`, `unlinked`, `unknown`).
8. Confirm conflict signals do not overclaim when base/range data is missing.
9. Confirm Open Diff opens a read-only diff only.
10. Confirm no token is shown.
11. Confirm there are no apply/reject/stage/revert/discard/checkout/merge
    controls.
12. Confirm there is no auto-refresh behavior.

The Milestone 3/4/5/5.1 `F5` checks remain in the same pending state for the
same reason (no live Runtime UI in this environment).

## 13. Limitations and data gaps

1. **No base revision.** The Runtime contract carries no base-revision field,
   so stale-base / rebase-risk detection is impossible and is reported as "not
   reported" rather than guessed.
2. **No changed ranges.** Runtime evidence does not report changed line
   ranges, so same-line/same-range conflict detection is unavailable and is
   stated as such.
3. **Single task in view.** Only the selected task's evidence is fetched, so
   cross-task / same-file-in-multiple-task-groups conflicts are not evaluated;
   the conflict message says so. Multi-task change-set overlap is a future
   slice.
4. **Structured evidence depends on `artifact_paths`.** Task-linked
   classification is only as good as the `context.artifact_paths` events carry.
   When events omit it, the common, honest outcome is "not reported by Runtime
   for this task" and changes are `unlinked`, not falsely attributed.
5. **`possibly-related` is a labelled heuristic.** It is a basename-in-event-
   text match (basename with an extension, length ≥ 4). It can over- or
   under-match and is always shown as unverified; it never upgrades to
   task-linked.
6. **Path matching is structural, not content-based.** Linking compares
   normalized repo-relative paths (equality or suffix). A genuinely renamed or
   relocated file may not match.
7. **Duplicate evidence read.** The controller fetches `getEventSearch`
   independently of the timeline controller (a small duplicate read), chosen
   to keep the controller self-contained; a future change could share one
   fetch.
8. **Manual `F5` not yet run** (§12): the Git API, `vscode.diff`, and the
   rendered section need a live Extension Development Host to confirm visually.
9. **Token** still lives in Settings in plain text; SecretStorage remains a
   planned follow-up. The code-change view, like the other views, is held in
   memory for the session and not persisted across reloads.

## 14. Features intentionally not implemented

Per the Milestone 5.5 non-goals (all 18) — none were implemented:

1. apply change set
2. apply file
3. reject change set
4. reject file
5. stage/unstage/revert/discard/checkout
6. auto-apply
7. auto-merge
8. conflict resolver UI
9. branch or worktree orchestration
10. patch storage format
11. local shell execution
12. direct `git` CLI calls from extension code
13. direct Coordinator/Gateway/worker-supervisor/MCP calls
14. worker start/stop/claim/release/wake/resume controls
15. review/rework/approve/complete/block/close write controls
16. imports from `services/runtime/src`
17. background polling, timers, or auto-refresh loops
18. new Runtime write APIs

The only write-capable-looking surface, **Open Diff**, is read-only: it opens
a `vscode.diff` editor against a read-only `git:`-scheme `HEAD` URI and never
stages, reverts, discards, applies, or writes.

Every claim in this report is cross-checkable against the source tree under
`packages/vscode-extension/src/`, the package manifest, the docs under
`docs/product/vscode-extension/`, the validation output in §10, the grep
results in §11, or the Runtime event log (§15).

## 15. Runtime event used for tracking

Milestone 5.5 work was recorded with a single **`note`** event — deliberately
**not** a `task_start`, so the Coordinator does not treat developer work as
runnable (the Milestone 2 incident, where a bare `phase=implementation`
`task_start` was auto-dispatched and a worker edited the working tree). No
task was created for this milestone.

| Event | Type | Source | event_id |
| --- | --- | --- | --- |
| Milestone 5.5 implementation/handoff record | `note` | `claude-desktop-local-20260514` | `019ef941-0f16-74b7-873d-dd8cd1a56168` |

This report is an audit/evidence artifact and is intentionally **not**
registered in `docs/documentation-map.md` (it is not an active authority doc),
consistent with the Milestone 5 / 5.1 reports.

## 16. Rework — Open Diff change-id uniqueness (multi-root)

**Audit finding (blocking).** The original `CodeChangesController` assigned
each change row `id = \`${group}::${path}\``. In a multi-root workspace, two
repositories can share the same repo-relative path (e.g. both have
`src/index.ts`), so two changes could collide on `working::src/index.ts`. Both
Open Diff buttons would post the same `changeId`, and `openDiff()` resolves by
`find(... id === changeId)`, so it would open the **first** matching row —
possibly the wrong repository's file.

**Fix.** Change ids are now **opaque, controller-assigned, and unique per
render**: the load loop assigns `\`change-${index}\`` (`change-0`,
`change-1`, …) as it builds the rows, so uniqueness no longer depends on the
path. The absolute `fsPath` remains in controller/view-model state and is used
only for dispatch in `openDiff()`; it is still never rendered as text (the
section renders the repo-relative `path`, the change-kind label, the repo
folder name, the group, the link label/detail, and `data-open-diff` — never
`fsPath`). No webview message shape changed (`{ type: "openDiff"; changeId:
string }`); only the id's value scheme changed. §5 above is updated to match.

Concretely:

- `load()` now iterates with `gitResult.changes.forEach((change, index) => …)`
  and passes `index` to `classify`.
- `classify(change, index, evidence, linkDeterminable)` sets `id: \`change-${index}\``.
- The `CodeChangeRow.id` doc comment now states the id is opaque and unique
  per render and that `fsPath` is never rendered.

This is contained to `src/controllers/code-changes-controller.ts`; no other
file changed. The diff opened is still the read-only `HEAD`↔working-tree
`vscode.diff`; nothing is applied, staged, reverted, or written.

**Re-validation (rework):**

| Check | Command | Result |
| --- | --- | --- |
| TypeScript strict | `bun run check` (`tsc --noEmit`) | PASS (exit 0) |
| Compile/emit | `rm -rf out && bun run compile` (`tsc -p ./`) | PASS (exit 0); 31 nested JS incl `out/controllers/code-changes-controller.js` |
| Docs guard | `./scripts/check-docs.sh` | `check-docs: OK` (exit 0) |

**Audit greps (rework, over `packages/vscode-extension/src`):** unchanged from
§11 — the fix added no forbidden pattern.

- Grep 1 (polling/timer/backoff): no matches.
- Grep 2 (`services/runtime/src`): one comment in `runtime/client.ts`; not an import.
- Grep 3 (`/api/v1/*`): the four path constants in `runtime/endpoints.ts` only; no `/api/v1/events` string.
- Grep 4 hard check (`child_process|require\(['"]child_process|\.exec\(|\.spawn\(|execSync|spawnSync|wake_worker`): matches **only** the `workspace/git.ts:4` non-goals comment — no shell/process execution.
- Grep 5 (`apply|reject|stage|…|merge|…`): unchanged benign set (read-only `mergeChanges`, `(staged)` labels, token-`rejected` text, non-goals comments — including the `code-changes-controller.ts:5` comment). No apply/reject/stage/revert/merge behavior; the rework added none.

**Manual `F5`:** still pending (§12) — no live VS Code UI / Git API /
`vscode.diff` in this environment. The change-id fix specifically warrants a
multi-root `F5` check: open two repositories that share a repo-relative path,
confirm each Open Diff button opens the correct repository's file.

**Tracking:** rework recorded as a `note` (see §15 for the milestone event;
the rework note id is appended below).

| Event | Type | Source | event_id |
| --- | --- | --- | --- |
| Milestone 5.5 rework — Open Diff change-id uniqueness | `note` | `claude-desktop-local-20260514` | `019ef94e-d31d-77a9-b66f-2c515d499561` |
