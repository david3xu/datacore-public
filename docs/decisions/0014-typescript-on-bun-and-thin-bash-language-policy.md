# ADR 0014 — TypeScript-on-Bun and Thin Bash Language Policy

- **Status**: Accepted
- **Date**: 2026-05-03
- **Supersedes**: none

## Context

Datacore is now a product monorepo with three service planes, shared
workspace packages, root proof scripts, Local Edition packaging, and
host-side worker adapters.

The maintained product code has accumulated three implementation
languages:

- TypeScript for Runtime, Coordinator, Gateway, workspace packages, and
  service tests
- Bash for compose/bootstrap/proof wrappers
- Python for host adapters, operator diagnostics, product-health
  helpers, memory utilities, and their tests

The TypeScript path is governed by Bun, strict typecheck, workspace
package boundaries, and service-local tests. The Python path is mostly
stdlib-only and pragmatic, but it has no equivalent typecheck, package
boundary, dependency policy, or product-health language guard. Leaving
that split implicit makes every new tool a fresh debate about whether it
belongs in Python, Bash, TypeScript, scripts, deploy, packages, or a
service tree.

## Decision

Datacore adopts **TypeScript-on-Bun plus thin Bash** as the maintained
product-code language policy.

### TypeScript

TypeScript is the only language for maintained product logic:

- service code
- shared packages
- Runtime/Coordinator/Gateway clients and adapters
- product-health and product-doctor logic
- memory transformation logic
- host-worker bridge logic once the bridge is promoted out of its
  current migration-exception state
- contract validation, JSON shaping, HTTP retries, redaction, task/event
  shaping, and long branching logic

TypeScript code runs under the repo-root Bun workspace and participates
in the root package graph.

### Bash

Bash remains allowed only for thin process boundaries:

- compose orchestration
- environment bootstrap
- short executable wrappers that call a TypeScript entrypoint
- compatibility shims that must run before Bun is available
- shell syntax gates for existing shell scripts

Bash should not absorb Python product logic. If a tool parses JSON,
performs HTTP retries, validates contracts, redacts files, writes task or
event payloads, or contains meaningful branching logic, the target is
TypeScript, not Bash.

### Python

Python is no longer an allowed language for new maintained product logic.

Existing Python files are migration exceptions only. They may be edited
to keep the current product working, but new product functionality should
not be added in Python unless a superseding ADR explicitly grants a new
exception.

Generated, temporary, or local-only Python files under ignored local
state such as `.tmp/` are outside this ADR. They do not define product
language policy and must not be committed.

## Current migration exceptions

There are currently no maintained Python files accepted by this policy. New product logic remains TypeScript-on-Bun plus thin Bash unless a superseding ADR grants an explicit exception.

## Enforcement

A product-health language guard must fail when committed product paths add
Python files outside the migration-exception list. The guard is not proof
that migration is complete; it prevents the exception list from growing.

The exception list should shrink over time. Removing a Python file from
the repo should remove it from the guard in the same change.

## Migration sequence

1. Keep the exception list empty for maintained source files.
2. The host worker bridge, READY1 tools, memory utilities, product doctor,
   worker-presence updater, and legacy fallback logger have moved to
   TypeScript-on-Bun; do not add new Python without a superseding ADR.
3. Migrate remaining inline Python in Bash operator tools next, starting
   with release-readiness and Local Edition install surfaces.
4. Preserve thin Bash wrappers for stable operator command names while
   moving reusable parsing, JSON, and validation logic into TypeScript
   modules.

## Consequences

### Positive

- Product logic converges on one typed language, one package graph, and
  one test runner.
- New contributors do not need to infer language policy from accidents of
  history.
- Product-health can prevent new Python drift immediately without waiting
  for the migration to finish.
- Bash stays useful where shell is the natural boundary but stops growing
  into application logic.

### Negative

- Operator hosts that run migrated tools need Bun available.
- The repo carries a migration-exception list until all existing Python is
  retired.
- Some currently small Python scripts may become slightly more verbose in
  TypeScript.

## Review triggers

Revisit this ADR if:

- a supported deploy environment cannot reasonably run Bun for operator
  tools
- a host adapter needs a Python-only capability that cannot be replaced
  with Bun or a small native executable
- the exception list becomes non-empty again without a superseding ADR
- Bash wrappers start accumulating JSON/HTTP/product logic that should be
  TypeScript
