# Datacore Platform Software Development Lifecycle Target

Last updated: 2026-05-02

This note records the current honest state of Datacore Platform versus
the fuller software-development lifecycle it is intended to support.

It exists because the platform can already coordinate execution across
agents, but that is **not** the same thing as modeling a real software
team's lifecycle end to end.

## Current reality

Today the platform is strongest at the **execution spine**:

```text
Human -> primary agent -> Runtime -> Coordinator -> worker agent
```

What is real now:

- Runtime provides shared memory, audit trail, search, warm-start, and
  task state
- Coordinator can poll runnable tasks, claim them, dispatch them, and
  write coordination audit back to Runtime
- Gateway can sit behind that for identity, policy, and usage
  governance
- front-door single-entry operation is the intended human model
- the worker side is still mostly **dispatch-based** today; the first
  proof-backed continuity contract is now Codex-only, while all other
  worker surfaces remain dispatch-based

This means the platform can already act as:

- shared team memory
- shared task system
- automated task-execution substrate

## What is already represented in Runtime

The data substrate is broader than just task execution.

Runtime already has event shapes for:

- `note`
- `question`
- `answer`
- `decision`
- `lesson`
- task lifecycle events
- coordination audit events
- gateway audit events

That means Datacore can already **store** discussion, decisions,
reviews, and lessons.

## What is still missing beyond LC1, LC2, and LC3

`DCP-LC1`, `DCP-LC2`, and `DCP-LC3` closed the first honest
lifecycle-managed execution loop plus close-stage lesson capture. The
platform now has:

- an explicit 7-phase vocabulary
- task linkage and evidence fields in Runtime
- a Runtime-side completion-evidence gate
- phase-aware Coordinator routing
- a Runtime-owned decision-readiness gate for implementation work
- a Runtime-owned review-verdict contract
- a front-door-readable lifecycle blocker/readiness answer on
  `task-team-state`
- an end-to-end proof for
  `decision -> implementation -> review -> rework/approve -> close`
- a Runtime-owned close-phase lesson-capture gate: close tasks cannot
  complete until a linked `lesson` event with the same `task_id` exists

What is still not fully implemented as a first-class workflow:

- no platform-native code-host review / branch / merge discipline
- no richer reviewer assignment model beyond profile-based routing plus
  Runtime verdict follow-through
- no first-class session continuity for long-running worker execution
  across the general worker fleet; the first proof-backed continuity
  contract is Codex-only
- no first-class problem/specification/backlog object layer above the
  current task/event substrate
- no platform-native packaging -> release -> install -> operate ->
  upgrade -> support workflow loop inside the lifecycle model itself
- no richer lesson-quality, lesson-routing, or lesson-synthesis
  discipline beyond the first linked-lesson close gate
- no end-to-end closure of the fuller lifecycle target
  (`problem -> research -> discussion -> design -> decision -> plan ->
  implementation -> review -> rework -> close -> lesson capture`)

So the honest assessment is:

- the platform already supports the **task-execution direction**
- it does **not yet fully embody the whole software-development
  lifecycle**

## Target lifecycle

The intended target is closer to this:

```text
problem
  -> research
  -> discussion
  -> design
  -> decision
  -> plan
  -> implementation
  -> review
  -> rework loop
  -> close
  -> lesson capture
```

In platform terms, that means:

1. a problem or request is opened
2. research tasks and discussion threads are created
3. findings are stored as notes, questions, and answers
4. design output is reviewed
5. a decision is explicitly recorded
6. implementation tasks are opened only after the decision gate
7. review tasks are created automatically after implementation
8. review can approve, request rework, or escalate
9. rework loops back into implementation
10. closure requires evidence, not just a status flip
11. lessons are captured so future work can warm-start correctly

## Target product behavior

If Datacore Platform reaches the intended lifecycle target, it should
be able to do all of the following:

- represent discussion as a first-class team activity, not just
  ad-hoc chat
- represent decisions as workflow gates
- represent review as a real managed stage
- support return-to-implementer loops
- require completion evidence
- leave an auditable trail across the whole lifecycle, not only the
  execution phase

## What the platform has versus what it still needs

### Already has

- shared state
- task handoff
- search
- warm-start
- append-only audit
- question/answer and decision event vocabulary
- coordination audit vocabulary
- lifecycle-stage modeling for the basic loop
- review/rework linkage in Runtime task context
- completion-discipline policy for declared evidence
- close-phase lesson-capture enforcement using linked `lesson` events
- phase-aware Coordinator routing
- decision-readiness gating before implementation becomes runnable
- explicit review verdicts with rework / approval / escalation
  follow-through
- front-door-readable lifecycle blocker/readiness state
- root proof for the managed
  `decision -> implementation -> review -> rework/approve -> close`
  loop

### Still needs

- broader reviewer workflow and assignment semantics
- optional integration with code-host review surfaces
- broader worker-session continuity than the current Codex-only proof
- first-class product/problem/specification objects above tasks/events
- stronger packaging/release/install/support lifecycle modeling
- richer lesson-quality and lesson-synthesis discipline beyond the
  linked close-task gate

## Practical conclusion

Datacore Platform today should be described as:

- a real shared substrate for AI-team execution
- a lifecycle-managed execution and review system with explicit
  decision-readiness, review-verdict, and blocker-read surfaces
- a partial foundation for a fuller engineering-team operating model

It should **not** yet be described as:

- a complete autonomous software-development lifecycle system

That fuller claim only becomes honest once the remaining planning,
code-host, continuity, packaging/release, and richer lesson-quality
layers are implemented on top of the existing Runtime + Coordinator
substrate.

## Closed bundle: `DCP-LC1`

The first committed cross-component lifecycle bundle was `DCP-LC1` —
lifecycle basics. It is now landed in the working tree and proven by
`bash scripts/front-door-proof.sh`.

This is intentionally **not** a new platform horizon. It is a follow-on
bundle that makes the current execution spine behave like a basic
engineering lifecycle by adding lifecycle semantics on top of the
existing Runtime + Coordinator substrate without claiming the fuller
target is complete.

The bundle's six tasks (with refined acceptance):

1. `DCP-LC1-1` — Runtime extends `_task-context.json` with `phase` enum
   (research/design/decision/implementation/review/rework/close), linkage
   fields (`parent_task_id`, `depends_on`, `review_for`, `rework_of`,
   `decision_ref`), and evidence fields (`required_evidence`, `evidence`).
   `additionalProperties: false` enforces the enum. Replay aggregation
   surfaces the new fields on `TaskView`. **Folds in original LC1-3** —
   the read-side / replay-determinism work is now part of LC1-1's
   acceptance, eliminating the risk that schema landed without read APIs.
2. `DCP-LC1-2` — Runtime adds the **completion-discipline contract gate**
   at `update_task`: when `status=completed` and the originating
   `task_start` declared `required_evidence`, the gate scans task history
   and rejects 422 if any required evidence is missing. This is contract
   enforcement on a declared field, in the same shape as Runtime's
   existing Ajv / append-only / scope checks — not a state machine. Gate
   lives in Runtime (not Coordinator) because lifecycle **management**
   requires real prevention; after-the-fact detection lets bad
   `status=completed` state into Runtime where downstream `warm_start` /
   `get_tasks` / `search` already see false-completed work.
3. `DCP-LC1-3` — **Superseded by LC1-1.** Schema and read-side semantics
   land together to avoid the split-landing risk above.
4. `DCP-LC1-4` — Coordinator extends `CliExecutorProfile` with optional
   `phases` filter; routing matches `(phase + assigned_to)` so review-phase
   tasks route to a different worker profile than implementation-phase
   tasks. **Self-review is prevented by configuration**: review-phase
   profile must declare a different `target_agent` than implementation-phase
   profile. No state machine is added to Coordinator.
5. `DCP-LC1-5` — End-to-end proof (`bash scripts/front-door-proof.sh`) drives the
   full pipeline against the compose stack including **negative paths**:
   close blocked when evidence missing, invalid `phase` enum rejected at
   schema, orphan review task rejected at schema. The negative paths are
   the real evidence that the lifecycle is *managed*, not just recorded.
6. `DCP-LC1-6` — Plan-of-record alignment across five files in the same
   change (per platform sequencing rule #7): runtime `plan.md` bundle
   section, this document, the cross-component contracts table in
   platform `plan.md`, and the active service implementation plans in
   `services/runtime/plan.md` and `services/coordinator/plan.md`.

Current closure evidence:

- Runtime ships the 7-phase task vocabulary, closed task-context schema,
  replay/read-side surfacing, and the completion-evidence gate.
- Coordinator ships phase-aware routing plus reviewer-isolation-by-config.
- `bash scripts/front-door-proof.sh` passes with the required negative paths.
- The platform still does **not** claim a complete autonomous software
  development lifecycle; session continuity, broader discipline layers,
  and follow-on bundles remain separate work.

## Closed bundle: `DCP-LC2`

`DCP-LC2` — software lifecycle closure — is now landed locally and
proven from the repo root.

It existed because two things became true:

- `DCP-LC1` closed the basic lifecycle loop
- `DCP-FD1` closed the first explicit front-door control layer

What still remains between today's platform and the fuller target:

- implementation now has a first Runtime decision-readiness gate, and
  the managed decision -> implementation -> review -> rework/approve ->
  close loop is now proven from the repo root
- review now has a first Runtime-owned verdict contract, and
  Coordinator now applies the first explicit rework / approval /
  escalation follow-through from that Runtime truth
- Runtime now also exposes a first front-door-readable blocker/readiness
  answer on `task-team-state`
- Gateway now preserves passive lifecycle attribution by carrying
  optional `phase` and `task_id` into `gateway_usage_recorded`

`DCP-LC2` was the next honest step because it added the minimum
remaining discipline needed to say the platform manages more than task
execution:

1. Coordinator follow-through from Runtime-owned decision/readiness and
   review-verdict truth
2. a front-door-readable blocker/readiness surface
3. passive Gateway phase/task usage attribution
4. an executable proof for the managed decision ->
   implementation -> review -> rework/approve -> close loop

The decision-readiness gate should be read literally: implementation can
be staged as `blocked`, but it cannot become runnable until Runtime can
see either a direct `decision_ref` or a linked `design`/`decision` task.
The review-verdict contract should be read just as literally: review
outcomes are now explicit Runtime events/read models, and Coordinator
now applies the first explicit downstream rework/approval/escalation
follow-through from that Runtime truth.
The blocker/readiness surface should be read just as literally too:
front doors can now read `lifecycle_readiness` from Runtime
`task-team-state` to see why implementation, review, rework, or close
is currently blocked, while `wake_readiness` exposes whether the next
step is currently leased or unroutable.

Detailed task authority:

- `docs/archive/product/software-lifecycle-closure-plan.md`

What `DCP-LC2` still does **not** claim:

- code-host merge/branch automation
- full worker-session continuity across the fleet
- richer lesson-quality / lesson-synthesis workflow beyond the first
  mandatory linked-lesson close gate
- a complete autonomous software-development lifecycle system

### Why three components still matter

For lifecycle-managed execution, each component now contributes from its
existing identity:

- **Runtime** owns lifecycle truth: vocabulary, decision readiness,
  review verdicts, completion evidence, blocker/readiness reads, and
  append-only audit.
- **Coordinator** owns wake/route/follow-through from Runtime truth; it
  does not become a second lifecycle database.
- **Gateway** remains passive governance/observability infrastructure
  for model egress and now preserves lifecycle attribution through
  `phase` and `task_id`, but it does not become the task progression
  engine.

All cross-component interaction still flows through Runtime-owned state;
Coordinator and Gateway do not RPC each other directly.

## Closed adjacent follow-on: `DCP-LC3`

`DCP-LC3` closes the first mandatory lesson-capture gap left after
`DCP-LC2` without introducing a second lifecycle engine.

What it adds:

- Runtime completion discipline now treats phase `close` literally:
  `update_task(status=completed)` is rejected until Runtime can see a
  linked `lesson` event whose `context.task_id` matches the close task.
- Runtime `task-team-state.lifecycle_readiness` now reports
  `missing_lesson_capture` for close tasks that have not captured the
  linked lesson yet.
- The root front-door proof records a close-stage lesson before
  completing the approved lifecycle task.

What it does **not** claim:

- automated lesson synthesis
- lesson quality scoring
- mandatory lesson capture for non-close phases
- replacement of Runtime's append-only `lesson` event vocabulary

## Closed adjacent follow-on: `DCP-AI7` through `DCP-AI12`

This follow-on is adjacent to the lifecycle bundle, not a replacement
for it.

Why it exists:

- `DCP-LC1` is about lifecycle semantics: phase vocabulary, review, and
  completion discipline
- the current AI/front-door proofs are still worker-**dispatch** proofs
- a real engineering loop often benefits from worker continuity across
  successive implementation/review tasks

What the follow-on adds:

- **Runtime** owns session metadata for external worker conversations
- **Coordinator** can choose `resume_if_possible` instead of always
  starting from a fresh worker invocation
- **Codex** is the first supported resumed-session worker path
- **Gateway** stays outside the first continuity bundle; its role
  remains passive lifecycle observability via `context.phase` and
  `context.task_id`, not worker-session ownership

What it does **not** change:

- Runtime remains the source of truth for tasks and audit
- the current front-door path remains truthful and supported
- other worker tools do not become "resumed-session supported" by
  implication

Closure evidence:

- Runtime now publishes the `worker_session` event contract and
  `GET /api/v1/worker-sessions`.
- Coordinator now consumes Runtime-owned shared client contracts for
  worker-session selection instead of shadowing that wire shape locally.
- `bash services/coordinator/scripts/codex-session-proof.sh` now proves
  one real Codex worker session across `new_session`, `resumed`, and
  stale-session fallback.
- `bash scripts/full-platform-compatibility-proof.sh` proves the same
  monorepo-root build/proof path still works with Runtime, Coordinator,
  and Gateway together.

With `DCP-AI10` proven, describe the platform as:

- lifecycle-aware on the task/audit side
- **dispatch-based by default** on the worker-conversation side, with
  one proof-backed Codex continuity exception

not as a resumed-session orchestration system.

## Relationship to other docs

- [platform-usage-flow.md](platform-usage-flow.md)
  explains how the platform is used today
- this document explains the gap between the current execution model
  and the fuller engineering lifecycle target
