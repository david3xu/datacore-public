# ADR 0006 — Compiled Shipping Image and Private Registry Checks

- **Status**: Accepted
- **Date**: 2026-04-25
- **Supersedes**: The interpreted-shipping-image portion of 0005

## Context

ADR 0005 carried forward the interpreted runtime image from the
historical `v0.1.0` release. That kept dev and prod identical, but it
also meant the shipped image copied readable TypeScript source under
`/app/src`.

For a commercial closed-distribution product, private repository
visibility alone is not enough. If the published container can be pulled
by an authorized customer, and that container contains readable source,
then the source is part of the shipped artifact.

The release review therefore raised two coupled requirements:

1. the published GHCR package must remain private and be re-checked on
   every release
2. the shipped customer image should not contain readable TypeScript
   source in the first place

The codebase already had the `bun build --compile` path wired in
`package.json`; what was missing was the runtime-asset path work and the
decision to actually ship that compiled path.

## Decision

Future customer images ship the **compiled runtime binary** by default.

The default Dockerfile target now:

- runs `bun run build`
- copies the compiled binary into the final image
- copies only the runtime assets still needed at startup:
  - `contracts/`
  - `package.json`
  - Postgres `schema.sql`
- omits `/app/src` from the shipped image

The Dockerfile retains a named **`runtime-source`** target for local
troubleshooting and development comparisons, but that target is not the
customer shipping artifact.

Release discipline also changes:

- the GHCR package visibility must be re-checked before tagging
- customer access is granted through explicit private-package access plus
  authenticated `docker login ghcr.io`

## Consequences

### Positive

- Shipping the container no longer ships readable TypeScript source.
- The commercial posture is enforced structurally, not just by private
  repository settings.
- The compiled path is now a proven release artifact rather than a
  speculative future option.

### Negative

- Runtime asset loading can no longer assume source-relative paths only;
  the runtime must support both source and compiled layouts.
- The Dockerfile is slightly more complex because it now carries both a
  debug target and the shipping target.

### Neutral

- `contracts/` remain external runtime assets. The compiled binary is
  not treated as a single-file bundle that embeds contracts.
- Package visibility still matters. Removing source from the image does
  not remove the need for controlled registry access.

## Alternatives considered

- **Keep interpreted shipping image + private GHCR only.** Rejected
  because that still ships source to anyone who can pull the image.
- **Compile and embed every asset into one binary.** Rejected for now.
  The current runtime already has a stable contracts/ asset model, and
  copying those assets alongside the compiled binary is the narrower
  change.
- **Separate Dockerfile for compiled mode.** Rejected because the final
  shipping choice should live in the primary Dockerfile, not in a second
  artifact that can drift.

## Review triggers

Revisit this ADR if:

- contracts become fully embedded into the compiled binary and the
  external `contracts/` directory is no longer needed
- a customer support workflow requires the interpreted image as the
  primary shipped artifact again
- registry distribution moves away from private GHCR delivery
