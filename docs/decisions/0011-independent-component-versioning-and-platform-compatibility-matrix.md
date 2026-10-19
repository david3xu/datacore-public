# ADR 0011 — Independent Component Versioning and Platform Compatibility Matrix

- **Status**: Accepted
- **Date**: 2026-04-26
- **Supersedes**: none

## Context
Runtime already has disciplined versioning for its own shipped artifact:
release identity is single-source and published surfaces are drift-
checked. That was sufficient while Datacore meant one shipped
component.

The platform design now introduces Coordinator and Gateway as fresh
components. ADR 0008 defines how they authenticate. ADR 0009 proposes
the event vocabulary they write. ADR 0010 defines the supported deploy
topologies. Those contracts create a new versioning problem:

- Runtime, Coordinator, and Gateway will not ship on the same day every
  time.
- Customers may adopt Runtime alone, Runtime + Coordinator, Runtime +
  Gateway, or all three.
- "Latest of everything" is not a supportable compatibility policy.
- Lockstep versioning would falsely imply that every component changes
  together, even when only one evolves.

The platform therefore needs an explicit compatibility authority rather
than relying on intuition or README prose.

## Decision

Datacore uses **independent component versioning** plus a **platform
compatibility matrix**.

### Component versioning

- Runtime, Coordinator, and Gateway each version themselves
  independently using SemVer.
- Each component publishes its own release notes and upgrade guidance.
- A component may ship patch/minor releases without forcing a new
  version number on the others.

### Compatibility authority

Supported cross-component combinations are declared in one
**compatibility matrix**. Until a dedicated platform-versioning repo
exists, the platform-level authority lives in this repo's `plan.md` and
component repos reference it rather than inventing their own tuple
lists.

The matrix is the support contract. If a version tuple is not in the
matrix, it is not a supported platform combination no matter how close
it appears.

### Matrix shape

Each matrix row declares at least:

| Field | Meaning |
| --- | --- |
| `runtime` | Supported Runtime version or range |
| `coordinator` | Supported Coordinator version/range or `n/a` |
| `gateway` | Supported Gateway version/range or `n/a` |
| `identity_contract` | Identity/auth contract level required by ADR 0008 |
| `audit_contract` | Platform audit vocabulary level required by ADR 0009 |
| `topology_contract` | Deploy-topology contract level required by ADR 0010 |
| `status` | `supported`, `upgrade-runtime-first`, `deprecated`, or `unsupported` |
| `notes` | Human-readable operator guidance for this tuple |

The matrix describes supported combinations, not a synthetic lockstep
"platform version" that overwrites component identity.

### Change rules

- Any release that changes a published cross-component contract must
  update the compatibility matrix in the same change.
- A component release that does **not** change a cross-component
  contract may extend an existing matrix row rather than creating a new
  contract level.
- A major release may drop old matrix rows, but only by explicitly
  marking them deprecated/unsupported in the compatibility authority and
  release notes.
- Runtime-only rows remain first-class supported rows, not placeholders.

### CI and release discipline

- A component may claim compatibility only with matrix rows it actually
  validates.
- The Runtime repo keeps validating standalone Runtime operation.
- Future Coordinator/Gateway repos must validate against the Runtime
  ranges they claim in the matrix.
- A future platform-bundle or integration CI path validates at least the
  newest fully supported three-component tuple.

## Required surface

This ADR is satisfied only when the platform docs and component release
discipline eventually include:

- a published compatibility matrix owned at the platform level
- release-note references from each component to the relevant matrix row
  changes
- CI proving at least one supported tuple for every claimed compatibility
  row
- an operator-facing upgrade path that says which component must move
  first when a tuple changes

## Relationship to other ADRs

- **ADR 0006 / RC3** — Runtime already has single-source version
  identity; this ADR extends the discipline from one component to a
  platform with multiple independently versioned components.
- **ADR 0008** — identity contract changes are one of the compatibility
  dimensions that must be tracked explicitly.
- **ADR 0009** — audit-vocabulary changes affect whether components can
  observe each other correctly.
- **ADR 0010** — supported topologies are part of compatibility, not a
  separate operator afterthought.

## Consequences

### Positive

- Platform support stops depending on "latest works on my machine."
- Runtime can continue shipping as a standalone product without waiting
  for Gateway or Coordinator releases.
- Customers get a clear, upgradeable story instead of guessing which
  combinations are safe.

### Negative

- Release management becomes more disciplined and slightly heavier:
  compatibility rows and CI evidence must move with contract changes.
- A component team cannot casually claim support for untested version
  ranges.

### Neutral

- The platform may later introduce a marketing/package label for a
  bundle of components, but that does not replace per-component versions
  or the compatibility matrix.
- The first versions of the matrix may be sparse because Runtime is the
  only shipped component today; sparse is acceptable if explicit.

## Alternatives considered

- **Lockstep versioning across all components.** Rejected. It fakes
  coupling where none should exist and would force unnecessary releases.
- **No matrix; support only latest of everything.** Rejected. Not
  supportable for customer-hosted deployments and incompatible with
  disciplined change control.
- **Hide compatibility inside each component README.** Rejected.
  Duplicated tuples would drift and contradict the platform-level
  contract.

## References

- `plan.md` — shared platform compatibility-matrix authority
- ADR 0008 — per-agent identity contract
- ADR 0009 — platform audit vocabulary
- ADR 0010 — platform deploy topology and discovery
- `../../services/runtime/src/platform/contracts/runtime-identity.ts`
  — Runtime's existing single-source version identity

## Review triggers

Revisit this ADR if:

- the platform intentionally moves to lockstep releases
- the compatibility matrix grows complex enough to require its own
  dedicated repo/tooling rather than documentation-backed authority
- a future component introduces a new cross-component contract dimension
  that the current matrix shape cannot express cleanly
