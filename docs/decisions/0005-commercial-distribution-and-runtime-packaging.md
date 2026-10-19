> Historical decision. [ADR 0030](0030-mit-public-source-snapshot.md) governs this MIT source snapshot. The text below records the former distribution posture.

# ADR 0005 — Commercial Distribution and Runtime Packaging

- **Status**: Superseded for the public source snapshot by ADR 0030
- **Date**: 2026-04-25
- **Supersedes**: 0004
- **Superseded by**: 0007

## Context

The runtime repository reached engineering release readiness and shipped
`v0.1.0`, but the repository's legal and product-definition surfaces
still described the product as Apache-licensed runtime software.

That contradicted the product-side design stance that Datacore is a
commercial proprietary product. The conflict was visible in:

- `package.json` license metadata
- the root `LICENSE` file
- `SECURITY.md`
- `README.md`
- ADR 0004
- the OCI image license label in `Dockerfile`

The repository needs one explicit answer to two coupled questions:

1. Is Datacore an open-source runtime or a commercial self-hosted product?
2. Does changing the answer reopen the runtime packaging decision from
   ADR 0004?

The correct answer is that the product posture changes; the runtime
packaging decision does not.

## Decision

Datacore is a **commercial self-hosted product** distributed under
proprietary commercial terms.

For future releases:

- the repository license metadata is `UNLICENSED`
- the root `LICENSE` file becomes a proprietary rights notice
- customer rights come from a separate written commercial agreement
- customer-facing docs describe Datacore as commercial self-hosted
  software, not open-source runtime infrastructure
- the OCI image metadata uses a proprietary license reference instead of
  Apache-2.0

The runtime packaging decision from ADR 0004 remains in force:

- multi-stage Bun-on-Alpine Dockerfile
- interpreted runtime path (`bun src/index.ts` in the container) for shipped images
- non-root runtime user
- `tini` PID 1
- healthcheck-enabled container image

### Historical release treatment

The already-published `v0.1.0` tag and artifacts remain the historical
Apache-tagged release.

This ADR does **not** claim to retroactively relabel that historical
artifact. Instead:

- this repository's current proprietary posture governs unreleased work
  after `v0.1.0`
- future releases follow this ADR unless a later tagged release states
  otherwise
- release notes and customer communications must explicitly acknowledge
  the transition whenever relevant

## Consequences

### Positive

- The runtime repo now matches the actual product definition: commercial,
  customer-run, privacy-first software.
- Customer-facing docs stop sending conflicting signals about whether
  forking and redistribution are expected.
- The engineering/runtime packaging choice remains stable; this ADR does
  not force a new container strategy.

### Negative

- The repo now depends on a separate commercial agreement outside the
  repository for the full legal terms of use.
- The already-published `v0.1.0` artifact creates a permanent historical
  split between one Apache-tagged release and later proprietary releases.
- A future release process must check not only technical proof but also
  commercial distribution posture, including image visibility and access
  control.

### Neutral

- MCP remains the integration protocol; "open protocol" does not imply
  "open-source implementation."
- Customer-hosted deployment remains the product posture. Moving from
  Apache to commercial terms does not change the privacy or custody
  model.

## Alternatives considered

- **Keep Apache-2.0 for future releases.** Rejected because it
  contradicts the intended commercial product definition.
- **Adopt a source-available license such as BUSL.** Rejected because
  the intended posture here is not "public source with restrictions" but
  controlled commercial distribution.
- **Split the repo into an open-source core and proprietary add-ons.**
  Rejected because the product boundary has not been designed that way,
  and inventing that split now would be speculative architecture.

## References

- `docs/product/vision.md`
- `docs/product/v1-scope.md`
- `docs/product/licensing-and-distribution.md`
- `docs/design/product/privacy-first-deployment.md` in the sibling
  design tree
- ADR 0004 for the historical `v0.1.0` release record

## Review triggers

Revisit this ADR if:

- the company chooses to publish part of the runtime under public-source
  or source-available terms
- customer distribution moves from controlled image delivery to another
  artifact model
- a legal/commercial review requires a different repository-level
  marker than `UNLICENSED`
- the historical `v0.1.0` Apache-tagged release requires an explicit
  support or sunset policy beyond the note recorded here
