# ADR 0027 — Host Worker Bridge Pulls Dispatch Intents From Runtime

- **Status**: Accepted
- **Date**: 2026-08-08
- **Accepted-on**: 2026-08-08
- **Supersedes**: nothing yet. Acceptance retires the push-dispatch executor path described under Consequences.
- **Relates to**: ADR 0008 (per-agent identity), ADR 0015 (host worker bridge is a deploy adapter), ADR 0019 (project required on all Runtime write events), ADR 0021 (`wake_worker` dispatch preflight), ADR 0025 item C1, ADR 0026 (Runtime-owned executor capability projection), `docs/archive/architecture/azure-hybrid-deployment-plan.md`

## Context

ADR 0025 item C1 records that the host worker bridge should poll Runtime for
dispatch intents rather than receive pushed calls, because a hosted Coordinator
cannot reach a bridge behind NAT on a laptop. The direction is settled. The
mechanism is not, and inspection found the current path is materially different
from what that record assumes.

**Dispatch today is a spawned wrapper, not an HTTP call from Coordinator.**
Coordinator's `CliExecutor` spawns
`deploy/workers/ai-team/dispatch-via-host-bridge.sh`, which curls the bridge's
`POST /dispatch`, which spawns the worker. Coordinator therefore learns the
dispatch outcome from the wrapper's exit code and stderr; `cli.ts` classifies
failure by matching the wrapper's stderr text.

Two consequences follow that ADR 0025 does not capture. First, inverting the
direction does not swap a transport, it deletes an executor path: with nothing to
push, there is nothing for Coordinator to spawn. Second, nothing exists to poll.
There is no dispatch-intent surface anywhere in Runtime, the contracts package,
Coordinator, or the bridge.

## Decision

### 1. Intent-surface shape: events for the record, a lease for the claim

A dispatch intent is recorded as a Runtime **event**, and its exclusive claim is a
**lease row**. This is not a compromise between the two options; it mirrors a split
the platform already makes and accepts, where task lifecycle is events and task
claims are `task_leases`.

Three pieces, but only **one new event type**:

- `coordination_dispatch_requested` event, appended by Coordinator. New. Carries what
  the wrapper payload carries today: target agent, task, project, summary, task
  complexity, and workspace intent, plus an `intent_id` the claim is keyed against.
- A claim row, acquired by the bridge before any spawn. Unique per `intent_id`.
- The outcome reuses the **existing** `coordination_dispatched` and
  `coordination_failed` types, authored by the bridge instead of Coordinator.

An earlier draft of this record said two new event types were needed. That was wrong:
the `coordination_*` family already covers dispatch outcomes. Reusing it is not merely
less work, it is the better design, because `retry-state.ts` and both escalation
watchdogs already consume that vocabulary and therefore need no modification at all.
It also tightens the meaning rather than loosening it: today `coordination_dispatched`
fires when the wrapper exits zero, which means the bridge accepted the call;
bridge-authored, it means the worker actually spawned.

The event model fits here in a way it did **not** fit the executor capability
projection under ADR 0026. That projection is per-Coordinator and its capability
entries carry project matchers internally, so ADR 0019's requirement that every
write event carry `project` could only be met by inventing a value. A dispatch
intent genuinely has a project: it dispatches one task within one project. The
asymmetry is the reason these two adjacent decisions land differently, and it is
recorded here so the difference does not read as inconsistency.

Rejected: having the bridge poll Runtime tasks directly and re-derive launch
parameters. That duplicates Coordinator's router on the host, so two
implementations of routing would have to agree forever.

### 2. Claim semantics: fail closed, operator-gated recovery

**Double-spawning a worker against a live git worktree is worse than a missed
dispatch.** Two workers editing one worktree corrupts state that a human then has
to untangle; a missed dispatch leaves a task visibly unstarted. Every choice below
follows from that ordering.

- The bridge acquires an exclusive claim by conditional insert against a unique
  index on the intent identifier. A conflict means another poll cycle holds it, and
  the bridge skips rather than waiting. This is the `task_leases` pattern.
- The claim is acquired **before** spawning, never after.
- **An expired claim does not become re-spawnable.** It becomes visible to an
  operator. Automatic re-claim is the only route to a double spawn, so it is not
  offered.
- The bridge additionally records the spawn attempt against the intent, so any
  future re-claim path can refuse when a prior attempt exists rather than assume
  the first one failed.

The failure mode this accepts is a wedged intent after a bridge crash between
claim and spawn: the task sits unstarted until an operator intervenes. That is the
correct trade under the stated ordering, and it is not a new operational shape.
The repository already does operator-gated recovery with an explicit signal and a
matching-failure-class check in `CoordinationRecoveryWatchdog`, so this extends an
accepted pattern rather than inventing one.

### 3. Dispatch outcomes become asynchronous

After inversion, a successful Coordinator dispatch means **the intent was
recorded**, not that a worker started. The outcome arrives later as a
`dispatch_outcome` event.

What this does to each affected surface:

| Surface | Effect |
| --- | --- |
| `features/dispatch/retry-state.ts` | Keeps working. It counts task-history failures from events, so bridge-authored outcome events are picked up provided they land in task history with a failure shape. |
| `CoordinationEscalationWatchdog` | Keeps working. Already timeout and signal driven rather than dependent on an inline result. |
| `CoordinationRecoveryWatchdog` | Keeps working, and gains the wedged-intent case above as a recovery target. |
| `audit/rationale` dispatch classification | Needs re-sourcing. `host_worker_bridge_dispatch_failed` currently derives from wrapper stderr and loses its producer. It must be derived from the outcome event instead of deleted, so operator-facing remediation text survives. |
| `CliExecutor` host-bridge path | Retired. See Consequences. |

**The honest cost: dispatch-failure detection moves from immediate to
timeout-based.** Today a failed dispatch surfaces within one wrapper exit. After
inversion, a bridge that never claims an intent is indistinguishable from a slow
one until a timeout fires. The mitigation is that the escalation watchdog already
handles stuck tasks, so the capability exists; the regression is in latency, not in
whether the failure is ever noticed. This should be stated in the design doc rather
than discovered in operation.

## Consequences

- Retirement of the wrapper and `POST /dispatch` is gated on the pull path being
  demonstrated, not merely landed.
- The wrapper `deploy/workers/ai-team/dispatch-via-host-bridge.sh`, its executor
  profile shape in `executors.host-bridge.example.json`, and the stderr-based
  failure classification in `cli.ts` all lose their purpose. So do
  `host-bridge-wrapper.integration.test.ts` and
  `legacy-dispatch-wrapper.integration.test.ts`.
- **Push and pull are mutually exclusive per dispatch. This is an invariant, not a
  preference.** The bridge's `POST /dispatch` route may remain deployed during
  migration, and both code paths may exist, but exactly one of them may fire for any
  single dispatch. If Coordinator both spawns the wrapper and records an intent for
  the same task, the bridge later claims that intent and spawns a second worker
  against the same worktree. That is precisely the harm the fail-closed claim exists
  to prevent, arriving through the migration story instead of through a race.

  An earlier draft of this record said the route could stay live "so both paths work,
  on the same reasoning ADR 0026 used for keeping the projection file". That
  reasoning does not transfer. A projection has readers that pick one transport and
  leave the other inert; a dispatch has an effect, and two transports mean two
  effects.

  Selection is **per executor profile**, an explicit opt-in field defaulting to push.
  It is deliberately not a global switch and deliberately not inferred from the
  profile's command path. Not all dispatch goes through the bridge: the executor
  config shapes include direct-spawn profiles that never involved it, and a single
  config file can mix bridge-targeting and direct-spawn profiles, so a global switch
  would change behaviour for profiles C1 does not touch. Inferring the mode by
  matching the wrapper script filename would put a hardcoded script path into
  routing logic.
- Runtime gains a write surface Coordinator uses and a read surface the bridge
  uses, each needing per-agent authentication under ADR 0008.
- The bridge stops needing an inbound address, which is the point of C1 and the
  reason no port forward, tunnel, or static hostname is required.
- ADR 0015 is preserved. A polling bridge is still a deploy adapter; it gains no
  routing or lifecycle authority, only a different way of being told what to run.
- One new event type widens the Runtime event vocabulary, which is a
  single-declaration-site surface with an invariant test enforcing it. Registration
  is two places, not one: the vocabulary array and
  `PLATFORM_AUDIT_EVENT_SCHEMA_FILES` in `packages/platform-contracts/src/assets.ts`,
  which is an explicit list rather than a directory glob. Adding the schema without
  registering it there is a silent no-op that reports success.
## Acceptance criteria

Accepted 2026-08-08. The claim mechanism was confirmed explicitly: conditional-insert
lease, fail closed, wedged intents surface to an operator rather than auto-recovering.
The two remaining items were judged mechanical rather than requiring separate sign-off,
and are carried as implementation requirements instead:

1. The new event type is named and its schema drafted, because the vocabulary has
   one declaration site and a matching invariant. Registration is two places, not
   one: the vocabulary array and `PLATFORM_AUDIT_EVENT_SCHEMA_FILES`.
2. The re-sourced dispatch failure classification is documented with operator
   remediation guidance rather than left as a generic failure. There was no
   existing remediation text to preserve — `host_worker_bridge_dispatch_failed`
   predates this ADR as a bare string literal in `services/coordinator/src/executor/cli.ts`
   with no attached operator guidance anywhere. S6.5 satisfies this criterion by
   giving both bridge failure classes real documentation for the first time,
   which is a stronger outcome than the criterion as originally worded asked for.

## Review Triggers

Revisit if:

- The bridge becomes multi-instance, which would make claim contention normal
  rather than exceptional and would change the skip-on-conflict behaviour.
- Dispatch volume grows enough that folding events to find unclaimed intents stops
  being cheap, at which point the intent read model wants a projection.
- Runtime gains a general work-queue surface, which would make a dispatch-specific
  intent surface redundant.
- The timeout-based detection latency proves unacceptable in practice, which would
  argue for an outcome callback rather than a longer poll.
