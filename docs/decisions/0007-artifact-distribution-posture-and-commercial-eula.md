> Historical decision. [ADR 0030](0030-mit-public-source-snapshot.md) governs this MIT source snapshot. The text below records the former distribution posture.

# ADR 0007 — Artifact Distribution Posture and Commercial EULA

- **Status**: Superseded for the public source snapshot by ADR 0030
- **Date**: 2026-04-25
- **Supersedes**: 0005

## Context

ADR 0005 moved the repository from Apache-tagged runtime infrastructure
to commercial self-hosted product posture, but it intentionally stopped
short of two more specific decisions:

1. whether Datacore distributes artifacts under a public-artifact or
   private-artifact model
2. what explicit customer-facing agreement governs use, redistribution,
   and reverse engineering of those artifacts

That gap became load-bearing once two facts were acknowledged openly:

- compiled Bun artifacts are distribution-friendly, not opaque; they are
  still recoverable commercial JavaScript to a motivated reader
- legal terms, not packaging opacity, are the primary protection against
  redistribution and competitive reverse engineering

The repository now needs one explicit durable answer for the current
artifact posture.

## Decision

Datacore adopts **Option 2** as the current artifact distribution
posture:

- **private artifact**
- **private code**
- **commercial EULA / signed commercial agreement**

Concretely:

- the source repository remains private
- the GHCR package remains private by default
- customer bundles are delivered only through controlled vendor or
  customer-specific channels unless a later ADR changes that
- customer use rights are governed by `EULA.md` plus the signed
  commercial agreement
- releases must carry an explicit pointer to the governing terms

### Required legal surface

Future commercial artifacts must carry a pointer to the governing terms:

- OCI image metadata points to the in-image EULA path
- `RELEASES/<version>.md` names the governing EULA and release posture
- the root `LICENSE` file remains a proprietary rights notice and points
  readers to the EULA / commercial agreement

### Relationship to other ADRs

- ADR 0006 remains in force for packaging and image-shipping shape
  (compiled customer image, source-free final layer)
- This ADR supersedes ADR 0005 only for artifact distribution posture
  and legal-governing-surface specificity

## Consequences

### Positive

- The current shipping model is now explicit rather than implied.
- The legal protection model matches the technical reality of the
  shipped binary.
- Release operations now have a stable rule for package visibility,
  bundle hosting, and customer onboarding.

### Negative

- Customer onboarding requires access-control steps in addition to
  delivering the artifact.
- If the company later wants public artifact distribution, it must do so
  with a deliberate superseding ADR and updated customer docs.

### Neutral

- Compiled shipping remains worthwhile but is not treated as a legal or
  IP boundary by itself.
- Contracts and runtime-observable behavior remain customer-visible
  surfaces under any option.

## Alternatives considered

- **Option 1: public artifact + private code + EULA.** Rejected for the
  current posture because the product is still using private GHCR and
  controlled delivery as part of the commercial motion.
- **Option 3: public artifact + native/FFI-protected IP-sensitive
  implementation.** Rejected as overkill and not on the roadmap.

## Review triggers

Revisit this ADR if:

- Datacore chooses to move to public artifact distribution
- GHCR package visibility changes from private to public
- customer bundles move to a public download host
- the commercial agreement model changes enough that `EULA.md` is no
  longer the right governing surface
