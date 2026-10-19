# Datacore ADRs

This directory is the single active home for **Architecture Decision Records**
(ADRs) that govern Datacore platform and Runtime product shape.

## Scope

- Runtime packaging, contracts, deployment posture, cleanroom branch posture, and
  cross-component platform decisions all live here as one contiguous `0001`–`0030`
  sequence.
- Service-specific ADRs that govern only one non-Runtime component stay under
  `services/<service>/docs/decisions/` (Coordinator, Gateway).

## Current ADRs

| ADR | Status | Summary |
| --- | --- | --- |
| 0001 | Accepted | Deployment mode and backend choice are orthogonal concerns |
| 0002 | Accepted | Legacy-repo reuse policy — quarry, not foundation |
| 0003 | Accepted | Single source of truth for HTTP and MCP contracts |
| 0004 | Superseded | Historical runtime container image and Apache-2.0 license decision for `v0.1.0` |
| 0005 | Superseded (in scope) | Commercial distribution posture; superseded by 0007 for artifact-distribution-and-EULA scope |
| 0006 | Accepted | Compiled shipping image and private registry checks |
| 0007 | Superseded by 0030 for this snapshot | Artifact distribution posture and commercial EULA |
| 0008 | Superseded in part by 0029 | Per-agent identity and platform authentication |
| 0009 | Accepted | Platform audit event vocabulary for Coordinator and Gateway |
| 0010 | Accepted | Platform deploy topology and component discovery |
| 0011 | Accepted | Independent component versioning and platform compatibility matrix |
| 0012 | Accepted | Task lease claim contract for Coordinator-style work |
| 0013 | Accepted | Gateway remains behind-the-scenes governance, not a supported AI-client front door |
| 0014 | Accepted | TypeScript-on-Bun plus thin Bash language policy |
| 0015 | Accepted | Host worker bridge is a deploy adapter, not a service plane |
| 0016 | Proposed | Coordinator dispatch filter rules |
| 0017 | Proposed | Runtime workflow templates |
| 0018 | Proposed | Front-door session boundary events (worker_session reuse) |
| 0019 | Proposed | Explicit project scoping for front-door task creation |
| 0020 | Accepted | Runtime-owned planning ledger for open-ended work |
| 0021 | Accepted | `wake_worker` dispatch preflight via executor-capability projection |
| 0022 | Accepted | Runtime-owned task brief via task-scoped `warm_start` |
| 0023 | Accepted | Decision supersession and effective-decision projections |
| 0024 | Accepted | Product-led Rust-core cleanroom branch |
| 0025 | Proposed | Azure hybrid hosting for core services with local worker execution |
| 0026 | Accepted | Executor capability projection is Runtime-owned table state |
| 0027 | Accepted | Host worker bridge pulls dispatch intents from Runtime |
| 0028 | Accepted | Worker registry and presence are Runtime-owned state |
| 0029 | Accepted | Legacy shared credentials cannot perform admin-only actions |

| 0030 | Accepted | [MIT public source snapshot](0030-mit-public-source-snapshot.md) |
