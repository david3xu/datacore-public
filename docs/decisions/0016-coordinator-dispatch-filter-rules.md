# ADR 0016 — Coordinator Dispatch Filter Rules

- **Status**: Proposed
- **Date**: 2026-05-03
- **Supersedes**: none

## Context

Coordinator decides which tasks to dispatch by polling Runtime through
`RuntimeClient.listRunnableTasks()` in
`packages/runtime-client/src/coordinator.ts`. The selection logic is
split across two layers today and is not configurable per deployment:

- **Server side**: Runtime's `GET /api/v1/tasks?status=active` returns
  tasks whose latest lifecycle status is `created | assigned | rework`,
  optionally narrowed by a single `project` query parameter.
- **Client side**: the Coordinator-facing client re-applies the same
  status set as `RUNNABLE_TASK_STATUSES = new Set(["created",
  "assigned", "rework"])` (see `coordinator.ts:25`) before handing
  candidates to the claimer.

The deployment-level service-scope lever is
`DATACORE_COORDINATOR_PROJECT_SCOPE` (consumed by
`services/coordinator/src/config/index.ts` as `runtimeProjectScope`).
When that env var is unset, Coordinator now fails configuration instead
of falling through to a work-project default. The former unset behavior
produced a real, observed failure mode on 2026-05-03:
a Coordinator running against a Runtime whose default project was
`local` silently returned zero candidates while real tasks lived in a
different project. The Coordinator log showed `candidate_count: 0` on
every tick. Nothing was wrong with the code; the deployment had no way
to express "my dispatch scope is project X" beyond a single env var
that, if missing, fails open in the wrong direction.

ADR 0012 locks the task lease/claim contract. ADR 0010 locks the
deploy topology and component-discovery model. This ADR sits below
both: it does not change the lease shape or the topology, only the
**selection** of which tasks Coordinator considers candidates before
attempting a claim.

### Placement of this ADR

`docs/decisions/README.md` directs service-local decisions to
`services/<service>/docs/decisions/`. This ADR is judgmentally placed
at the platform root because the implementation modifies
`packages/runtime-client/`, which is a shared package surface even
though only Coordinator consumes the new behavior in v1. If the team
prefers the strict service-local reading, this file may be moved to
`services/coordinator/docs/decisions/0001-dispatch-filter-rules.md`
without semantic change.

## Decision

Coordinator gains an optional **dispatch filter rule set** that
narrows the candidate task list **after** Runtime's status projection
and **before** the existing client-side `RUNNABLE_TASK_STATUSES`
filter. The rule set is data, not code: it is loaded at Coordinator
startup from a configuration source and evaluated for every poll tick
without code changes.

### Surface

The filter rule set is a list of clauses joined by AND. Each clause
binds:

- a **field** drawn from the existing `RuntimeTask` projection
- an **operator** from a fixed set
- a **value** appropriate to the field

Supported fields in v1 are limited to fields already present on
`RuntimeTask` so this ADR does not extend the task projection:

- `project`
- `status`
- `assigned_to`
- `task_type`
- `task_id`

Supported operators in v1:

- `equals`
- `not_equals`
- `is_one_of`
- `is_not_one_of`

The rule set is loaded from a JSON document at a path Coordinator
reads from a new optional env var. When unset, behavior is **identical
to today** — no rules, no extra filtering, original code path.

When set, the JSON document is parsed at startup, validated against a
schema, and evaluated on every poll tick. A task passes the filter
only when every clause in the AND list matches.

The Runtime side of the call is **unchanged**. The status projection
on `GET /api/v1/tasks?status=active` and the existing `project` query
parameter both stay as they are. Filter evaluation happens entirely
inside the Coordinator-facing client in
`packages/runtime-client/src/coordinator.ts`.

### Where each piece lives

- **Schema**: a JSON schema for the rule set lives at
  `services/coordinator/contracts/dispatch-filter.json`. This is a
  Coordinator-local contract, not a cross-component one, so it does
  not move into `packages/runtime-contracts/` in v1.
- **Config**: a new `dispatchFilterPath` field on `CoordinatorConfig`
  in `services/coordinator/src/config/index.ts`, populated by an
  optional env var following the existing `readOptionalString`
  pattern.
- **Rule loader**: a small loader module that reads the JSON at
  startup, validates it against the schema, and returns a typed rule
  object. Lives next to other startup-time config loaders inside
  Coordinator.
- **Evaluator**: the AND-of-clauses evaluator runs inside
  `RuntimeClient.listRunnableTasks()` between the HTTP response and
  the `RUNNABLE_TASK_STATUSES` check.

### Audit

Each poll tick that drops candidates because of filter rules emits a
single log line with the dropped count and the rule set's content
hash. No new event type is introduced and no per-task event is
written for filter drops. The `coordination_dispatched` and
`coordination_claimed` events from ADR 0009 already cover the tasks
that *did* dispatch; tasks that did not match the filter are absent
from the event log because no action was taken on them.

## Why this shape

### Chosen because

- It addresses the observed `candidate_count: 0` blocker without
  touching the Runtime task projection or the lease contract.
- It keeps the unset case bit-identical to today's behavior, so
  upgrade is a no-op for any deployment that does not opt in.
- It uses fields the task projection already exposes, so v1 does not
  need new data flowing from Runtime.
- It puts the filter at the client layer where
  `RUNNABLE_TASK_STATUSES` already lives, so there is one decision
  point rather than two.
- It treats the filter as a deploy-time configuration artifact, not
  application code, which matches how the team configures other
  Coordinator behavior (via env + JSON file paths, e.g.
  `executorConfigPath`).
- The rule shape is deliberately a strict subset of what richer
  filter languages support; it can grow without breaking v1
  documents, but it cannot regress.

### Rejected now

- **Move the filter into Runtime.** Rejected for v1. Filtering is a
  deploy concern; Runtime stays focused on truth and projection.
  Multiple Coordinators against one Runtime should be able to filter
  differently without coordinating through Runtime.
- **Add the rule set as cross-component contract in
  `packages/runtime-contracts/`.** Rejected for v1. Only Coordinator
  consumes the rules. Promotion to a shared package follows the
  team's existing rule of "two consumers minimum."
- **Per-rule audit events.** Rejected. Writing an event per dropped
  task multiplies the event log under load. The single per-tick log
  line plus the absence of dispatch is sufficient evidence.
- **Regex / contains / starts-with operators.** Rejected for v1. The
  observed pain is exact-match filtering. String-pattern operators
  invite ambiguity (case sensitivity, anchoring, escaping) that v1
  should not relitigate.
- **Boolean OR / NOT / nesting.** Rejected for v1. AND-of-clauses
  covers every use case identified in the proposal motivation. A
  later ADR may add OR if a real workflow needs it.
- **Inline filter rules in env vars.** Rejected. JSON files are
  diffable, schema-validatable, and version-controllable next to the
  rest of the deploy artifacts. An env-encoded blob is none of those.

## Consequences

### Positive

- Deployments express dispatch scope as data, not env-var-or-bug.
- The 2026-05-03 silent-empty-candidate-list class of failure
  becomes a config-validation failure at startup instead of a
  runtime mystery.
- Customers running multiple Coordinators against one Runtime can
  partition work declaratively (one Coordinator per project, per
  task_type, per assigned_to family) without forking code.
- The filter sits in one named place that future ADRs can extend or
  replace.

### Negative

- One more configuration surface for operators to learn. Mitigated
  by making the filter optional and the unset case a no-op.
- A poorly written filter can silently starve a Coordinator that
  used to receive work. Mitigated by the per-tick log line that
  reports drop counts and rule set content hash.
- Future fields added to `RuntimeTask` are not automatically
  filterable; v1 fixes the field allow-list and a follow-up ADR
  must extend it.

## Review triggers

Revisit this ADR if:

- A real workflow needs OR / NOT / nested logic that AND-of-clauses
  cannot express.
- Two or more services consume the rule set and `packages/` promotion
  becomes appropriate.
- Runtime gains a richer task projection and customers want to
  filter on the new fields.
- Operators report that the per-tick drop log is insufficient and
  per-task drop events become necessary for diagnosis.
