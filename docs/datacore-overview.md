# Datacore: Full Overview

> Synthesis and orientation document. Authority for binding detail remains
> `README.md`, `plan.md`, `docs/documentation-map.md`,
> `docs/architecture/component-interaction-model.md`, and the accepted ADRs
> under `docs/decisions/`. This document was written by reading those sources
> and verifying each claim against the source tree and the running Runtime
> (see section 11).

- **Repository:** `datacore-platform` (Bun workspace monorepo), git `5df39e9`
- **In-tree service versions:** Runtime, Coordinator, Gateway all `0.1.65`
- **Externally supported Runtime+Gateway tuple:** `v0.1.14`
- **Verified:** 2026-06-22, against docs + code + a live Runtime MCP query

## 1. What Datacore is (in one paragraph)

Datacore is a **private, self-hosted, customer-controlled operating layer for
AI-assisted work**. It sits *behind* the AI tools a person already uses (for
example Claude Desktop or Claude Code) and supplies the operational substrate
those tools lack on their own: durable memory, task and lifecycle state,
multi-agent coordination, model-egress governance, and an append-only audit
history. The guiding idea is that real work spans sessions, tasks, people,
reviews, rework, and handoffs, so the context and the record of that work need
to persist and stay reviewable rather than living inside disconnected chat
sessions. Datacore is **one product**; internally it is three cooperating
services (Runtime, Coordinator, Gateway) plus shared contract packages.

## 2. The problem it addresses

The product brief frames four recurring failures of ad-hoc AI use:

- **Fragmented context** spread across chats, notes, tickets, and tools.
- **Broken continuity** when a session ends and the next session, tool, or
  agent has to reconstruct the situation by hand.
- **Weak handoffs** done through copy-paste and informal summaries, causing
  lost context, duplicated effort, and unclear accountability.
- **Limited governance** over who did what, why, with what context and
  evidence, and whether the work can be reviewed later.

Datacore exists to provide a shared, customer-controlled operating layer that
addresses these directly, without asking users to abandon the AI front doors
they already use.

## 3. Product model: one product, three services

At the highest level Datacore is **one product behind one front door**, not
three user-facing products. Internally it is three services with a strict
separation of concerns:

| Service | Plane | Responsibility | In-tree version |
| --- | --- | --- | --- |
| **Runtime** | Data plane / system of record | The single authoritative store of truth: memory, task and lifecycle state, planning ledgers, facts, identities, audit, and search | `0.1.65` |
| **Coordinator** | Workflow plane | Polls Runtime for runnable work, claims leases, routes to executors, dispatches and observes worker execution, handles retry and escalation | `0.1.65` |
| **Gateway** | Control / governance plane | Mediates outbound model/provider access: allow/deny policy, governed usage, redaction, and audit emission back to Runtime | `0.1.65` (supported tuple `v0.1.14`) |

The one-line mental model the codebase itself uses:

> **Runtime owns truth. Coordinator moves work. Gateway governs model egress.**
> Shared cross-service code lives in `packages/*`. Coordinator and Gateway are
> both Runtime clients and never call each other directly.

## 4. Architecture and interaction model

The locked outer interaction model
(`docs/architecture/component-interaction-model.md`):

```
Human
  -> Front-door AI tool (Claude Desktop / Claude Code)
       -> [MCP; HTTP is the admin/integration fallback] Runtime (system of record)
Runtime      -> [read runnable work / claim / update] Coordinator (workflow plane)
Coordinator  -> [wake / dispatch / resume] Worker (a CLI + model role: Codex / Copilot / others)
Worker       -> [provider-bound calls] Gateway -> [governed call] External model provider
Gateway      -> [audit + governance events] Runtime
Worker       -> [task closure / events] Runtime
Operator     -> [compose / admin / proofs] each service
```

The shortest request-flow summary (from the flow cheat sheet):

> **ask -> record -> claim -> execute -> validate -> read back**

Load-bearing boundaries (stable unless an ADR changes them):

- A human interacts with a front-door AI tool, never directly with Datacore
  internals. Front-door tools and worker CLIs are **different roles**.
- AI tools connect primarily over **MCP**; HTTP is the admin/integration
  fallback.
- **Runtime is the only system of record** for memory, task state, audit,
  search, and planning. Coordinator and Gateway are Runtime clients and do not
  become second sources of truth.
- **Coordinator** is the only service that wakes or resumes workers from
  Runtime task state.
- **Gateway** governs model egress and writes audit/usage events back to
  Runtime; it is not a second audit store.
- Worker outcomes and governance evidence are always written back to Runtime.

The load-bearing contract surfaces are the Runtime HTTP contracts, the Runtime
MCP contracts, the shared event vocabulary and event schemas, the compatibility
manifests and proof scripts, and the deploy-adapter contracts (such as the
host-worker-bridge dispatch and health schemas).

## 5. Core concepts

### 5.1 Event-sourced system of record

Runtime is built on an **append-only event log**
(`services/runtime/src/platform/events/` defines the event envelope and types;
`adapters/storage/` persists it). State such as tasks, workers, memory, facts,
and ledgers is derived from this event stream rather than mutated in place,
which is what gives Datacore its durable audit and replay properties.

The shared event vocabulary (the `log_event` MCP contract) currently spans 31
event types, grouped by purpose:

- **Memory / narrative:** `note`, `conversation`, `session_briefing`
- **Facts:** `decision`, `lesson`
- **Q&A:** `question`, `answer`
- **Task lifecycle:** `task_start`, `task_update`, `task_complete`, `task_block`, `task_fail`
- **Planning ledger:** `ledger_create`, `ledger_revise`, `ledger_link`, `ledger_close`
- **Coordination:** `coordination_claimed`, `coordination_dispatched`, `coordination_failed`, `coordination_escalated`
- **Gateway / governance:** `gateway_request_recorded`, `gateway_policy_denied`, `gateway_usage_recorded`, `gateway_redaction_applied`
- **Knowledge graph:** `doc_node`, `doc_edge`, `code_node`, `code_edge`, `bridge_edge`
- **Workers / project:** `worker_session`, `project_register`

The four coordination and four gateway events are additionally formalised as
JSON schemas in `packages/platform-contracts/contracts/audit-events/` (the
eight platform audit-event schemas, ADR 0009).

### 5.2 Tasks and lifecycle

Tasks are first-class and lifecycle-governed
(`services/runtime/src/features/tasks/`). A task moves through states
(created, assigned, in-progress, blocked, rework, completed, failed), with
review handled as its own step, and the lifecycle is **enforced by Runtime**
rather than by prompt convention. Notable mechanics, several added in the
Wave-1 lifecycle-correctness work at `0.1.65`:

- **Lease / claim contract** (ADR 0012): work is claimed atomically so two
  workers cannot act on the same task.
- **Evidence-gated close:** a task can require named evidence before it is
  allowed to close (the readiness gate enforces `required_evidence`).
- **Reviewer isolation:** the agent that reviews a change is kept separate from
  the agent that produced it; review is a recorded verdict, surfaced as a
  visible escalation when isolation matters.
- **Structured handoffs** and a bounded **rework iteration limit**.
- **Runtime-owned task brief** (ADR 0022) and **workflow templates** (ADR 0017);
  an opt-in review auto-dispatcher exists behind
  `DATACORE_REVIEW_AUTO_DISPATCHER_ENABLED`.

### 5.3 Planning ledger

The **planning ledger** (ADR 0020, `features/planning-ledgers/`) is a
Runtime-owned plan-of-record. A front door can turn one user request into a
ledger plus a correctly shaped implementation task in a single call
(`start_lifecycle_work`), then revise, link, and close the ledger as work
progresses (`ledger_create` / `revise` / `link` / `close`).

### 5.4 Workers and presence

Workers are AI CLI + model roles registered in a canonical registry
(`features/workers/`). Each worker has a stable identity of the form
`{cli}@{model_alias}` (front-door and operator identities use a
`{cli}-local-{install-date}` form, install-stamped and preserved across
upgrades). Liveness is tracked through heartbeat presence. A live query of the
running Runtime at the time of writing returned **23 registered workers, 22
live on heartbeat**, spanning multiple CLIs (for example `claude-code`,
`codex`, `copilot`) each bound to a configured model alias. Coordinator selects
and wakes eligible workers; the **wake-worker dispatch preflight** (ADR 0021)
checks readiness before dispatch.

### 5.5 Memory, context, facts, and questions

Beyond tasks, Runtime records and serves:

- **Memory** (`features/memory/`): durable working context captured from
  sessions, with a relevance/projection path for retrieval, and a background
  memory-compression path scheduled from Runtime state.
- **Context records** (`features/context/`): structured context attached to
  work.
- **Facts** (`features/facts/`, `features/decisions/`): durable `decision` and
  `lesson` records that can be read back to inform later work.
- **Questions** (`features/questions/`): question/answer threads and follow-up
  state between agents and front doors.

### 5.6 Knowledge graph (docs and code)

Runtime maintains a project knowledge graph (`features/graphs/`) over
documentation and code: `doc_node` / `doc_edge`, `code_node` / `code_edge`, and
`bridge_edge` events link issues, code, documentation, reviews, and evidence
into a navigable graph rather than isolated records.

### 5.7 Governance and model egress (Gateway)

Gateway is the behind-the-scenes control plane for model/provider access
(`services/gateway/`). It owns provider adapters, mediates outbound calls,
applies allow/deny policy, can redact, and emits governed usage and audit
events back into Runtime's event log. This lets model usage be governed and
accounted for without making governance the user's main interface. Its four
audit events (`gateway_request_recorded`, `gateway_policy_denied`,
`gateway_usage_recorded`, `gateway_redaction_applied`) are schema-defined
platform contracts.

### 5.8 The MCP tool surface (the front-door API)

A front door drives Datacore through Runtime's MCP tools, split into
read/observe and write/act tools, for example:

- **Observe:** `front_door_briefing`, `get_tasks`, `get_task_team_state`,
  `get_workers`, `get_planning_ledgers`, `get_questions`, `search`,
  `warm_start`, `project_workflow_queue`, `project_staffing_dashboard`,
  `explain_task_blockers`, `front_door_next_action_of`.
- **Act:** `log_event`, `start_lifecycle_work`, `create_planning_ledger` /
  `revise` / `link` / `close`, `create_task_from_planning_ledger`,
  `request_task_action`, `wake_worker`, and the transition helpers
  (`shape_task_for_execution`, `prepare_execution_transition`,
  `prepare_review_flow`, `prepare_close_transition`, `resume_rework_flow`).

HTTP remains available as the admin and integration fallback.

## 6. Technology and deployment

- **Language and runtime:** TypeScript on **Bun** (`bun@1.3.13`); thin bash
  only wraps TypeScript implementations rather than reimplementing logic
  (ADR 0014).
- **Storage:** pluggable storage adapters under
  `services/runtime/src/adapters/storage/` with **Postgres** and **SQLite**
  backends (plus blob storage); search is a Postgres-backed adapter
  (`adapters/search/postgres`). The default compose stack runs
  **`postgres:16-alpine`** (database `datacore`).
- **Transport:** **MCP** is the primary front-door transport; Runtime also
  exposes HTTP contracts for admin and integration.
- **Containerisation:** a root `docker-compose.yml` brings up the three
  services plus Postgres; `scripts/bootstrap-platform.sh` generates secrets,
  mints Runtime identities, writes the Coordinator/Gateway env files, and boots
  the stack. Local development on macOS uses Docker/Colima.
- **Deploy adapters:** `deploy/host-worker-bridge/` (ADR 0015) lets Coordinator
  dispatch to workers on the host without becoming a separate service plane;
  `deploy/local-edition/` packages a binary-only Local Edition with prebuilt
  images and install scripts.
- **Proofs:** `proofs/` holds executable verification harnesses (front-door,
  full-platform, planning-ledger-lifecycle, memory-compression,
  dispatch-preflight, auto-workflow, human-ai-team-flow, and more), reflecting
  the project's "proof before claims" rule.
- **Versioning:** Runtime, Coordinator, and Gateway are versioned independently
  (ADR 0011); the compatibility matrices (`compatibility/full-platform.json`
  and `services/coordinator/compatibility/runtime-coordinator.json`) are the
  authority for which version tuples are "supported". The CHANGELOG records
  what has landed in source, which is distinct from what has shipped to
  operators.

## 7. Identity, auth, and project scoping

- **Per-agent identity and platform auth** (ADR 0008): every front door and
  worker has its own agent identity, resolved through Runtime-backed auth. The
  install-stamped client identity (for example `claude-desktop-local-{date}`)
  is preserved across upgrades for attribution continuity rather than rotated.
- **Explicit project scoping** (ADR 0019): events, tasks, and reads are scoped
  to an explicit project; the scope is required rather than guessed.
- **Front-door session boundary events** (ADR 0018) mark where a front-door
  session begins and ends.

## 8. Current stage and honest caveats

Datacore is past the idea stage and has a working foundation across runtime,
coordination, lifecycle, and governance, but several things should not be
overstated:

- The repo's own current-state note records that **`datacore-platform` is now
  the live MCP-facing system; the legacy AI-team office at
  `~/Developer/datacore` is retired.** `datacore-platform` is the supported
  source path for build, proof, CI, and release work.
- The full "natural language -> automatic worker wake" experience is **not yet
  fully productized**; the strongest current foundation is the execution spine
  (front door -> Runtime truth -> Coordinator claim/route -> Gateway governed
  egress).
- Gateway is at an **MVP baseline**; the Runtime+Gateway tuple is supported at
  `v0.1.14`, while in-tree heads advance ahead of promoted support rows.
- The product brief is explicit that Datacore should be described today as a
  shared substrate for AI-assisted, lifecycle-managed work and **not yet
  overclaimed as a complete autonomous software-development lifecycle system**.
- "Supported" is defined by the compatibility matrix and proof gates, not by a
  change merely appearing in source.

A live query during this write confirmed the system is operational (a Runtime
answering MCP calls, reporting 23 registered workers), so these caveats are
about productization and support scope, not about whether the spine runs.

## 9. Role as a research instrument

Datacore is also the empirical instrument for the owner's PhD work on
governance in autonomous multi-agent software engineering. In that context it
is used to make governance, reliability, cost, provenance, and reuse
**observable and measurable** (via its event log, lifecycle gates, reviewer
isolation, and gateway usage records). The boundary the research itself
maintains is worth stating plainly: **Datacore is the measurement instrument,
not the thesis contribution**, and live operational history is associational
unless confounds are controlled under a defined protocol.

## 10. Repository layout (quick map)

```
datacore-platform/
  README.md                  product model, staging authority, entrypoints
  plan.md                    centralized platform sequencing and horizons
  docker-compose.yml         three-service + postgres stack
  services/
    runtime/                 data plane / system of record
      src/{app,features,platform,transport,adapters,admin}/
    coordinator/             workflow plane (poller, claimer, router, executor, dispatch)
    gateway/                 control plane (provider adapters, policy, egress)
  packages/                  shared cross-service code (12 packages), including:
    platform-contracts/      platform auth + 8 audit-event schemas
    runtime-contracts/       Runtime HTTP paths + MCP contract surface
    runtime-client/ lifecycle-vocabulary/ observability/ worker-runtime/ ...
  deploy/                    compose, host-worker-bridge, local-edition, runtime, workers
  proofs/                    executable cross-component proof harnesses
  compatibility/             platform compatibility tuple manifests
  docs/
    documentation-map.md     the documentation authority map (read first)
    architecture/            interaction model, code map, flow cheat sheet
    decisions/               ADRs 0001-0023 (Runtime + platform)
    project-brief/           external-facing product brief
    operations/ product/ security/ phd-research/
  scripts/                   root command facades, bootstrap, proof wrappers
```

## 11. How this document was verified

Written by reading the authority docs and then checking each claim against the
source tree and the running system:

- **Docs read:** `README.md`; `docs/project-brief/Datacore-Project-Brief.md`;
  `docs/architecture/component-interaction-model.md`,
  `service-and-request-flow-cheat-sheet.md`, and `code-map.md`; the ADR index
  under `docs/decisions/` (0001-0023); the `CHANGELOG.md` header.
- **Code verified:** `services/{runtime,coordinator,gateway}/` exist;
  `services/runtime/src/` matches the code map (`adapters`, `admin`, `app`,
  `features`, `platform`, `transport`); 12 `packages/`;
  `packages/platform-contracts/contracts/audit-events/` contains exactly the
  eight audit-event schemas; `platform/events/{envelope,types}.ts` present;
  `adapters/storage/{postgres,sqlite,blob}` and `adapters/search/postgres`;
  all three service `package.json` files report `0.1.65`; `docker-compose.yml`
  declares the three services plus `postgres:16-alpine`;
  `deploy/host-worker-bridge/` and `proofs/` present; `bun@1.3.13`.
- **Live check:** `get_workers` against the running Runtime returned 23
  registered workers (22 live on heartbeat) at git `5df39e9`, on 2026-06-22.

Where a statement reflects intended rather than fully shipped behavior, it is
marked as such, consistent with the interaction model's current-state caveat
and the CHANGELOG's source-vs-shipped distinction.
