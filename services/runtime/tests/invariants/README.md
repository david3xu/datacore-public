# `tests/invariants/` — invariant regression tests

## Purpose

Every invariant the repo states in prose should also be asserted as a test.
A written rule catches nothing on its own — a contributor can skim past it.
A test that fails when the rule is violated catches the violation at CI time,
regardless of whether the contributor ever read the rule.

This directory exists because the slice 1–6 review
(`docs/archive/reviews/issues/slices-1-6-issues.md`) surfaced several invariants
that the repo states but does not enforce — append-only events, single
source of truth for the event-type enum, published schemas actually
enforced at append, every runtime route reflected in OpenAPI. Each of those
is one test away from being CI-enforced instead of review-enforced.

## Layout

- `static/` — invariants checkable by reading source files. No server, no
  database. Always runnable.
- `runtime/` — invariants that require the runtime to be up and Postgres
  to be reachable. Follows the same `DATACORE_TEST_DATABASE_URL` contract
  as `tests/e2e/`.

## Convention: enforced vs pending

Each test file sits in one of two states, both valid:

### Enforced

The invariant is live. The test passes. It acts as a regression gate — if a
future change breaks the invariant, CI fails.

### Pending

The invariant is stated (in `AGENTS.md`, an ADR, the architecture docs, or
a review issue) but not yet structurally enforced. The test is written to
the invariant's finished shape and marked `test.skip` with a one-line TODO
pointing at the tracking issue ID (e.g. `// TODO(H2): enable when
append-only is enforced at DB level`).

Pending tests are not aspirational stubs. They are the exact test the
enforcement work must make green. When the invariant ships, the fix is to
delete `.skip`, not to rewrite the test.

## Adding a new invariant test

1. Identify the invariant and where it is stated (ADR, doc, review issue).
2. Decide whether it is currently enforced or pending.
3. Place the file under `static/` or `runtime/` accordingly.
4. Header-comment the file with: the invariant in one sentence, the source
   doc it comes from, and the tracking issue ID if pending.
5. If pending, use `test.skip` with a TODO referencing the issue ID.

## Relationship to other test kinds

- `tests/platform/` — unit tests for platform primitives.
- `tests/e2e/` — slice acceptance proofs (one feature, full vertical).
- `tests/invariants/` — cross-slice rules that must hold forever,
  independent of any specific feature.

An invariant test never replaces an e2e test. They guard different things:
e2e proves a feature works; invariant proves the shape of the system is
preserved.
