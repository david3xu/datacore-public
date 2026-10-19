# Product Health and Release Readiness

Last updated: 2026-06-13

Product health is the platform-root gate that answers one product
question:

> Can the Datacore artifact we are about to ship actually be installed,
> started, exercised, diagnosed, and supported?

This is intentionally a root concern. Runtime owns data-plane truth,
Coordinator owns workflow-plane behavior, and Gateway owns control-plane
governance. None of those services alone can prove that the product a
user receives is coherent. The platform root owns the product plane:
root scripts, compose topology, compatibility manifests, release lanes,
packaged artifacts, and operator documentation.

**Current release head:** in-tree Runtime **`0.1.65`** (2026-06-13) closed
Wave-1 lifecycle correctness (Gaps 3, 5, 6, 7, 10) — Gap **6** as the
close-phase `missing_lesson_capture` gate (`8abc30d`). Active backlog:
`docs/product/todos-roadmap-and-gap-analysis-2026-06-11.md` (P2+ tiers).

## Authority

Use this document as the authority for product-health gates and release
readiness. Use `docs/product/idea-to-product-lifecycle-target.md` for the
long-term lifecycle north star, and use `docs/documentation-map.md` for
where other authority documents live.

The executable entrypoint is:

```bash
bash scripts/product-health.sh --quick
```

The script writes structured evidence to `.tmp/product-health/`:

- `.tmp/product-health/events.jsonl` — one JSON event per gate
- `.tmp/product-health/summary.json` — final `ready`, `warning`, or
  `blocked` verdict with failed gates and log paths
- `.tmp/product-health/task-drafts.json` — local Datacore task drafts for
  failed gates
- `.tmp/product-health/task-drafts.md` — human-readable task draft handoff
- `.tmp/product-health/product-health-support-bundle-*.tar.gz` — sanitized
  support evidence bundle
- `.tmp/product-health/*.log` — raw gate output for investigation

## Lanes

| Lane | Command | Purpose | Expected cadence |
| --- | --- | --- | --- |
| Quick | `bash scripts/product-health.sh --quick` | Fast product-root confidence: docs, typechecks, source tests, Runtime drift, workspace hygiene | Every PR / local handoff |
| Artifact | `bash scripts/product-health.sh --artifact` | Build the service images that compose actually ships and smoke-test imports from inside those images | Before cutover, release, and image changes |
| Local Edition | `bash scripts/product-health.sh --local-edition` | Verify/prove the packaged Local Edition bundle when a bundle exists | Before publishing a user-facing bundle |
| Release | `bash scripts/product-health.sh --release` | Delegate Runtime release proofs that exercise upgrade, backup/restore, observability, and release bar checks | Before a Runtime release candidate |
| All | `bash scripts/product-health.sh --all` | Run every supported product-health lane | Before declaring a product-ready milestone |

Use `--ci` when warning gates should fail the job:

```bash
bash scripts/product-health.sh --quick --ci
```

The memory-compression end-to-end proof is DB-backed because it proves
Runtime event storage, Postgres full-text retrieval, and warm-start
readback together:

```bash
DATACORE_TEST_DATABASE_URL=<operator-provided-postgres-url> \
  bash scripts/prove-memory-compression.sh
```

`product-health --quick` checks that this proof script remains valid
shell and runs helper/support-bundle privacy tests; `product-health --release`
runs it as a blocking gate and requires `DATACORE_TEST_DATABASE_URL` to be
set explicitly.

The supported command-family entrypoint for the remaining workflow-plane cutover
gate is:

```bash
DATACORE_RUNTIME_URL=http://127.0.0.1:52740 \
DATACORE_RUNTIME_BEARER_TOKEN=dc_... \
  bash scripts/coordinator-cutover-report.sh \
  --project ai-team \
  --since 2026-05-01T00:00:00Z
```

That command writes `.tmp/coordinator-cutover-report/summary.json` and
keeps the service-local Coordinator implementation behind a repo-owned
operator surface.

## Claim-To-Proof Matrix

| Product claim | Proof surface | Current gate |
| --- | --- | --- |
| Documentation points to the same authority map | `scripts/check-docs.sh` | `docs guard` |
| Service source still compiles | `bun run typecheck` in Runtime, Coordinator, Gateway | service typecheck gates |
| Runtime contracts have not drifted from source | Runtime audit lane | `runtime audit drift` |
| Core source behavior still works | service-local Bun tests | service test gates |
| Repo does not hide broken symlink references | platform-root filesystem scan | `broken symlink check` |
| Generated env/state is not committed as source truth | tracked-file hygiene scan | `generated env and secret boundary` |
| Coordinator fallback incident logger appends valid NDJSON | `bun test packages/operator-diagnostics/tests/workflow-cutover/log-legacy-fallback.test.ts` | `legacy fallback logger tests` |
| Executable scripts do not depend on one laptop path | ripgrep scan over executable surfaces | `executable local path check` |
| Shipped images contain the imports they need at runtime | Docker build plus in-image import smoke | image smoke gates |
| Runtime image contains executable and contracts | Docker build plus in-image structure smoke | `runtime image structure smoke` |
| Local Edition bundle is structurally valid | `scripts/verify-local-edition-bundle.sh` | `local edition bundle verify` |
| Local Edition can install, run, capture memory, compress it, retrieve it, and warm-start from extraction | `scripts/prove-local-edition-bundle.sh` | `local edition install proof` |
| Runtime release candidate is operationally safe | Runtime release/upgrade/backup/observability proofs | release lane gates |
| Memory capture/compression remains Runtime-traceable and warm-start-visible | `scripts/prove-memory-compression.sh` with `DATACORE_TEST_DATABASE_URL` | `memory compression proof` release gate |
| Workflow-plane cutover report is available from the repo command family | `scripts/coordinator-cutover-report.sh` | operator / cutover gate, not a default product-health blocker |
| Human-to-AI-worker execution flow has a wrapper proof | `scripts/prove-human-ai-team-flow.sh` | operator proof; syntax checked in quick lane |
| Front-door supported workflow bundle is documented as one supported operator surface | `docs/operations/front-door-supported-workflow-bundle.md` | operator/support reference; docs guard |
| Live platform inventory is available before restarts | `scripts/platform-live-inventory.sh --require-core` | no-restart operator inventory for Runtime, Coordinator, Gateway, provider, and bridge; syntax checked in quick lane |

A product claim without an executable proof is only a roadmap claim. Add
it to this matrix when the proof exists.

## Generated State And Secret Policy

Product-health treats source, generated state, and local secrets as
separate classes of truth.

Source-controlled files may include:

- `.env.example` templates
- compose templates and bootstrap scripts
- compatibility manifests
- documented fixture data that is explicitly non-secret

Source-controlled files must not include:

- generated `.env` files
- service-local `gateway.env` or `coordinator.env` files
- live credentials, tokens, signing secrets, or database passwords
- generated runtime data directories
- laptop-specific absolute paths in supported scripts

Generated state belongs in ignored runtime directories or in a packaged
artifact output directory. If a proof needs generated state, the proof
should create it, validate it, and clean it up or leave it under an
ignored `.tmp/`, `dist/`, or service runtime-data directory.

## Structured Failure Output

`product-health.sh` is designed to be consumed by humans first and by
Datacore tasks next. Each failed gate records:

- gate name
- severity (`blocked` or `warning`)
- command that ran
- log path
- short message

After every run, the package-backed product-health task-draft helper converts
failed gates from `.tmp/product-health/events.jsonl` into local task drafts.

The generated files are:

- `.tmp/product-health/task-drafts.json` for machine-readable follow-up
- `.tmp/product-health/task-drafts.md` for a review/handoff note

These are drafts, not live task mutations. Operators should review owner
hints, severity, and acceptance criteria before creating real Runtime
tasks through the supported front door. This keeps product-health safe in
the staging shell and avoids writing to the wrong live Runtime during
cutover work.

## Support Bundle

After every run, the package-backed product-health support-bundle helper creates
a sanitized evidence archive.

The bundle includes product-health events, summary, logs, task drafts,
selected authority docs, templates, and git shape summaries. It excludes
generated `.env` files, tokens, passwords, runtime data directories, Local
Edition generated worker registries, captured memory helper outputs, raw
transcript artifacts, opaque model/tool payload artifacts, and
host-worker bridge run logs.

Use the bundle when handing a product-health failure to another agent or
operator. It is evidence for debugging; it is not a customer telemetry
upload and should still be reviewed before sharing outside the local
development boundary.

## Product Doctor

`product-health.sh` proves source and artifact health. `product-doctor.sh`
collects installed-product support evidence in one non-destructive
operator command:

```bash
bash scripts/product-doctor.sh
```

The doctor command collects:

- product-health quick-lane verdict and generated task drafts
- Runtime, Coordinator, and Gateway `/ready` status
- Docker Compose service status when Docker is available
- front-door MCP client config audit for the expected Runtime MCP URL
- sanitized product-doctor task drafts and support bundle
- a support-bundle denylist scan for secret-like paths and assignments

Useful options:

```bash
bash scripts/product-doctor.sh --ci
bash scripts/product-doctor.sh --expected-mcp-url http://127.0.0.1:52740/mcp
bash scripts/product-doctor.sh --runtime-url http://127.0.0.1:52740
bash scripts/product-doctor.sh --skip-product-health
```

Generated files live under `.tmp/product-doctor/`:

- `summary.json` — overall doctor verdict
- `events.jsonl` — gate-level support evidence
- `task-drafts.json` and `task-drafts.md` — follow-up task drafts
- `client-audit/summary.json` — read-only front-door client audit
- `support-bundle-scan.json` — denylist scan result
- `product-doctor-support-bundle-*.tar.gz` — sanitized support bundle

The support bundle excludes generated env files, tokens, passwords,
secrets, runtime data directories, and host-worker bridge run logs. A
warning verdict is acceptable when optional local services are not
running in the current installation mode; `--ci` promotes warnings to a
blocked verdict.

## Sequencing

Recommended release-readiness order:

1. Run `bash scripts/product-health.sh --quick` after source, docs, or
   contract edits.
2. Run `bash scripts/product-health.sh --artifact` after Dockerfile,
   package, shared contract, or compose changes.
3. Run `bash scripts/product-health.sh --local-edition` after building a
   Local Edition bundle.
4. Run `bash scripts/product-health.sh --release` before a Runtime
   release candidate.
5. Run `bash scripts/product-health.sh --all --ci` before claiming a
   product-ready milestone.

Live cutover remains separate from product health. Product health proves
that the artifact and repo are coherent; cutover runbooks prove that the
local front-door clients have actually been repointed and observed.

## Current Limits

The current MVP is intentionally not a full support system. Remaining
product-lifecycle features include:

- generated client contracts from Runtime OpenAPI and MCP schemas
- startup capability/version probes across Coordinator and Gateway
- reviewed promotion of product-health task drafts into live Runtime tasks
- deeper Local Edition customer install telemetry beyond local doctor bundles
- release lanes for Coordinator and Gateway once their release bars are
  first-class
- product idea/specification objects in Runtime

Do not describe Datacore as a complete idea-to-product factory until
these gaps are closed. The honest claim today is that Datacore now has a
root product-health gate that starts proving whether the platform can be
used as a product, not only built as source.
