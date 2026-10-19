# ADR 0001 — Deployment Mode and Backend Choice Are Orthogonal

- **Status**: Accepted
- **Date**: 2026-04-24
- **Supersedes**: an earlier recommendation to drop `DATACORE_MODE`
  entirely

## Context

Two orthogonal product axes exist:

- **Deployment mode** — where Datacore runs and who operates it.
  Values: `Local` (single developer machine), `Private` (team-hosted),
  `Enterprise` (customer cloud tenant with a private-tier kit).
- **Backend choice** — what concrete infrastructure implements storage
  and search. Values in v1 scope: Postgres + Postgres FTS. Values in
  v1.1+ scope: SQLite, Cosmos DB, Azure AI Search.

Early drafts of the runtime conflated these into a single
`DATACORE_MODE=local|private` switch. That conflation is wrong because
it hard-links a deployment choice (where) to a backend choice (what),
forcing customers into combinations the product does not need to force.

## Decision

Keep deployment mode and backend choice as separate, orthogonal
concerns.

1. **Deployment mode is structural.** It is expressed by which asset
   under `deploy/` a customer consumes (compose, docker, terraform,
   azure kit).
2. **Backend choice is configurational.** It is expressed by the
   `DATACORE_STORAGE_BACKEND` and `DATACORE_SEARCH_BACKEND`
   environment variables.
3. **No unified `DATACORE_MODE` switch.** A single switch would mask
   the orthogonality and force feature code to interpret coupled
   combinations.

## Consequences

**Positive**:

- A local developer can use Postgres (default) or Cosmos (if they
  already run one) — both are valid Local deployments.
- A Private deployment can use Postgres (standard) or Cosmos (when the
  customer standardizes on Azure) — both are valid Private deployments.
- Future adapters extend the backend axis without changing deployment
  assets.
- Future deployment modes (Helm chart, cloud marketplace listing)
  extend the deployment axis without touching adapter selection.

**Negative**:

- Customers configure two things instead of one. Mitigated by shipping
  sensible defaults (Local + Postgres) and documenting the valid
  combinations in `SETUP.md`.

**Neutral**:

- The repo layout already encodes this split: `deploy/` holds the
  deployment axis; `src/adapters/` holds the backend axis. No code
  change is required to enforce the separation.

## Alternatives considered

1. **Single `DATACORE_MODE` switch.** Rejected: conflates orthogonal
   concerns and forces hidden assumptions about which backend pairs
   with which mode.
2. **Drop the concept entirely and hard-code Postgres + Compose for
   v1.** Rejected: would lose the design intent that makes the repo
   shape right. The adapter surface and deploy surface exist precisely
   because these are distinct axes.
3. **Encode combinations as named presets** (for example,
   `local-postgres`, `private-cosmos`). Rejected: preserves the
   coupling problem under a different name.

## References

- `docs/architecture/DIRECTORY.md` — "Orthogonal runtime choices" and
  "Deliberately excluded from v1"
- `SETUP.md` §1 — the customer-facing explanation of the two axes
- Datacore Gold entity `7ee1db2a-5eb0-4ca1-9868-abd2583df995`

## Review triggers

This ADR should be revisited if, and only if, one of the following
becomes true:

- A customer deployment-mode / backend combination cannot be supported
  under the current two-axis model (would indicate a hidden coupling
  that should be surfaced).
- The number of adapters collapses to one permanently (would make the
  separation cosmetic rather than structural).
