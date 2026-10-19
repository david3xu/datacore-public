# ADR 0004 — Runtime Container Image and License

- **Status**: Superseded
- **Date**: 2026-04-25
- **Superseded by**: 0005

## Context

This ADR governed the repository through the historical `v0.1.0`
release. It is retained as the historical record for that release.
ADR 0005 supersedes it for future releases.

`docs/architecture/DIRECTORY.md` deferred two decisions out of v1
scope under "Deliberately excluded from v1 (with reason)": no
`LICENSE` file and no `Dockerfile`, both flagged as "real decisions
that should be made once, not guessed." `deploy/compose/docker-compose.example.yml`
references `ghcr.io/david3xu/datacore:latest`, an image that does
not exist; without a Dockerfile, no customer can `docker compose up`
the product.

These two deferrals are now blocking five of the six release-bar
boxes in `SETUP.md` §6. This ADR resolves them together because they
are coupled: the published container needs an OCI license label, and
the license choice constrains how the runtime can be redistributed.

## Decision

Adopt **Apache License 2.0** for the runtime, and ship a **multi-stage
Bun-on-Alpine Dockerfile** that runs the source under `bun run`.

### License — Apache-2.0

Permissive license with explicit patent grant. Standard for
customer-installed open infrastructure (Kubernetes, Terraform's pre-BUSL
period, etcd, OpenTelemetry, dozens more). Compatible with both
internal customer use and downstream redistribution. Includes a clear
trademark non-grant which is correct for the locked-name "Datacore"
posture in `DIRECTORY.md`.

Rejected alternatives:

- **MIT** — simpler text but no patent grant. For a product touching
  customer data, the explicit patent grant in Apache-2.0 is worth the
  extra clauses.
- **BUSL-1.1** — source-available with a delayed "change date" before
  it converts to a permissive license. Used by HashiCorp, CockroachDB,
  Sentry. Reserves commercial-redistribution rights to the producer.
  Rejected for v1.0 because (a) the v1 product is customer-installed
  and customer-owned by design — see `PRIVACY.md`, "data custody" —
  so reserving commercial rights against customer use cuts against
  that posture, and (b) BUSL adoption is a notable shipping signal
  that should follow product-market fit rather than precede it.
- **Proprietary** — closed-source distribution. Rejected because it
  contradicts the customer-owned, vendor-light story in `vision.md`
  and would require a separate SLA/support model the team is not
  staffed for.

### Dockerfile — multi-stage Bun-on-Alpine, interpreted

Two stages, both `oven/bun:1.3-alpine`:

1. **Build stage.** Installs deps from `package.json` + `bun.lock`,
   copies `src/`, `contracts/`, `tsconfig.json`, runs `bun run
   typecheck` as a startup-feasibility smoke check (catches malformed
   contracts, missing schemas, broken imports at build time rather
   than at first `docker run`).
2. **Runtime stage.** `apk add curl tini`, copies the populated
   `/app` from the build stage, drops to the `bun` user (uid 1000),
   `EXPOSE 43123`, `ENTRYPOINT ["/sbin/tini", "--"]`,
   `CMD ["bun", "run", "src/index.ts"]`. Image-level
   `HEALTHCHECK` calls `/health` so a standalone `docker run`
   without compose still gets liveness signaling.

Three sub-decisions worth recording:

#### Interpret rather than compile

`package.json` already exposes `bun build --compile` via the `build`
script. The shipped image runs `bun src/index.ts` instead.
Reasoning:

- `src/platform/validation/index.ts` and
  `src/platform/contracts/mcp-tools.ts` resolve `contracts/`
  paths relative to their source location via
  `new URL("./...", import.meta.url)`. This works in both the dev
  loop and an interpreted container; it does not survive
  `--compile` without verifying that Bun's bundler embeds JSON
  assets at the same relative path. Verifying that is real work
  with a real failure mode and no urgent benefit.
- The size delta between an alpine-with-bun image (~80 MB) and a
  compiled-binary image is small in absolute terms. The startup
  delta (interpret cost) is also small (~50 ms).
- Compiling is a worthwhile v1.1 image variant once we have a
  customer install in production we want to optimize. Until then,
  interpret keeps dev and prod identical, which is more valuable.

#### Alpine, not distroless

`gcr.io/distroless/cc-debian12` would be smaller and have less
attack surface, but distroless has no shell. The compose
healthcheck shells out to `curl`; there is no built-in healthcheck
mechanism in distroless. Adding `curl` and a shell to a distroless
base defeats the purpose. Alpine + `curl` + `tini` is the
honest choice for a v1 image where `docker exec` debugging is
still expected.

Customers who want distroless can build their own; the Dockerfile
is in the repo.

#### Non-root by default

Image runs as `bun:bun` (uid 1000:1000), the user the upstream Bun
image already creates. The compose volume `datacore-data` mounts at
`/var/lib/datacore`; the build stage `chown`s that path so the
non-root runtime can write there. Customers running `docker run`
with arbitrary volume mounts will need to ensure those paths are
writable by uid 1000 — this is documented in `SETUP.md`.

## Consequences

### Positive

- Compose works end-to-end the moment the image is built and
  published. `docker compose up` resolves the image reference in
  `docker-compose.example.yml` and the runtime starts.
- The `LICENSE` file lets a customer's legal review move forward
  without ad-hoc emails. Apache-2.0 is the lowest-friction answer
  to "what is this licensed under."
- The OCI image label `org.opencontainers.image.licenses=Apache-2.0`
  surfaces the license to every image scanner and registry UI
  without anyone having to look it up.

### Negative

- `bun.lock` is now a required release artifact. That is correct for
  reproducibility, but it means a contributor cannot build from a dirty
  or half-updated dependency state — missing or out-of-sync lockfiles
  now fail loudly instead of falling back to a best-effort install.
- The image runs the runtime under interpretation, not from a
  compiled binary. Cold-start latency is slightly higher than the
  compiled path. Acceptable for v1; revisit when an operator hits
  it.
- Apache-2.0 is permissive enough that a competitor could fork and
  resell. This is a deliberate trade — the product story is
  "customer-installed and customer-owned," and a restrictive
  license would contradict it.

### Neutral

- The Dockerfile is in the repo root, not under `deploy/`.
  Convention: the Dockerfile is the runtime's primary build
  artifact, equal in standing to `package.json`. `deploy/`
  describes deployment topologies (compose, terraform, …) — a
  Dockerfile is not a deployment topology.
- The OCI image label uses the GitHub URL
  `https://github.com/david3xu/datacore-runtime`. The repo is
  not yet public; the label is correct as documentation of intent
  and will resolve once the repo publishes.

## Alternatives considered

### Alternative bases

- `gcr.io/distroless/cc-debian12`: smaller, more secure, but no
  shell breaks the compose healthcheck and `docker exec`
  debugging. Rejected for v1.
- `oven/bun:1.3-debian-slim`: glibc instead of musl, broader
  native-module compatibility. Larger (~150 MB vs ~80 MB).
  Rejected because the runtime has zero native dependencies that
  benefit from glibc; alpine is the smaller honest choice.

### Alternative compile path

`bun build --compile --target=bun --outfile dist/datacore`
produces a single binary. Rejected for v1 because schema-loader
path resolution under `--compile` is unverified, and v1 has no
operational reason to optimize startup cost. Reserved for a v1.1
image variant.

### Alternative license

See the rejected-alternatives list under "Decision — License"
above.

## References

- `docs/architecture/DIRECTORY.md` — "Deliberately excluded from v1
  (with reason)" lists both deferrals this ADR resolves
- `docs/product/v1-scope.md` — release scope this ADR unblocks
- `docs/product/vision.md` and `PRIVACY.md` — customer-owned,
  vendor-light posture that drove the license choice
- `deploy/compose/docker-compose.example.yml` — references the
  image this Dockerfile builds

## Review triggers

Revisit this ADR if:

- A customer reports a startup failure traceable to interpreted
  execution that would not occur under `bun build --compile`. Then
  reconsider the compile-vs-interpret trade.
- Apache-2.0 collides with a real customer requirement (e.g.
  vendor-managed customers requiring BUSL terms for a managed
  install). Then a license-change ADR is the right path; do not
  edit this one.
- Distroless gains a healthcheck mechanism that does not require a
  shell. Then the alpine-vs-distroless trade reopens.
- The image grows past a meaningful threshold (~250 MB) and the
  base-image choice becomes the lever to bring it back down.
