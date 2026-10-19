# Open Structural Questions

Last updated: 2026-06-13

## Recently resolved (promote to ADR when binding)

| Question | Resolution (2026-06-13) |
| --- | --- |
| Where do per-service `docs/` trees live? | **Component-canonical.** Platform-wide authority stays in root `docs/`; Coordinator/Gateway/Runtime operator surfaces stay under `services/<service>/docs/` and are indexed from `docs/documentation-map.md` plus each service `README.md`. |

## Purpose

This is a register of unresolved structural questions about the
`datacore-platform` codebase — the kinds of decisions that shape the
project for years and cost a lot to walk back.

It is not an ADR. ADRs are for *accepted* decisions; this file holds
open questions and the framed options for each one. As the team
accepts a position on any item below, it should be promoted into a
real ADR under `docs/decisions/` and removed from this file.

It is not a plan. Plans sequence work; this file frames choices.

## Why this file exists

Three observations from recent work motivated this register:

1. **The codebase has implicit policies that were never written down.**
   Most contributors agree on what TypeScript should look like (Bun,
   strict, dependency direction). Almost nobody can answer the same
   question for Python, shell, deploy artifacts, scripts, or
   host-side adapters.

2. **Several "stray" files are not actually stray.** They are filling
   real roles (e.g. the host worker bridge is the host-side
   executor adapter that Coordinator's `CliExecutor` invokes). They look stray
   because the role they fill has no documented home.

3. **Without explicit policy, every drift-correction is a session-by-
   session debate.** "Is this the right place?" "Should this be
   Python?" "Why is this hardcoded?" — these are the same question
   asked three different ways: *what is policy and where does it live?*

The questions below are the load-bearing ones. Resolving any single
one cleanly is more valuable than answering all of them sloppily.

## Closed Question — Host worker bridge placement

The host-worker-bridge placement question was accepted in
`docs/decisions/0015-host-worker-bridge-deploy-adapter.md`. The bridge
is a deploy-mode adapter for Coordinator's `CliExecutor`, not a Datacore
service plane. Its long-term home is `deploy/host-worker-bridge/` with
TypeScript-on-Bun product logic, contract schemas, local tests, and thin
Bash lifecycle wrappers.

---

## Closed Question — Language policy

The language-policy question was accepted in
`docs/decisions/0014-typescript-on-bun-and-thin-bash-language-policy.md`.
Maintained product logic now targets TypeScript-on-Bun with Bash limited
to thin process boundaries. Existing Python files are migration
exceptions only and are enforced by `scripts/check-language-policy.sh`.

---

## Question 1 — What is `scripts/` actually for?


### Background

`scripts/` currently holds **42 files** doing at least four different
jobs:

| Job | Examples |
|---|---|
| Operator diagnostics | `product-doctor.sh`, `product-health.sh` |
| Host-side adapters | `deploy/host-worker-bridge/`, `update-worker-presence.ts` |
| Lifecycle wrappers | `deploy/host-worker-bridge/bin/start.sh`, `stop-datacore-local.sh` |
| Deploy helpers | `bootstrap-platform.sh`, `repoint-runtime-mcp-clients.sh` |
| One-off proof scripts | `prove-basic-local-entry.sh`, `prove-memory-compression.sh` |
| Migration tools | `ops/migrations/*` |

This bag-of-things shape is a symptom of the missing policy. Every
new operator concern lands here because there is no other obvious
home, then ages into the codebase without classification.

### Options

**Option A — Leave as one bag, document the convention.** Add a
`scripts/README.md` that says "this is a flat collection of operator
and developer scripts; new files go here unless they have a more
specific home."

**Option B — Sort into subdirectories.** `scripts/operators/`,
`scripts/lifecycle/`, `scripts/proofs/`, plus `ops/migrations/` for
historical or non-entrypoint migration support. Each directory has its
own README naming what belongs there.

**Option C — Move adapters into `deploy/` (per ADR 0015) and
proofs into `proofs/`, leaving `scripts/` as just operator
scripts.** Most aggressive sort; couples this to the answer for
ADR 0015.

### Trade-offs

Option C is the cleanest end-state but depends on Questions 1 and 2.
Option B is achievable independently and would already help.
Option A is the minimum that prevents further drift.

---

## Question 2 — What goes in `packages/` vs `services/*/src/`?

### Background

`packages/` already exists with at least `packages/runtime-client/`
(used by Coordinator to call Runtime). The implicit rule appears to
be "shared TypeScript modules go here; service-internal code stays in
`services/<svc>/src/`." This is reasonable but not written.

With ADR 0014 accepting TypeScript-on-Bun, the
distinction becomes more important — host-side adapter code may want
to share types with services, and the only correct place for shared
types is `packages/`.

### Open question

What is the explicit policy for `packages/`? Candidate rules:

- A package is justified when at least two services consume it, OR
  one service consumes it and one external/host adapter consumes it.
- A package must have its own `package.json`, its own typecheck, and
  its own tests.
- A package may not import from `services/<svc>/src/` (services
  depend on packages, not the other way around).

A short ADR + a `packages/README.md` would close this.

---

## Question 3 — Where do contracts live, and who owns them?

### Background

Contracts (HTTP shape, MCP tool shape, event schemas) live in three
places today:

| Path | Contents |
|---|---|
| `services/runtime/contracts/` | HTTP, MCP, event schemas |
| `services/runtime/contracts/event-schemas/*.json` | Per-event-type schemas |
| `packages/platform-contracts/contracts/` | Cross-component shared contracts |

The `host-worker-bridge` has its own informal contract (`/dispatch`
and `/health`) with no JSON schema and no test against a contract.
Same for the Coordinator's `executors.quickstart.json` profile shape
— defined in TypeScript types in `executor/contract.ts`, not as a
contract artifact.

### Open question

Should every named external surface (HTTP endpoint, MCP tool,
durable JSON config file consumed by another component) have a
contract artifact under either `services/<svc>/contracts/` or
`packages/platform-contracts/contracts/`? The bridge's `/dispatch`, the
executor profile JSON, and any future deploy adapter should follow
the same rule.

---

## Question 4 — Production code base shape, long-term

### Where these questions converge

If the remaining answers land roughly as C/explicit/yes, the long-term
shape becomes:

```text
datacore-platform/
  services/
    runtime/                    TypeScript service
    coordinator/                TypeScript service
    gateway/                    TypeScript service
    shared/contracts/           Cross-component contracts

  packages/
    runtime-client/             Shared TS modules
    lifecycle-vocabulary/
    ...                         (each with own package.json + tests)

  deploy/
    compose/                    Compose topology
    local-edition/              Packaged operator distribution
    host-worker-bridge/         Deploy-mode adapter (ADR 0015)
      src/bridge.ts             TS-on-Bun (ADR 0014)
      contracts/                Bridge HTTP contract (Question 3)
      tests/
      bin/

  scripts/
    operators/                  (Question 1 Option B)
    lifecycle/
    proofs/

  docs/
    architecture/               Locked outer model + this file
    decisions/                  Accepted ADRs only
    operations/                 Runbooks
    product/                    Product-shape docs

  tests/                        Cross-cutting tests only
                                (per-service tests live with their service)
```

That shape is internally consistent: every directory has one job,
every file has one obvious home, every artifact has documented
ownership, everything that ships compiles in one typecheck pass.

### Why this is worth doing

The current shape is not "wrong" — it is the natural accumulation of
a fast-moving project that prioritized shipping over policy. Most of
the artifacts are fine in isolation. The cost shows up in three
places:

1. **Onboarding.** Every new contributor asks the same set of
   questions — the ones in this file. Each answer has to be
   reconstructed from oral tradition.

2. **Drift correction.** Without policy, every cleanup is a debate.
   The session that produced this file spent significant time
   re-deriving rules that should have been declared.

3. **Topology evolution.** Today's deployment is one Docker stack
   plus host-side workers. Tomorrow may be Kubernetes, or
   workers-as-containers, or a fully managed service. The current
   shape mixes deploy-mode concerns with service code; that mix gets
   harder to untangle as deploy modes multiply.

## Question 5 — How does a front-door agent terminate a blocked task?

### Background

Front-door agents (Claude Desktop and others matching the `front_door`
role-skill bundle) can move tasks forward through `request_task_action`,
whose action enum is closed at `continue | delegate | review | rework`.
None of those values terminates a task that Coordinator has marked
`blocked` after a dispatch failure (`executor_exit_nonzero`,
`route_ambiguous`, `lifecycle_action_unroutable`, etc.).

Other tools that could plausibly close the loop are scoped out of the
front-door bundle:

- `update_task` — granted to `implementation_worker`, `lifecycle_operator`,
  `review_worker`, `memory_specialist`; not `front_door`
- `record_review_verdict` with an escalated verdict — granted to
  `review_worker` and `lifecycle_operator` only; also only valid on a
  task already in review phase
- `reconcile_review_task` — `lifecycle_operator` only, and scoped to
  review-task recovery

`front_door_next_action_of` confirms the dead end: for a blocked task it
returns `allowed_actions: [update_task]` while `update_task` is itself
not in the front-door bundle.

The current workaround is to call `close_planning_ledger` with
`ledger_status: "abandoned"` on the task's linked planning ledger. That
clears the planning view but leaves the blocked task in
`get_tasks(status=active)` until something else terminates it. The
session of 2026-05-17 hit this exact shape on `lifecycle-impl-b1fp9nky`,
`lifecycle-impl-lyrlke89`, and `response-mode-audit-1778574957` —
abandoned their ledgers and accepted orphan task entries because no
front-door path retired the tasks themselves.

### Open question

Where should the front-door abandon path live? Two framings:

**Option A — Widen `request_task_action`.** Add `abandon` (and possibly
`fail`) to the enum. Require an explicit rationale on the call. Runtime
emits a terminal `task_abandon` event that takes the task out of the
active projection. Keeps front-door agents inside their existing tool
without bundle escalation.

**Option B — Keep abandonment in `lifecycle_operator`.** Document that
front-door cannot terminate blocked tasks and that a trusted
`lifecycle_operator` identity must do it via `update_task`. Add a
`front_door_briefing` field (or new tool) that surfaces blocked tasks
needing operator attention so they are visible without spelunking
`get_tasks`.

### Trade-offs

Option A makes self-service possible but widens the front-door surface,
which the role-scoping work (`docs/operations/role-scoped-tool-bundles.md`)
deliberately narrowed. Option B preserves the boundary but requires that
a `lifecycle_operator` identity actually exist and be reachable — today
it is a defined role with no shipped session pattern.

A third path is possible: expose a `request_task_action: abandon` that
is **conditional** on the task being in a `blocked` terminal state, so
the bundle widening is bounded to a recovery case rather than general
power. That avoids reopening the broader update-vs-action boundary.

### Why this matters

Without one of these resolutions, every front-door session that hits a
blocked task will rediscover the same gap, accept the same workaround,
and leave the same orphan entries. The audit doc
`docs/archive/README.md` records the gap as finding #4;
this entry is the place where it can graduate to an ADR.

## Concerns deliberately not in this file

- **Hardcoding hygiene** — separately tracked; the
  `deploy/host-worker-bridge/` adapter migration of 2026-05-03
  was a precedent. A dedicated linting gate is its own work item.
- **Two-`.env.example` drift** — already noted in
  `docs/archive/reviews/2026-04-30-additive-findings-supplementing-codex-triage.md`
  as a known cleanup item.
- **Coordinator project-scope config gap** — surfaced
  during the smoke test of 2026-05-03 and was addressed by the
  explicit project-boundary cleanup. Keep future work-project values out
  of service config; list/poll scope belongs in
  `DATACORE_COORDINATOR_PROJECT_SCOPE`, while writes carry project at
  the task/event/request boundary.
- **Working-tree commit boundaries** (200 modified + 270 untracked
  files) — this is a separate hygiene effort, not a structural
  question.

## How to use this file

- Pick **one** question. Resolve it cleanly with an ADR. Remove the
  question from this file in the same change that lands the ADR.
- Do not try to solve all open questions in one session.
- Do not promote a recommendation in this file to "the answer"
  without a real ADR and team review.

## Questions to add

If, while working on the codebase, you encounter another structural
question that affects more than one component or deploy mode, add it
here as a new section. The point of this file is to keep these
visible, not to be exhaustive on day one.
