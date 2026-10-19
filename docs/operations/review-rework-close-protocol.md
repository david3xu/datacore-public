# Review Rework Close Protocol

Last updated: 2026-06-13

## Purpose

This is the `DCP-AUTO1-5` operating protocol for turning implementation
work into review, rework, approval, and close through Datacore Runtime
truth.

It formalizes the current Runtime + Coordinator behavior as a repeatable
front-door workflow. It does not create a new review system, task model,
or Coordinator-owned lifecycle state.

## Core Rule

Review/rework/close is Runtime-gated lifecycle state, not a chat
agreement.

The front door, Coordinator, reviewer, and implementer must converge on
Runtime records:

- implementation task
- review task or review action
- explicit review verdict
- rework state when requested
- required evidence
- close-phase readiness
- lesson capture when close discipline requires it

## Existing Runtime And Coordinator Behavior

The current implementation already provides the main primitives:

- Runtime task context supports `phase`, `review_for`, `rework_of`,
  `decision_ref`, `required_evidence`, and `evidence`.
- Runtime rejects review-phase tasks without `review_for`.
- Runtime records explicit `task_review_verdict` events through
  `record_review_verdict`.
- Runtime readiness reports `missing_review_verdict`,
  `missing_required_evidence`, `active_rework`, `missing_lesson_capture`,
  and `no_eligible_worker` blockers.
- Coordinator reads Runtime team state and applies review-verdict
  follow-through.
- `approved` moves the reviewed task toward `phase=close`.
- `rework_requested` moves the reviewed task to `status=rework` and
  `phase=rework`.
- `escalated` blocks the review task for manual follow-up.

`DCP-AUTO1-5` turns those primitives into the front-door protocol below.

## Implementation To Review

When implementation appears ready:

1. Claude Desktop reads `front_door_health_of` or `get_task_team_state`
   for the implementation task.
2. Claude Desktop checks whether required implementation evidence is
   present or still blocked.
3. If the implementation is ready for review, Claude Desktop either:
   - creates an explicit review task with `phase=review` and
     `review_for=<implementation task id>`, or
   - uses `send_to_review` when the existing task shape already fits.
   - **Or (Local Edition / Coordinator, opt-in since 0.1.65):** with
     `DATACORE_REVIEW_AUTO_DISPATCHER_ENABLED=true`, Coordinator's
     `ReviewAutoDispatcher` auto-creates the review task on each poll when
     `lifecycle_readiness.ready` is true and no active review task exists.
     This path still requires satisfied evidence (Gap 3 defaults + Gap 10
     advance gate). Live-verified 2026-06-13 on Local Edition 0.1.65.
4. Claude Desktop links the review task or review action to the planning
   ledger when a ledger is active.
5. Coordinator routes review only when Runtime says an eligible reviewer
   exists.

Do not mark implementation complete just to start review. The review
phase and verdict are separate Runtime facts.

## Review Verdict

A reviewer must write an explicit Runtime review verdict with
`record_review_verdict`.

Allowed verdicts:

- `approved`
- `rework_requested`
- `escalated`

The verdict should include evidence according to
[`docs/operations/ai-worker-evidence-contract.md`](ai-worker-evidence-contract.md).

Claude Desktop should not infer a verdict from reviewer chat, stdout, or
a generic note.

## Approved Path

When a review verdict is `approved`:

1. Coordinator applies review-verdict follow-through.
2. The reviewed task moves toward `phase=close`.
3. Runtime marks the review task completed as part of
   `record_review_verdict`.
4. Claude Desktop reads `get_task_team_state` for the reviewed task.
5. Claude Desktop checks close blockers:
   - `missing_required_evidence`
   - `missing_lesson_capture`
   - `task_blocked`
   - `no_eligible_worker`
6. If blockers remain, Claude Desktop routes or records the missing
   artifact instead of closing prematurely.
7. When Runtime readiness allows closure, Claude Desktop completes the
   close task/state with the required evidence.

Approved does not mean closed. Approved means the task can progress to
close readiness.

## Rework Path

When a review verdict is `rework_requested`:

1. Coordinator applies review-verdict follow-through.
2. The reviewed task becomes `status=rework` and `phase=rework`.
3. The reviewed task carries `rework_of=<review task id>`.
4. Runtime marks the review task completed as part of
   `record_review_verdict`.
5. Claude Desktop reads `get_task_team_state` and reports the rework
   reason.
6. Coordinator routes the rework task to an eligible implementer.
7. The worker writes rework evidence.
8. Claude Desktop sends the work back to review when rework evidence is
   ready.

Rework remains active until Runtime state leaves `status=rework` /
`phase=rework` and the review loop records a new verdict.

## Escalated Path

When a review verdict is `escalated`:

1. Runtime blocks the review task as part of `record_review_verdict`.
2. Claude Desktop reports the escalation reason.
3. Claude Desktop asks the human only if the next step requires product
   or operational judgment.
4. The task should not silently return to implementation or close.

Escalation is a visible Runtime blocker, not an implicit retry request.

## Review Reconciliation

`record_review_verdict` terminalizes the review task in the same Runtime
operation: `approved` and `rework_requested` write `task_complete`, while
`escalated` writes `task_block`.

`reconcile_review_task` remains the explicit recovery path for legacy or
interrupted review tasks that already have a canonical
`task_review_verdict` but are still non-terminal.

The tool is deliberately narrow:

1. it only acts on `phase=review` tasks;
2. it requires an existing `task_review_verdict`;
3. it completes `approved` and `rework_requested` review tasks;
4. it blocks `escalated` review tasks for human/operator follow-up;
5. it is idempotent when the review task is already `completed`, `blocked`,
   or `failed`;
6. it never infers verdicts from `task_update` content or chat text.

Workers and operators must still use `record_review_verdict` for the verdict
itself. Generic `update_task` calls are not a valid place to smuggle review
verdicts.

## Close Path

Close is the final Runtime-gated state.

Before closing, Claude Desktop must verify:

- required evidence is present
- review verdict exists when the lifecycle required review
- no active rework remains
- close lesson capture exists when close discipline requires it
- task is not blocked

If Runtime reports `missing_lesson_capture`, write or link a `lesson`
event before completion. If Runtime reports `missing_required_evidence`,
route work to produce the exact missing evidence string.

Do not close based only on a planning ledger status. Ledger close and
task close are separate Runtime facts.

## Planning Ledger Links

When a planning ledger is active, link review/rework/close artifacts:

| Artifact | Link type |
|---|---|
| review task | `task` |
| review verdict event | `review_verdict` |
| rework task | `rework_task` |
| evidence/proof event | `evidence_event` |
| close lesson | `lesson` |

These links improve continuity. They do not override Runtime task
readiness.

## Front-Door Reporting

Claude Desktop should report review state in lifecycle terms:

- "Implementation is ready and I created a review task."
- "The reviewer approved it; Runtime moved the task to close readiness."
- "The reviewer requested rework; I routed the rework task back to the
  implementer."
- "Close is blocked because Runtime is missing evidence: `<name>`."
- "Close is blocked until a lesson is linked to the task."
- "The review escalated and needs a human decision."

Avoid saying "done" unless Runtime has actually reached the terminal
state with gates satisfied.

## No-Overlap Rules

Do not add another review authority:

- no reviewer verdict in chat only
- no close state in Claude Desktop memory
- no Coordinator-owned completion database
- no ledger-only task closure
- no worker stdout as the only proof

Use existing Runtime review verdicts, task state, readiness blockers,
and Coordinator follow-through.

## Implementation Status

`DCP-AUTO1-5` is currently an operating protocol over existing Runtime
and Coordinator behavior. The end-to-end packaged proof is still owned
by `DCP-AUTO1-7`.
