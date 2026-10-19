# ADR 0021 — `wake_worker` Dispatch Preflight

- **Status**: Accepted
- **Date**: 2026-05-05
- **Supersedes**: none

## Context

`wake_worker` is the Runtime front-door tool that records wake/delegate
intent against a task and returns the resulting team state. Its current
implementation lives at
`services/runtime/src/features/front-door/actions.ts:101`:

```text
async wakeWorker(input, identity) {
  const action = await this.tasksService.requestTaskAction(...);
  const teamState = await this.tasksService.getTaskTeamState(...);
  return { action_request, front_door_action, task_team_state };
}
```

Its public contract at `services/runtime/contracts/mcp/wake_worker.json`
permits exactly those three output keys (`additionalProperties: false`)
and never tells the caller whether the underlying action will dispatch.

This produced the silent failure recorded in
`docs/architecture/observability-roadmap.md` *Why Now* row 1: a
`wake_worker` call against a `project=local` task returned
`accepted_action: continue` and a fresh `request_id`, but no
Coordinator executor profile matched the task's
`(project, phase, target_agent)` triple. The action was accepted; the
task could never dispatch. The front door reported success while
Coordinator quietly had nothing to do with it.

`DCP-OBS-2` row 2 (heartbeat-backed `liveness_state`, commit `db9d3a3`)
and row 3 (lifecycle-readiness blocker disambiguation, commit `8c69f56`)
have already landed. Row 1 — preflight on dispatch — is the only
remaining row of the signal-honesty phase.

### The architectural shape of the gap

The naive fix is "make `wake_worker` cross-check executor profiles
before returning." That sounds local to Runtime but is not: Runtime does
not own executor profiles. Coordinator does. They are configured in
`services/coordinator/` and consumed at dispatch time by Coordinator's
filter rules (see ADR 0016) and matcher.

If Runtime read Coordinator's executor-profile files directly to answer
the preflight question, three things would be true:

- Runtime's MCP surface would couple to Coordinator's filesystem layout
  and config-load order. A Coordinator deploy change becomes a Runtime
  contract change.
- The preflight answer would race Coordinator's own load: Runtime might
  read a profile file that Coordinator has not yet picked up, or has
  already replaced.
- The truth model would split. Two services would each compute "what
  Coordinator can dispatch," and operators would have to debug *which
  service's view* was wrong.

That is a worse outcome than the current silent failure.

## Decision

Two parts. Both are load-bearing; neither stands without the other.

### 1. `wake_worker` stays asynchronous and gains a `dispatch_preflight` field

`wake_worker` continues to record the action request via
`requestTaskAction` and return team state. It does **not** start
failing hard, and it does **not** stop writing the action request
when preflight fails. The event-sourced lifecycle stays intact: the
front door records intent; Coordinator owns dispatch; outcomes appear
in the event log as `coordination_dispatched`,
`coordination_escalated`, or `task_block` events.

A new `dispatch_preflight` field is added to the `wake_worker` output:

```text
{
  action_request,
  front_door_action: "wake_worker",
  task_team_state,
  dispatch_preflight: {
    status,        // "ok" | "blocked" | "unknown"
    reason,        // string, present iff status != "ok"
    remediation,   // string, present iff status == "blocked"
    checked_at,    // ISO timestamp of the projection read
    projection_version  // opaque string from the projection metadata
  }
}
```

The `wake_worker.json` `output_schema` is updated to add this field
with `additionalProperties: false` preserved. Three-state semantics
are mandatory:

| `status` | Meaning |
|---|---|
| `ok` | The projection has at least one capability tuple matching this task's `(project, phase, target_agent)`. |
| `blocked` | The projection has been read, is fresh, and contains no matching tuple. |
| `unknown` | The projection is missing, malformed, stale beyond freshness threshold, or the read failed. |

`unknown` is **required**, not optional. A two-state design (`ok` /
`blocked`) would force Runtime to invent certainty when the projection
is absent or stale, and the only honest invention is to claim `blocked`
when the real answer is "I cannot tell." That reintroduces exactly the
class of silent dishonesty `DCP-OBS-2` exists to eliminate.

### 2. Preflight reads from an executor-capability projection, not from Coordinator filesystem state

This is the load-bearing constraint. It is what makes part 1 honest.

Coordinator publishes an **executor-capability projection**: a
denormalized, contract-shaped artifact that asserts what Coordinator
can dispatch. Runtime reads this projection to answer the preflight
question. Runtime does not read Coordinator's executor-profile JSON,
shell into Coordinator's container, or query Coordinator's matcher
internals.

The projection is the new artifact. The `wake_worker` schema change
is a consequence of the projection's existence.

#### Stated principle

> **Cross-service preflight must read from an explicit projection
> published by the owning service. Reach-through into another
> service's filesystem or process state is forbidden, even when both
> services run in the same compose stack.**

This principle applies beyond `wake_worker`. Any future Runtime
preflight that needs Coordinator knowledge — or any Coordinator
preflight that needs Runtime knowledge — must follow the same shape.

## Open Questions Deferred to Implementation

These are deliberately not answered here. They are framed so the
implementer (whoever picks up `DCP-OBS-2-row-1`) does not pretend
they are decided.

> **Implementation note (2026-05-05):** Task `DCP-OBS-2-row-1-1` (transport)
> has been resolved. See *Implementation Notes — Transport (filesystem)*
> below. The shape, freshness, and failure-mode questions remain open
> until their corresponding tasks land.

### Transport

How does Coordinator publish the projection and Runtime read it?
Three plausible answers:

- **Filesystem under `$DATACORE_HOME/`.** Cheap. Matches existing
  precedent for `worker-presence.json` and `worker-registry.json`.
  Requires both services to share the host volume — which they do in
  Local Edition compose, but not necessarily in deployed topologies
  per ADR 0010.
- **HTTP read endpoint on Coordinator.** Adds a new Coordinator
  surface and an HTTP dependency in Runtime's `wake_worker` hot path.
  Latency budget needs measurement; Runtime's MCP responses are
  already in the tens of milliseconds.
- **Event-sourced projection.** Coordinator emits
  `executor_profile_published` events; Runtime maintains its own
  read model from the event log. Most robust against drift; most
  expensive to introduce because it adds an event family.

The implementer must pick one with stated rationale and capture it in
a follow-up ADR (or as a binding section in this ADR's superseding
revision).

### Shape

The projection contains capability tuples. The minimum viable shape
is:

```text
{
  schema_version: string,
  generated_at: string,
  source: { coordinator_version, executor_config_path },
  capabilities: Array<{
    project: string,
    phase: string | null,
    target_agent: string | null,
    profile_id: string,
  }>
}
```

`null` on `phase` or `target_agent` means "matches any value." Whether
to include richer fields (provider, model alias, concurrency) is an
implementation decision driven by what the matcher actually uses.

### Freshness

How stale can the projection be before Runtime returns
`status: "unknown"`? Cheapest answer is a `max_age_seconds` env var
with a conservative default (e.g. 60 seconds). The projection's
`generated_at` is compared against wall clock; beyond the threshold,
Runtime treats the projection as missing.

The implementer must also decide whether Runtime caches the projection
in-process (faster, may serve very stale reads on file-watch lag) or
re-reads on every `wake_worker` call (slower, always honest).

### Failure modes

The projection can be:

- **Absent**: Coordinator has not published yet, or the file/endpoint
  is unreachable. → `status: "unknown"`, `reason` names the absence.
- **Malformed**: schema validation fails. → `status: "unknown"`,
  `reason` cites the validation failure.
- **Stale**: `generated_at` is older than `max_age_seconds`. →
  `status: "unknown"`, `reason` reports staleness.
- **Empty**: schema-valid but `capabilities: []`. → `status: "blocked"`
  (this is honest information: Coordinator has nothing to dispatch).

## Acceptance

This ADR is satisfied when the following hold:

1. `services/runtime/contracts/mcp/wake_worker.json` `output_schema`
   includes the `dispatch_preflight` field with the three-state
   `status` enum.
2. `wakeWorker` in `services/runtime/src/features/front-door/actions.ts`
   reads from the executor-capability projection (via a typed reader
   module, not an inline `readFile`) and attaches `dispatch_preflight`
   to the response.
3. Coordinator emits the projection through whichever transport the
   implementation ADR chooses, with a documented schema in
   `services/coordinator/contracts/`.
4. `wake_worker` returns `status: "unknown"` when the projection is
   absent, malformed, or stale, with a non-empty `reason`.
5. `wake_worker` returns `status: "blocked"` only when the projection
   is fresh and has no matching capability tuple.
6. `action_request` is written to the event log on every
   `wake_worker` call, regardless of `dispatch_preflight.status`.
7. `datacore status` (CLI) renders `dispatch_preflight` for any task
   whose most recent `wake_worker` produced a non-`ok` status.
8. Each *Why Now* row in
   `docs/architecture/observability-roadmap.md` that pertains to
   dispatch preflight (currently row 1) becomes either a structured
   field or a structured error per the OBS-2 acceptance criteria.

The dashboard (DCP-OBS-3) requires no structural change: its
`notes[]` infrastructure already carries severity-tagged messages
through `dashboard-server.ts` -> `app.js` -> `computeHealth()`.
Surfacing `dispatch_preflight` is a one-note-per-task append at
render time.

## Migration

Two phases:

### Phase A — Schema field optional

1. Coordinator ships the projection.
2. Runtime adds the projection reader and starts attaching
   `dispatch_preflight` to `wake_worker` output.
3. The `wake_worker` MCP `output_schema` adds `dispatch_preflight` as
   **optional** (no entry in `required`). Older clients that ignore
   unknown fields continue to work.
4. CLI and dashboard learn to render the field when present.

### Phase B — Schema field required

After at least one minor release with the optional field shipped and
no field-shape revision needed:

1. The `output_schema` moves `dispatch_preflight` into `required`.
2. `additionalProperties: false` stays as it always was.
3. Older Runtime versions cannot satisfy the new schema, so this is
   the migration cliff. The platform-compatibility matrix
   (ADR 0011) records which Runtime versions ship which phase.

## Consequences

### Positive

- The silent failure mode in *Why Now* row 1 becomes a structured
  field operators can read.
- Runtime stays honest under projection unavailability via
  `status: "unknown"`.
- The event-sourced lifecycle is preserved: `wake_worker` continues
  to record intent; Coordinator continues to own dispatch.
- The projection contract is a reusable shape. Future cross-service
  preflights (Gateway -> Runtime, Coordinator -> Runtime) follow the
  same rule.
- Clients gain a contract-shaped reason to surface in UI without
  parsing event-log strings.

### Negative

- A new artifact (the projection) and a new contract (its schema)
  must be maintained alongside executor-profile changes. Drift is
  possible; freshness checks bound but do not eliminate it.
- Coordinator gains publish responsibility on every executor-profile
  reload.
- Runtime's `wake_worker` hot path gains a read step. Performance
  depends on the chosen transport.
- The event log gains no new event in the success path. Operators
  who debug from logs alone must learn to query
  `dispatch_preflight` via MCP or CLI.

### Non-goals

- This ADR does not change Coordinator's matcher. The matcher remains
  the dispatch authority; the projection is a read-only assertion of
  what the matcher would consider.
- This ADR does not introduce write paths on the dashboard. DCP-OBS-3
  remains read-only per its own demand spec.
- This ADR does not solve `wake_worker` for tasks Coordinator cannot
  see at all (e.g. a task in a project Coordinator is not configured
  for). That remains a deploy-config issue addressed by ADR 0016's
  dispatch filter rules and the CLI's existing
  `executor_profile_count` surface.
- This ADR does not redesign `request_task_action`. Other front-door
  actions (`send_to_review`, `request_rework`) remain unchanged.

## Rejected Alternatives

### Option A — Block the response synchronously

Make `wake_worker` fail before writing the action request when no
executor profile matches. Returns a structured error
(`no_eligible_executor_profile`) instead of a `request_id`.

Rejected because:

- It breaks the event-sourced lifecycle contract. `wake_worker`
  currently always records intent; reframing it as "sometimes records
  intent, sometimes errors before recording" creates two response
  shapes for the same tool.
- It puts Coordinator's dispatch model on Runtime's hot path
  synchronously. Runtime cannot answer the question at all if the
  projection is missing — and a synchronous design has to choose
  between failing closed (refuse to wake when uncertain) or failing
  open (wake when uncertain), both of which are dishonest.
- It blocks future use cases where the operator deliberately wants
  the action recorded for a deploy that has not yet been configured —
  e.g. provisioning a worker after waking the task.

### Runtime reads Coordinator's executor-profile files directly

Rejected per the *Stated principle* above. The detailed harms are in
*Context*: filesystem coupling, race-on-load, split truth model.

### Two-state preflight (`ok` / `blocked`, no `unknown`)

Rejected. It forces Runtime to invent certainty when the projection
is absent. The only honest two-state mapping is "treat unknown as
unknown," which requires a third state to express.

### Make `wake_worker` itself responsible for projection freshness

Rejected. Coordinator owns `executor_profile_path` and the reload
trigger; making Runtime ask Coordinator "is your projection fresh?"
on every wake reintroduces the synchronous coupling we declined in
Option A.

### Add the field on `front_door_briefing` instead

Rejected. `front_door_briefing` is a periodic read; `wake_worker` is
the action that produces the dispatch question. Surfacing the answer
on a different tool would force callers to make two calls and
reconcile their timing.

## Implementation Plan

This ADR is implemented by the `DCP-OBS-2-row-1` bundle. Tasks:

| Task | Goal |
|---|---|
| `DCP-OBS-2-row-1-1` | Pick projection transport (filesystem / HTTP / event-stream) and write the binding decision into a follow-up section here or a successor ADR. |
| `DCP-OBS-2-row-1-2` | Define the projection JSON schema at `services/coordinator/contracts/executor-capability-projection.json`. |
| `DCP-OBS-2-row-1-3` | Implement Coordinator's projection publisher; wire it into the executor-profile reload path. |
| `DCP-OBS-2-row-1-4` | Implement Runtime's projection reader as a typed module with explicit freshness threshold and `unknown` failure modes. |
| `DCP-OBS-2-row-1-5` | Update `wake_worker.json` `output_schema` (Phase A: optional). Implement `dispatch_preflight` attachment in `wakeWorker`. |
| `DCP-OBS-2-row-1-6` | Update CLI (`datacore-status.ts`) to render `dispatch_preflight` for tasks whose most recent action recorded a non-`ok` status. |
| `DCP-OBS-2-row-1-7` | Update dashboard `notes[]` plumbing to surface preflight reasons via the existing severity-tagged path. |
| `DCP-OBS-2-row-1-8` | Add proof and docs covering the *Why Now* row 1 failure: a `wake_worker` call against a misconfigured `(project, phase)` returns `dispatch_preflight.status: "blocked"` with a parseable `reason` and `remediation`. |
| `DCP-OBS-2-row-1-9` | Phase B: move `dispatch_preflight` into `output_schema.required`. Update the platform-compatibility matrix per ADR 0011. |

Tasks 1–3 must land before task 4. Tasks 5–7 must land before task 8.
Task 9 is gated on a clean release of phase A.

## Implementation Notes

This section records binding decisions made during implementation that
resolve specific items in *Open Questions Deferred to Implementation*.
Each note names the task it closes.

### Transport (filesystem) — closes task `DCP-OBS-2-row-1-1`

**Decision (2026-05-05):** Filesystem under
`/var/lib/datacore/coordinator/executor-capability-projection.json`.

Both Coordinator (writer) and Runtime (reader) read the env var
`DATACORE_EXECUTOR_CAPABILITY_PROJECTION_PATH` for path overrides.
Each service falls back to its own service-local default constant
when the env var is unset; both defaults resolve to the same path
under the standard Local Edition volume mount.

Rationale:

- **Matches precedent.** `worker-presence.json` is already published
  filesystem-style on the same shared volume. The patterns for atomic
  write (temp file + chmod 0600 + rename) and contract-versioned JSON
  (`launcher_session_heartbeat_v1`) carry over directly. Coordinator
  writes `executor_capability_projection_v1` the same way.
- **No new HTTP surface.** Adding an HTTP read endpoint on Coordinator
  would put Runtime's `wake_worker` hot path on a network call that
  costs latency and a new auth/audit story. Filesystem reads are
  sub-millisecond and use the existing host-volume trust boundary.
- **No new event family.** An event-sourced projection
  (`executor_profile_published` events with Runtime maintaining a
  read model) is the most robust against drift, but it is also the
  highest implementation cost and would be the first cross-service
  event in the Runtime log. Deferred until evidence demands it.
- **Write-once, read-many fits filesystem semantics.** Coordinator
  writes the projection at startup only — there is no hot-reload
  path on `loadExecutorProfiles()` today. Runtime reads on every
  `wake_worker` call. This is exactly the access pattern atomic
  filesystem writes were designed for.

Costs and limits (recorded so future review knows what to revisit):

- **Topology coupling.** Filesystem transport requires both services
  to share the host volume. Local Edition compose does this; cloud
  topologies per ADR 0010 may not. If a future deploy needs to split
  Runtime and Coordinator across hosts, the projection's *contents*
  do not change but the transport must be revisited. The most likely
  successor is HTTP read on Coordinator, since the contract shape is
  already designed to be transport-independent.
- **No reload mechanism.** Coordinator does not currently reload
  executor profiles after startup, so the projection is not refreshed
  during a Coordinator's lifetime. If hot-reload lands later, the
  publish step must be wired into the reload path.
- **Mode 0600.** The projection is owned by the Coordinator process
  user. Runtime must run with the same uid (or have group/ACL access)
  to read it. The Local Edition compose stack already satisfies this
  via shared volume + matching uid.

Files:

- Schema: `services/coordinator/contracts/executor-capability-projection.json`
- Publisher: `services/coordinator/src/executor/projection.ts`
- Wired in: `services/coordinator/src/app/runtime.ts` (after
  `loadExecutorProfiles()` succeeds; failure to publish is logged
  and not thrown)
- Tests: `services/coordinator/tests/unit/executor-projection.test.ts`
  (17 unit tests covering build, write, and publish surfaces)
- Env documentation:
  `deploy/local-edition/coordinator.env.example`
- **Compose volume wiring** (added 2026-05-05 while writing the proof
  that closes task `-1-8`): `deploy/local-edition/docker-compose.yml`
  bind-mounts `${DATACORE_HOME}/coordinator` to
  `/var/lib/datacore/coordinator` on Coordinator (read-write) and on
  Runtime (read-only). Without this volume wiring the projection
  exists only in Coordinator's writable layer and Runtime sees
  `dispatch_preflight.status: "unknown"` for every wake. This was
  missing in the initial publisher commit (8c9c7c2) because the
  Coordinator service had no host volume at all; the gap surfaced
  only when the live proof (`scripts/prove-dispatch-preflight.sh`)
  was run end-to-end against the running stack.

## Proof — closes task `DCP-OBS-2-row-1-8`

**Decision (2026-05-05):** A standalone proof harness exercises the
*Why Now* row 1 failure end-to-end against a running Local Edition.

Files:

- Harness: `proofs/dispatch-preflight/proof.ts` (~480 lines).
- Wrappers: `proofs/dispatch-preflight/run.sh` and
  `scripts/prove-dispatch-preflight.sh` (both delegate to the
  harness via `bun`).

What the proof exercises (in order):

1. The projection file exists at
   `$DATACORE_HOME/coordinator/executor-capability-projection.json`,
   parses as JSON, carries the `executor_capability_projection_v1`
   contract, has at least one capability tuple, and has a
   `generated_at` no older than 600 seconds.
2. `wake_worker` against a task whose `assigned_to` matches a real
   profile (`codex@azure-gpt-5.4` by default) returns
   `dispatch_preflight.status: "ok"` with no `reason` or
   `remediation`.
3. `wake_worker` against a task whose `assigned_to` is a deliberately
   non-matching value (a UUID-suffixed `ghost-agent-...` string)
   returns `dispatch_preflight.status: "blocked"` with the canonical
   reason (`no executor profile in the current capability projection
   matches this task`) and the canonical remediation string.
4. `datacore-status --json --project local` lists both tasks and
   carries the same `dispatch_preflight.status` on each row that
   `wake_worker` returned.

Cleanup: the proof creates two scratch tasks and `update_task`s them
to `failed` on teardown so reruns don't leak. It never mutates
executor profiles or the projection file. Reproducing the *blocked*
condition by routing to an unknown `assigned_to` keeps the proof
read-mostly with respect to Coordinator-owned configuration.

## Review Triggers

Revisit this ADR if:

- The projection transport choice (task `-1-1`) reveals constraints
  that make `dispatch_preflight` impractical in its specified shape.
- A second cross-service preflight (e.g. Gateway -> Runtime) emerges
  and the projection contract needs to generalize.
- Runtime's `wake_worker` latency budget is exceeded by the chosen
  transport's read path under realistic load.
- Operators report that `status: "unknown"` fires more often than
  `status: "ok"` or `status: "blocked"`, indicating the freshness
  threshold or transport choice is wrong.
- A new front-door tool needs the same preflight shape and the
  current attachment point on `wake_worker` only is insufficient.
