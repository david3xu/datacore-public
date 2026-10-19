# ADR 0008 — Per-Agent Identity and Platform Authentication

- **Status**: Superseded (legacy shared-key admin scope only)
- **Date**: 2026-04-26
- **Superseded by**: ADR 0029, for the legacy shared-key admin scope

## Context

Datacore now operates as one platform with three components: Runtime,
Coordinator, and Gateway. This requires solving identity at the
platform level.

Today's authentication surface is one shared bearer token,
`DATACORE_HTTP_API_KEY`. Every request — whether from a human-driven
session, an MCP client, or an automated process — uses the same key.
The agent identity that lands in events is whatever value the caller
puts in the unauthenticated `source` field of the event body. There
is no way for Runtime to verify that the source label matches the
caller.

That posture is acceptable for the v1 single-tenant deployment but
breaks under three platform requirements:

1. **Coordinator authentication.** Coordinator must authenticate as
   itself and *also* forward the agent identity it is acting for
   (e.g. spawning a `claude-code` headless session to answer a
   question). A single shared key cannot distinguish "Coordinator
   acting for claude-code" from "claude-code acting directly."
2. **Gateway attribution.** Gateway must record governance events
   (rate-limit hits, policy denials, cost attribution) under the
   real agent's identity, not under Gateway's own. A shared key
   loses that attribution at the proxy boundary.
3. **Audit integrity.** Today an agent could write events with any
   `source` label. Runtime cannot detect impersonation. The
   audit-trail story (`PRIVACY.md`, `SECURITY.md`) depends on
   identity claims being verifiable, not declarative.

Identity is the **load-bearing** integration contract for the
platform: every other contract (audit flow, deploy topology,
EULA scope) presumes that "agent identity" is a verifiable property
of a request, not just a label.

## Decision

Datacore Runtime adopts **per-agent bearer tokens, database-backed
in Runtime, with HMAC-backed digest verification at request time**.
Specifically:

- Runtime gains an `agents` table holding agent_id, token_digest,
  digest_version, scopes, created_at, revoked_at, optional metadata.
- A new operator CLI subcommand `datacore agent-create <agent_id>`
  mints a one-time bearer token displayed once and never logged.
  Tokens are stored as HMAC-backed digests; raw token values never hit
  the audit log or backups.
- Token format: `dc_<agent_id>_<random>`. The prefix is debuggable
  but is **not** the security boundary — verification is by digest
  lookup, not prefix parsing.
- Every authenticated HTTP and MCP request resolves a token to an
  agent_id at the auth boundary; the resolved agent_id becomes the
  enforced `source` field on writes and the attribution field on
  reads. Caller-supplied `source` values that disagree with the
  resolved agent are rejected with `403`.
- The legacy single shared `DATACORE_HTTP_API_KEY` maps to a single
  `legacy-shared` agent identity during migration. At the original
  acceptance of this ADR it carried every operational scope, including
  `admin`, but not `forward_identity`. **The `admin` grant has since
  been superseded by ADR 0029.** The transitional key keeps its data,
  task, and facts scopes and remains unable to forward identity; only an
  explicitly admin-scoped per-agent token can perform admin-only HTTP
  actions. Eventual removal of the transitional key remains separate work.

### Forwarding identity for Coordinator and Gateway

Coordinator and Gateway are trusted intermediaries. They authenticate
with their **own** agent tokens (`agent_id="coordinator"`,
`agent_id="gateway"`) and forward agent identity by header:

```
Authorization: Bearer <coordinator's token>
X-Datacore-Forwarded-Agent: claude-code
```

Runtime verifies the bearer, looks up the caller's scopes, and only
honors the forwarded-agent header if the caller has the
`forward_identity` scope. Without that scope, any request that supplies
`X-Datacore-Forwarded-Agent` is rejected with `403`. The effective
agent identity becomes the forwarded value only for an authorized
proxy; the proxy identity is recorded separately on the event for
audit.

This matches the repo-local platform identity contract encoded in the
accepted ADR set and component interaction model. Coordinator holding
per-agent tokens directly is rejected because it expands the blast
radius of a Coordinator compromise.

### Scopes

A small fixed set, per-agent at token mint time:

- `events:write`, `events:read` — append and read the event log
- `tasks:write`, `tasks:read` — write and read task state
- `facts:read`, `facts:rebuild` — read projections and trigger
  rebuilds
- `forward_identity` — required for Coordinator and Gateway; not
  granted to ordinary agents
- `admin` — operator-only; required for `agent-create`,
  `agent-revoke`, schema migrations

Scope enforcement happens at the route handler. Tokens without the
required scope return `403`, not `401` — the token is valid; the
authorization is not.

## Required surface

This ADR's acceptance lands as one Runtime slice. Minimum additions:

- **Migration**: `agents` table in Postgres, with append-only
  semantics (revocation is an UPDATE setting `revoked_at`, not a
  DELETE; the trigger must allow this single column).
- **Contract**: `packages/platform-contracts/contracts/auth/_auth.json`
  documenting the
  `Authorization` and `X-Datacore-Forwarded-Agent` headers, plus
  `403` shapes.
- **Runtime**: an auth middleware that resolves bearer → agent_id +
  scopes; rejects forwarded headers without `forward_identity`;
  attaches resolved identity to the request context for downstream
  handlers.
- **CLI**: `datacore agent-create <agent_id> [--scopes …]`,
  `datacore agent-revoke <agent_id>`, `datacore agent-list`. All
  three follow the existing CLI registry pattern from `DCR-FCR1`.
- **Tests**: one e2e proves a per-agent token writes events whose
  `source` matches the agent_id; one e2e proves a forwarded-agent
  header without the scope is rejected with `403`; one invariant test
  asserts that no route bypasses the auth middleware.

## Relationship to other ADRs

- **ADR 0003** (single source of truth for contracts) — the new
  auth surface lands as a published shared contract
  (`packages/platform-contracts/contracts/auth/_auth.json`) and goes through the
  same surface-parity gate as other surfaces.
- **ADR 0007** (commercial EULA + Option 2 distribution posture) —
  per-agent identity is what makes the audit-and-attribution
  obligations in the EULA enforceable rather than declarative.
- **Future Coordinator and Gateway ADRs** — those components will
  cite this ADR as the identity authority. They do not re-implement
  identity; they consume Runtime-issued tokens.

## Consequences

### Positive

- Identity claims become verifiable, not declarative. Audit integrity
  is structural rather than prose.
- Coordinator and Gateway can act on behalf of agents without
  inheriting agent-level token blast radius.
- Per-agent revocation becomes possible without rotating a shared
  key for every customer.
- Token compromise is bounded to one agent's scope and lifetime,
  not the entire deployment.

### Negative

- Customers must mint a token per agent. Onboarding cost is
  marginally higher than the shared-key path. Mitigation: the
  legacy shared-key path remains as a bootstrap; the customer can
  migrate per-agent on their schedule.
- The `agents` table adds operator surface (create, revoke, list)
  that did not exist. Mitigation: the surface lands as standard
  CLI subcommands following the registry pattern from
  `DCR-FCR1`; no new admin UI.
- Token rotation per agent is a customer-operational concern that
  did not exist before. Mitigation: documented runbook ships with
  the slice; `rotate-key` from `DCR-FCR1` extends to per-agent
  rotation.

### Neutral

- The shared-key transitional support delays the removal of the
  legacy `DATACORE_HTTP_API_KEY` until at least v1.1; this does
  not block platform components from using per-agent tokens today.
- The `forward_identity` scope is a privileged scope. Customers
  who never deploy Coordinator or Gateway never need to mint
  tokens with it.
- The original `legacy-shared` scope set included `admin`; ADR 0029
  removes that one scope while the transitional key remains. Removing
  the remaining shared scopes is still a deprecation candidate when
  per-agent tokens are universal.

## Alternatives considered

- **Status quo: single shared bearer.** Rejected. Cannot
  distinguish proxy identity from forwarded identity; cannot
  attribute audit events; cannot revoke per-agent.
- **Stateless JWT per-agent.** Rejected for v1. Stateless
  verification is desirable, but stateless = no immediate
  revocation. The platform's audit-integrity story benefits more
  from instant revocation than from stateless verification.
  Reconsider if cross-region replication of a token table becomes
  a real bottleneck.
- **OIDC with external IdP.** Rejected for v1. The privacy-first
  posture (`PRIVACY.md`: customer data lives in customer infra,
  vendor has no working data to sub-process) conflicts with
  requiring an external IdP at minimum. OIDC remains a v2
  candidate when a customer's existing IdP integration is asked
  for.
- **Mutual TLS.** Rejected for v1. Per-agent CA management and
  cert distribution add operator complexity disproportionate to
  the v1 deployment shape (one customer site per Runtime). Could
  return as an enterprise-tier feature later.
- **Prefixed but unsigned API keys.** Rejected. Identity must be
  verified by digest lookup, not by prefix parsing — a prefix-only
  scheme is forgeable.

## References

- `docs/architecture/component-interaction-model.md` — the current
  platform interaction contract that this ADR helps make enforceable
- `../../services/runtime/PRIVACY.md` — the
  customer-data-custody
  posture that per-agent identity makes structural.
- `../../services/runtime/SECURITY.md` — the
  audit-and-incident
  surface that gains attribution accuracy.
- `DCR-FCR1` — the operator CLI surface this ADR extends with
  `agent-create`, `agent-revoke`, `agent-list`.

## Review triggers

Revisit this ADR if:

- A customer's existing IdP integration is required and OIDC becomes
  load-bearing.
- Cross-region or multi-tenant replication of the agents table
  surfaces consistency problems that stateless JWTs would have avoided.
- The `forward_identity` scope proves too coarse and finer-grained
  delegation (per-target-agent forwarding) is needed.
- The legacy shared-key path is removed; this ADR is amended to
  drop the transitional path rather than superseded.
- The remaining transitional shared-key scopes are removed; that
  retirement is tracked separately from ADR 0029's admin-scope change.
