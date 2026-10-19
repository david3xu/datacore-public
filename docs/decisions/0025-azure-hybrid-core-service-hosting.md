# ADR 0025 — Azure Hybrid Hosting for Core Services with Local Worker Execution

- **Status**: Accepted
- **Date**: 2026-08-08
- **Accepted-on**: 2026-08-10
- **Supersedes**: `plan.md` long-term horizon exclusion (partially, see below), `docs/archive/operations/azure-workload-plan.md` Postgres resolution of 2026-08-06, `docs/archive/operations/azure-workload-plan.md` cloud-migration exclusion (partially)
- **Relates to**: ADR 0008 (per-agent identity and platform auth), ADR 0010 (platform deploy topology and component discovery), ADR 0013 (Gateway client-entry posture), ADR 0015 (host worker bridge is a deploy adapter), ADR 0021 (`wake_worker` dispatch preflight via executor-capability projection), `docs/archive/architecture/azure-hybrid-deployment-plan.md`, `docs/archive/operations/azure-workload-plan.md`

## Status note

The direction recorded here was settled by the platform owner from the start;
`Proposed` reflected only that the supersession consequences in this record
had not been proven yet, not any doubt about the direction. All four
acceptance criteria below are now satisfied -- criteria 2 and 3 on
2026-08-08, criteria 1 and 4 on 2026-08-10 -- so the status moves to
`Accepted`. Acceptance does not itself authorize provisioning beyond what
each criterion's own evidence covers; see [What this ADR does not
decide](#5-what-this-adr-does-not-decide), which is unchanged by acceptance.

## Context

Datacore currently runs as a single-host Local Edition install: six Compose
services (`runtime`, `postgres`, `coordinator`, `provider`, `gateway`,
`litellm`) on one Mac, with all published ports bound to the loopback interface
in `deploy/local-edition/docker-compose.yml`. Runtime is reachable only from
processes on that host, at the port named by `DATACORE_HTTP_PORT`.

CLI-driven workers do not run in containers. Coordinator's `CliExecutor`
dispatches to the host worker bridge, which spawns detached local processes
against local git worktrees (`deploy/host-worker-bridge/src/bridge.ts`, the
`spawn` with `cwd: workspace`). Gateway has no involvement in that path at all.

Two forces now pull against the single-host shape:

1. Foundry model spend is the entire subscription cost and is tracked as a live
   budget risk in `docs/archive/operations/azure-workload-plan.md`. The credit position
   and milestone accounting are that document's concern and are not restated
   here.
2. The core services are stateless-enough to host, while worker execution is
   not: workers bind to local git worktrees, which `services/runtime/docs/product/vision.md`
   and `services/runtime/docs/product/v1-scope.md` treat as product truth rather
   than an implementation detail.

Three topologies were scoped. Full local is the status quo. Full cloud-native
workers was rejected because moving worker execution off local worktrees makes
a different product. This ADR records the middle option.

## Decision

### 1. What moves

Runtime, Coordinator, Gateway, and Postgres are hosted in Azure. The container
services run on Azure Container Apps; the event store runs on Azure Database for
PostgreSQL. Region and resource-group placement follow the conventions in
`docs/archive/operations/azure-workload-plan.md` rather than being re-specified here.

### 2. What does not move

The host worker bridge and all CLI-driven workers stay on the local host. Their
dispatch mechanics are unchanged: the bridge spawns detached local processes
against local git worktrees. This covers the active worker families and the
soft-disabled families alike.

**LiteLLM and the provider stub also stay local.** The live install runs six
Compose services and this ADR moves three of them plus the database, so the
remaining two are named here rather than left ambiguous. LiteLLM belongs to the
worker execution plane: the worker wrappers resolve its base URL at spawn time and
the cost middleware, itself a host process, forwards to it over loopback. No
hosted service calls it, so hosting it would add a network boundary inside the
spend instrument the Foundry throttle depends on and would move the provider key
into the hosted blast radius for no benefit. The provider stub is a local test
double and has no hosted role.

The non-goal that workers bind to local git worktrees is **not** superseded. It
is the reason this topology is hybrid rather than cloud-native, and it remains
in force.

### 3. Scope of "Gateway mandatory"

`plan.md` lists, among items not on the long-term horizon without a superseding
ADR, a "mandatory Gateway in front of Runtime". This ADR supersedes that
exclusion **only for the model-egress path**, and defines the boundary in three
tiers:

| Tier | Traffic | Mandatory component | ADR effect |
| --- | --- | --- | --- |
| Network boundary | Anything crossing the host-to-Azure boundary | Azure-native ingress with TLS termination | New; no Datacore component change |
| Hosted service egress | Runtime or Coordinator traffic bound for a model provider | Gateway | Supersedes the `plan.md` exclusion |
| Local worker egress | CLI worker traffic bound for a model provider | None; cost middleware then LiteLLM, both local | Unchanged; explicit non-goal |
| Client entry | Front-door MCP clients and the VS Code client reaching Runtime over MCP or `/api/v1` | Runtime, directly | Unchanged; ADR 0013 preserved |

Gateway therefore becomes non-optional in the hosted topology, but it stays
behind Runtime and governs egress from the hosted services only. It does not
become the entry point for client traffic, and it does not acquire the local
worker model path.

The worker tier is called out explicitly because it is easy to assume that
"mandatory Gateway for model egress" sweeps up all model traffic. It does not.
CLI worker traffic reaches its provider through the local cost middleware and
LiteLLM, and routing it through Gateway would require Gateway to speak the
Anthropic protocol that LiteLLM exists to translate. That is out of scope here
and needs its own decision if ever wanted.

This scoping is a design conclusion, not a deferral. Two pieces of evidence
force it:

- Gateway serves one route, `POST /v1/requests` (`services/gateway/src/http/server.ts`),
  plus provider forwarding to the path named by
  `DATACORE_GATEWAY_PROVIDER_REQUEST_PATH`. It has no MCP proxy and no
  `/api/v1` passthrough. Routing client traffic through Gateway would require
  building a proxy that does not exist.
- ADR 0013 is Accepted and holds that Gateway is a behind-the-scenes governance
  layer rather than a supported client-facing entry path. Making Gateway the
  universal ingress would supersede ADR 0013 as well. This ADR does not do that.

A later ADR is required before Gateway becomes mandatory for any traffic other
than model egress.

### 4. Postgres hosting

Datacore provisions its own Azure Database for PostgreSQL server for the hosted
topology. It does not share the server belonging to another product in the same
subscription: pairing an event-sourced write path with a consumer application on
one burstable instance is a bad fit, and co-tenancy buys nothing that matters
here.

This reverses the resolution recorded in `docs/archive/operations/azure-workload-plan.md`
on 2026-08-06 ("datacore does not provision Postgres"), which was reached on
milestone-accounting grounds while platform migration was off the table. The
reversal is deliberate and its cost consequence is explicit: a second managed
Postgres server in the subscription adds recurring cost without adding to the
distinct-service tally, because the tally counts a service type once.

The Compose `postgres` service is not left dormant alongside a managed server.
The local install keeps its Compose Postgres for as long as it remains the
supported fallback, and the two are distinguished by deployment profile rather
than by two live implementations of the same role. Sequencing and the retirement
condition belong to `docs/archive/architecture/azure-hybrid-deployment-plan.md`.

### 5. What this ADR does not decide

- It does not authorize provisioning. No Azure resource is created on the
  strength of this record alone.
- It does not change `docker-compose.yml`, service code, or any enforcement
  path.
- It does not promote any compatibility-matrix row. Promotion still requires CI
  evidence under ADR 0011.
- It does not supersede ADR 0013, ADR 0015, or the local-git-worktree non-goal.

## Consequences

- Runtime stops being trivially co-located and trusted. Every assumption that
  read "same host, therefore reachable and authentic" becomes an explicit
  network and identity concern. The inventory of those assumptions is the
  companion design doc's subject.
- The dispatch direction has to be reconsidered. Coordinator currently reaches
  the bridge through a Docker-Desktop host alias resolved from
  `DATACORE_WORKER_BRIDGE_URL`, which has no equivalent in Container Apps, and
  the local host has no inbound address. A hosted Coordinator cannot push
  dispatch to a local bridge over the current mechanism.
- The ADR 0021 executor-capability projection is currently exchanged through a
  shared host directory that Coordinator writes and Runtime read-mounts at the
  same in-container path. Hosting both services breaks that filesystem
  coupling, and ADR 0021's contract needs a transport that does not assume a
  shared volume.
- Identity minting moves off the host. Runtime is the token authority under
  ADR 0008, holding HMAC-backed digests in its own database; the generated host
  files that distribute those tokens today sit next to the Runtime that minted
  them. That co-location ends.
- Local-first stops being a property of the hosted profile. It remains a
  property of the local profile, which is why the local install stays the
  fallback rather than being retired at cutover.
- Recurring Azure cost increases against a credit balance already tracked as a
  live risk. Sizing is the companion document's responsibility; committing to
  the topology without that sizing is not authorized by this record.
- ADR 0010's component-discovery model must accommodate a split deployment where
  some components are hosted and some are not.

## Acceptance criteria

This ADR moves to `Accepted` when all of the following hold:

1. **Satisfied 2026-08-10.** `docs/archive/architecture/azure-hybrid-deployment-plan.md` is
   reviewed and its cost sizing is accepted against the tracked credit position by
   the platform owner. Sizing itself is unchanged from the companion document (D2ds_v5,
   128GB General Purpose, VPN Gateway retained as target posture); this criterion
   records acceptance of that sizing, not a re-derivation of it.
2. **Satisfied 2026-08-08.** The dispatch-direction question is resolved: the host
   worker bridge polls Runtime for dispatch intents rather than receiving pushed
   calls from Coordinator. Argued under C1 in the companion design doc.
3. **Satisfied 2026-08-08.** The ADR 0021 projection transport is resolved:
   Coordinator publishes the executor-capability projection to Runtime through a new
   API surface rather than a shared host mount. Argued under C2. Accepted as a pair
   with item 2, since Runtime as the single rendezvous point is what makes either
   worthwhile and the mixed pairings are strictly worse than either pure option.
4. **Satisfied 2026-08-10.** The rollback path is written down per phase in the
   companion design doc (each of Phase 1 through 4 states its own rollback), and the
   local install is confirmed as the fallback rather than a decommission target --
   explicit in Phase 4 ("Do not delete the local install at cutover") and exercised
   in practice: Phase 1's own hosted-database validation ran against a disposable
   copy specifically so the local install stayed untouched and current throughout.

## Review Triggers

Revisit if:

- Worker execution stops binding to local git worktrees, which would make the
  full cloud-native topology available and this hybrid unnecessary.
- Gateway gains a client-facing proxy surface, which would reopen the tier-3
  boundary above.
- The credit position changes materially in either direction.
- Managed-Postgres latency to the event-append path proves unacceptable in the
  phased rollout, which would return the Postgres question to the options
  retained in `docs/archive/operations/azure-workload-plan.md`.
- Another product in the subscription retires its managed Postgres, changing the
  cost and tally arithmetic recorded above.
