# ADR 0010 — Platform Deploy Topology and Component Discovery

- **Status**: Accepted
- **Date**: 2026-04-26
- **Supersedes**: none

## Context
Datacore is now designed as three components:

1. **Datacore Runtime** — data plane and audit source of truth
2. **Datacore Coordinator** — workflow plane
3. **Datacore Gateway** — control plane for model egress

ADR 0008 defines identity for platform actors. ADR 0009 proposes the
explicit audit vocabulary those actors will write. The next contract is
topology: where these components live relative to each other, how they
discover one another, and which combinations are first-class supported.

Without that decision, three kinds of drift are likely:

- **Runtime stops being standalone in practice.** Coordinator or Gateway
  could become an accidental hidden dependency even though the shipped
  product today is Runtime alone.
- **Discovery becomes ad hoc.** One component might assume Docker
  service names, another assume localhost, another assume service-mesh
  injection, producing a topology that works only in the authors'
  environment.
- **Coupling grows sideways.** Coordinator and Gateway could start
  calling each other directly, creating a platform graph that is harder
  to deploy, reason about, and support than the design intends.

The repo-local platform interaction model already states the target
shape at a high level: Runtime is the center, the new components are
optional add-ons, and there is no Coordinator-to-Gateway RPC. This ADR
turns that into a deploy contract.

## Decision

Datacore adopts a **star topology centered on Runtime**.

### Supported v1 deployment shapes

The platform officially supports exactly these combinations:

| Shape | Runtime | Coordinator | Gateway | Notes |
| --- | --- | --- | --- | --- |
| Runtime-only | required | absent | absent | Shipped default and must remain fully supported |
| Runtime + Coordinator | required | present | absent | For workflow automation without governed model egress |
| Runtime + Gateway | required | absent | present | For model-governance deployments without workflow automation |
| Full platform | required | present | present | All three components deployed, still coupled only through Runtime contracts |

No component may require the presence of another optional component in
order to start, pass health checks, or expose its own supported surface.

### Discovery

Component discovery is **explicit configuration**, not inference.

- Runtime is discovered by URL plus credentials:
  - `DATACORE_RUNTIME_URL`
  - bearer token / credential material
  - optional CA / TLS trust configuration when customer deployments use
    private PKI
- Coordinator does not infer Gateway location.
- Gateway does not infer Coordinator location.
- Runtime does not auto-discover either component.
- Docker service names, localhost defaults, and service-mesh sidecars
  may appear in examples, but they are never the contract authority.

### Connectivity boundaries

- **Runtime** is the system-of-record service. It serves HTTP/MCP and is
  allowed to be deployed alone.
- **Coordinator** is a Runtime client plus executor host. It may be
  colocated with local executors or run separately when its executors are
  remote-safe.
- **Gateway** is a Runtime client plus upstream-provider client. It is
  the only platform component expected to sit on the model-egress path.
- **Coordinator and Gateway do not call each other directly.** Any state
  handoff between workflow and governance flows through Runtime.

### Packaging

- Runtime keeps its own standalone installation path and customer
  documentation.
- Coordinator and Gateway ship as optional add-ons with their own
  install/runbooks.
- The staging shell may publish one root `docker-compose.yml`
  entrypoint for the full platform, but that bundle remains profile-
  based and cannot become the only supported way to deploy Runtime.
- Platform packaging may group components commercially, but that does
  not collapse them into one runtime process or one required topology.

### Health and operability

Every component must expose its own `/health` and `/ready` endpoints.

- Runtime readiness proves its own storage/search/projector state.
- Coordinator readiness proves it can authenticate to Runtime and its
  executor registry is loadable.
- Gateway readiness proves it can authenticate to Runtime and its policy
  / provider configuration is loadable.

One component being unavailable must not cause another optional
component to fail readiness, except where that dependency is direct and
contractual (for example, Gateway cannot be ready if Runtime itself is
unreachable, because Runtime is its required audit dependency).

## Required surface

This ADR is satisfied only when the platform docs and component repos
eventually include:

- a deploy guide naming the four supported topology shapes
- explicit environment/flag docs for Runtime discovery rather than
  topology-by-convention
- health/readiness definitions for all three components
- an example platform compose file or equivalent local bundle that keeps
  Coordinator and Gateway optional rather than mandatory
- at least one integration proof for each non-standalone supported shape

## Relationship to other ADRs

- **ADR 0008** — identity is what makes explicit Runtime discovery
  meaningful across components.
- **ADR 0009** — the topology only works operationally if Coordinator and
  Gateway emit explicit audit events into Runtime.
- **ADR 0006 / RC6** — Runtime already has a disciplined shipping
  artifact; platform topology must not invalidate standalone Runtime
  distribution.

## Consequences

### Positive

- Runtime remains a product in its own right rather than a hidden
  dependency of a future platform bundle.
- Customers can adopt only the component they need next: workflow
  automation or model governance.
- Supportability improves because discovery and supported combinations
  are explicit instead of environment-specific.

### Negative

- The platform will carry more installation and validation cases than a
  single all-in-one appliance would.
- Compose examples and operator docs must stay honest about optionality;
  drift here would cause immediate support confusion.

### Neutral

- Customers may still colocate all three components on one host or one
  compose stack for small deployments; the ADR defines coupling rules,
  not a mandatory machine count.
- Future orchestrators (Kubernetes, Nomad, systemd, etc.) remain valid
  so long as they preserve the same discovery and dependency semantics.

## Alternatives considered

- **Single all-in-one container / process.** Rejected. It would erase
  the component boundaries the platform now depends on and make Runtime
  no longer deployable on its own.
- **Service-mesh / implicit discovery first.** Rejected. Too heavy for
  the v1 privacy-first customer-hosted posture and hostile to local
  development/supportability.
- **Mandatory Gateway in front of all Runtime traffic.** Rejected.
  Gateway governs model egress, not Runtime's internal data-plane
  surface.
- **Coordinator-to-Gateway RPC.** Rejected. It creates sideways coupling
  between optional components and weakens Runtime as the single audit
  source of truth.

## References

- `docs/architecture/component-interaction-model.md` — shared platform
  interaction model and topology intent
- ADR 0008 — per-agent identity and forwarded identity rules
- ADR 0009 — platform audit vocabulary
- `../../services/runtime/SETUP.md` —
  standalone Runtime install
  posture that this ADR preserves

## Review triggers

Revisit this ADR if:

- Runtime stops being intended as a standalone deployable product
- a supported customer deployment requires direct Coordinator-to-Gateway
  RPC to meet correctness or latency needs
- customers consistently require a topology mechanism more structured
  than explicit configuration (for example, a real service-discovery or
  mesh contract)
