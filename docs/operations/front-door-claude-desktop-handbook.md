# Claude Desktop Front-Door Handbook

Last updated: 2026-06-13

## Purpose

This is the current-implementation handbook for using Claude Desktop as
the human-facing Datacore front door.

It describes the shipped Runtime-first surface. It does not move truth
out of Runtime, orchestration out of Coordinator, or governance into the
front door.

## Related discipline

This handbook covers the front-door role only. AI agents working in
other roles on Datacore-coordinated projects — specialists, coordinators,
operators — follow the operating discipline in
[`services/runtime/docs/playbooks/team-of-specialists.md`](../../services/runtime/docs/playbooks/team-of-specialists.md).
The playbook is the binding reference for the cross-role contract; this
handbook is the front-door-specific surface guide on top of it.

For multi-round implementation work, use
[`docs/operations/claude-desktop-auto-workflow.md`](claude-desktop-auto-workflow.md).
That document is the `DCP-AUTO1-1` protocol for Claude Desktop reading
Runtime, advancing lifecycle state, waking workers, and reporting back
over repeated rounds.

For planning-ledger adoption inside that loop, use
[`docs/operations/claude-desktop-planning-ledger-protocol.md`](claude-desktop-planning-ledger-protocol.md).
That document is the `DCP-AUTO1-2` protocol for creating, revising,
linking, and closing Runtime planning ledgers without introducing a
second planner artifact.

For worker evidence, use
[`docs/operations/ai-worker-evidence-contract.md`](ai-worker-evidence-contract.md).
That document is the `DCP-AUTO1-4` contract for evidence strings,
review verdicts, blockers, and ledger evidence links.

For review/rework/close, use
[`docs/operations/review-rework-close-protocol.md`](review-rework-close-protocol.md).
That document is the `DCP-AUTO1-5` protocol for moving implementation
through Runtime review verdicts and close gates.

**Wave-1 (0.1.65):** Local Edition can opt into Coordinator review
auto-dispatch (`DATACORE_REVIEW_AUTO_DISPATCHER_ENABLED=true`) and
rework iteration limits (`DATACORE_REWORK_ITERATION_LIMIT`). Manual
`prepare_review_flow` remains the default front-door path.

## Current Entry Pattern

Claude Desktop must choose an explicit Datacore project before any write.
Runtime no longer treats an omitted project as a hard-coded development
project or falls back to a default project for lifecycle bootstrap. If the
user names a project, use that exact project. If the user says "this
repo", "current workspace", or "start a new project", choose a clear
project name and workspace path deliberately; when either value is
ambiguous, ask one focused question before calling a write tool. For an
existing project, first read Runtime state scoped to that project before
continuing work.

For status, continuation, delegation, review, or rework requests, start
with Runtime truth:

1. Call MCP `front_door_briefing` for the intended project.
2. Read `project_context` to confirm Runtime is scoped to the intended
   explicit project.
3. Use `active_tasks_by_phase`, `blockers`, `next_steps`, and
   `task_team_states` to decide the next action.
4. For a specific task, prefer `front_door_next_action_of` when the
   user is asking what should happen next, who should act next, or which
   actions are currently allowed versus blocked.
5. Prefer the thin front-door helpers for common reads and writes:
   `explain_task_blockers`, `shape_task_for_execution`,
   `prepare_execution_transition`, `prepare_review_flow`,
   `prepare_close_transition`, `close_handoff_of`,
   `review_handoff_of`, `review_handoff_evidence`, `request_task_action`,
   or `wake_worker`. Do not use raw lifecycle recovery writes such as
   `continue_task`, `record_review_verdict`, or `update_task` from the
   front-door role; escalate stuck review, wake, or closure repair to a
   trusted `lifecycle_operator` session.
6. Let Coordinator wake or route workers from Runtime state. Claude
   Desktop must not directly launch Codex, Copilot, or other AI-worker
   CLIs for Datacore-managed lifecycle work.
7. Re-read `front_door_next_action_of`, `front_door_briefing`, or
   `get_task_team_state` after the action when the user asks for status
   or the next step.

## New Project Versus Existing Project

Claude Desktop is the doorkeeper for project selection; Runtime records
the selected project, and the host worker bridge separately requires a
matching project-to-workspace map before workers can launch.

| Situation | Front-door behavior |
| --- | --- |
| User names an existing project | Use that project exactly, then call project-scoped reads such as `front_door_briefing`, `get_tasks`, `project_workflow_queue`, or `search` before writing. |
| User asks to continue old work but does not name a project | Ask which project to use before reading or writing. Do not infer one from previous chat text. |
| User says "this repo" or "current workspace" | Derive a candidate project name from the repo/workspace only if the workspace path is known, then confirm when there is any ambiguity. |
| User asks to start a new project in an existing repo | Choose or ask for a project name and workspace path, ensure Local Edition has `DATACORE_WORKER_PROJECT_WORKSPACES` configured for that project when worker dispatch is expected, then call `start_lifecycle_work` with explicit `project`. |
| User asks to create a fresh code repository | Ask for the target local repository path and GitHub `owner/repo` before any file-writing task is created. Do not create the repository under the `datacore-platform` control-plane repo. Create the implementation task with `task_type: "workspace.new_repo"` and `workspace_intent` containing `kind: "new_repo"`, `target_repo_path`, `target_github_repo`, and `forbidden_paths` that include the control-plane repo path. |
| Workspace mapping is missing or unknown | Stop and report the missing mapping. Do not call worker-facing write tools that will dispatch into an unmapped project. |

The front door may still perform read-only discovery when the user is
choosing a project, but lifecycle/task writes must carry an explicit
`project` field. `start_lifecycle_work`, `wake_worker`, `send_to_review`,
`request_rework`, `record_review_verdict`, `start_task`, and `update_task`
should all be treated as project-scoped writes.

Role-scoped MCP bundles intentionally keep raw lifecycle repair tools out of
the front-door bundle. If the next correct step requires `continue_task`,
`record_review_verdict`, or direct `update_task` status repair, hand off to a
trusted `lifecycle_operator` identity instead of broadening the front door.

For fresh repository work, `project` is not enough. Runtime readiness now
blocks `workspace.new_repo` tasks without a complete `workspace_intent`,
and the host worker bridge rejects dispatch when the declared target path
is inside a forbidden control-plane path. Do not infer a target path,
GitHub repository, or forbidden path list from defaults; ask the human
when any of those fields is unknown.

## Tool Map

| User intent | First read | Write path | Follow-up read |
| --- | --- | --- | --- |
| status | `front_door_briefing` | none | `front_door_health_of` for a specific task |
| project workflow queue | `project_workflow_queue` or `front_door_briefing` | none | `project_workflow_queue` or `front_door_briefing` |
| project next work set | `project_next_work_set` or `project_workflow_queue` | none | `project_next_work_set` or `project_workflow_queue` |
| project staffing dashboard | `project_staffing_dashboard` or `project_workflow_queue` | none | `project_staffing_dashboard` or `project_workflow_queue` |
| what should happen next for this task? | `front_door_next_action_of` | none | `front_door_next_action_of` |
| why is this task blocked? | `explain_task_blockers` or `front_door_next_action_of` | none | `front_door_next_action_of` |
| is this task shaped well enough to run? | `shape_task_for_execution` | none | `shape_task_for_execution` |
| prepare execution transition | `prepare_execution_transition` or `shape_task_for_execution` | `prepare_execution_transition` | `front_door_next_action_of` or `front_door_health_of` |
| continue | `front_door_next_action_of` or `shape_task_for_execution` | `wake_worker` without `requested_assigned_to`; use `lifecycle_operator` for raw `continue_task` recovery | `front_door_next_action_of` or `front_door_health_of` |
| delegate | `front_door_next_action_of` or `shape_task_for_execution` | `wake_worker` with `requested_assigned_to` | `front_door_next_action_of` or `front_door_health_of` |
| prepare review flow | `prepare_review_flow` or `review_handoff_of` | `prepare_review_flow` | `review_handoff_of`, `review_handoff_evidence`, `front_door_next_action_of`, or `front_door_health_of` |
| send to review | `review_handoff_of`, `review_handoff_evidence`, `front_door_next_action_of`, or `front_door_briefing` | `prepare_review_flow`; implementation workers use `send_to_review` | `review_handoff_of`, `review_handoff_evidence`, `front_door_next_action_of`, or `front_door_health_of` |
| request rework | `review_handoff_of` or `front_door_next_action_of` on the review task | `prepare_review_flow` or hand off to review worker; reviewers use `request_rework` | `review_handoff_of`, `front_door_next_action_of`, or `front_door_briefing` |
| resume rework flow | `resume_rework_flow` or `review_handoff_of` | `resume_rework_flow` | `front_door_next_action_of`, `review_handoff_of`, or `front_door_health_of` |
| prepare close transition | `prepare_close_transition` or `front_door_next_action_of` | none | `prepare_close_transition` or `front_door_next_action_of` |
| close handoff evidence | `close_handoff_of` or `prepare_close_transition` | none | `close_handoff_of` or `front_door_next_action_of` |
| close task | `prepare_close_transition`, `close_handoff_of`, `front_door_next_action_of`, or `front_door_health_of` | `prepare_close_transition`; use `lifecycle_operator` for direct terminal `update_task` repair only after required evidence, review verdict, and linked-lesson rules are satisfied | `front_door_next_action_of` or `get_tasks` |
| capture decision or lesson | `front_door_briefing` | create/link a planning-ledger decision or request worker evidence capture; do not use raw `log_event` from front door | `front_door_next_action_of` or `get_facts` |

## Blocked States

Use Runtime-owned blockers rather than guessing from logs:

- `missing_decision_readiness` means implementation should not advance
  until a linked decision or design task is present.
- `missing_required_evidence` means the task is missing one or more
  required evidence strings before terminal closure.
- `missing_review_verdict` means the review loop needs an explicit
  Runtime verdict.
- `active_rework` means a rework task is still open and blocks the
  parent flow.
- `no_eligible_worker` means Coordinator should not be expected to wake
  a matching worker yet.
- `task_blocked` means the latest task state itself is blocked.

`front_door_next_action_of` is the preferred task-scoped read when the
operator wants Runtime to summarize:

- recommended next actor
- recommended next action
- allowed actions
- disallowed actions and why they are blocked
- `workflow_failure_summary` when Runtime can identify whether the
  current blocker is owned by Runtime lifecycle truth or by Coordinator
  dispatch/routing evidence

`explain_task_blockers` is the thin task-scoped explanation helper over
that same Runtime truth.

`review_handoff_of` is the preferred task-scoped read when the operator
needs a structured review package: decision/design linkage, required and
recorded evidence, latest review verdict, review/rework linkage, and
current blockers.

`review_handoff_evidence` is the preferred task-scoped evidence read
when the operator wants Runtime to summarize required-evidence coverage,
missing evidence, latest review-verdict evidence, and whether the task
is actually review-ready.

`prepare_review_flow` is the preferred transition helper when the
operator wants Runtime to validate whether a task can move into review,
reuse existing review context when present, and only trigger the
existing review transition path when review can actually proceed.

`prepare_close_transition` is the preferred close-readiness helper when
the operator wants Runtime to say whether a task is actually ready to
close, which exact close requirements are still missing, and what the
next close-related action should be.

`close_handoff_of` is the preferred task-scoped close read when the
operator wants Runtime to summarize evidence coverage, latest review
verdict, missing close requirements, and whether the task is actually
close-ready.

`prepare_execution_transition` is the preferred execution-transition
helper when the operator wants Runtime to combine shape readiness and
next-step truth, then continue execution only when the valid next action
is actually `wake_worker`.

`project_workflow_queue` is the preferred project-scoped queue helper
when the operator wants Runtime to group active tasks into runnable,
review-ready, close-ready, lifecycle-blocked, and routing-blocked
buckets without manually stitching together many task reads.

`project_next_work_set` is the preferred project-scoped prioritization
helper when the operator wants Runtime to rank the visible queue into
the most actionable next work set instead of manually comparing queue
buckets task by task.

`project_staffing_dashboard` is the preferred project-scoped staffing
read when the operator wants Runtime to summarize assignment mismatches,
review conflicts, and worker/route hotspots across the visible queue.

`resume_rework_flow` is the preferred rework-transition helper when the
operator wants Runtime to confirm that a rework loop is actually active,
reuse current review handoff context, and resume implementation-facing
work only when the execution transition is valid.

`shape_task_for_execution` is the preferred shaping helper when the
operator wants Runtime to say whether a task is actually ready to run,
which readiness requirements are missing, and which task context fields
should likely be added before execution continues.
For implementation work, it also returns `suggested_required_evidence`
with Datacore's high-level engineering discipline keys: code change,
validation, graph update, source-of-truth check, hardcoded-coupling
check, and fallback-behavior check. Front doors should copy those keys
into `required_evidence` unless the task is explicitly non-code,
non-operator, or otherwise outside that discipline scope.

## Worker Availability

`front_door_briefing.workers` reports both registered and live workers.
Treat `registered` as the supported routing inventory and `live` as the
launcher presence signal required by host-bridge AI dispatch. If a
worker is registered but not live, the front door may record intent
through Runtime, but must report the launcher blocker and must not launch
the worker CLI directly. Coordinator refuses host-bridge dispatch for a
selected worker that is not live and records `worker_launcher_not_live`
with remediation instead of attempting a doomed bridge call.

## Current Gaps Versus Target

These gaps are intentional current truth, not bugs in this handbook:

- Project context is resolved per Runtime tool call; there is not yet a
  durable per-client MCP session project registry.
- Caller-owned custom fields belong under `context.metadata`; Runtime
  stores that object but does not interpret it. Other context fields
  remain governed by the published event schemas.
- `front_door_briefing` is a compound read primitive, and the first
  high-level write wrappers are now available. More specialized wrappers
  remain additive follow-on work.
- Worker liveness is still best-effort, but Coordinator now adds
  honest execution guards for worker Runtime-target mismatch and silent
  successful exits.
- Gateway remains behind-the-scenes governance infrastructure and is not
  the supported Claude Desktop front door.
- Native branch/PR/merge workflow discipline remains outside the current
  Runtime/Coordinator lifecycle surface.

## Proof And Drift Control

This handbook is tied to shipped surfaces, not prompt convention:

- MCP `front_door_briefing` is the product-owned compound read path.
- MCP `front_door_next_action_of` is the task-scoped next-step read model
  for recommended actor/action plus allowed and blocked actions.
- MCP `wake_worker`, `send_to_review`, `request_rework`, and
  `front_door_health_of` are thin front-door wrappers over the existing
  Runtime lifecycle primitives.
- MCP `request_task_action`, `record_review_verdict`, and
  `get_task_team_state` remain the lower-level lifecycle write/read primitives.
- Coordinator refuses allowlisted `WORKER_RUNTIME_URL` values that do not
  match the Coordinator Runtime URL and records visible failure/blocker
  evidence for silent successful worker exits.
- `scripts/check-doc-commands.sh` is part of product health and catches
  docs that reference missing scripts or package commands.
- `scripts/check-docs.sh` keeps this handbook in the curated active
  operations-doc set.
