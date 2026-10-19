# Operator Automation and Script Boundaries

Last updated: 2026-10-01

## Purpose

This note defines how Datacore structures operator automation, proof
workflows, packaging helpers, diagnostics, and local-adapter tools.

The earlier concrete directory targets are archived under
`docs/archive/architecture/`. Current structure decisions are governed by
`plan.md`, this boundary policy, and `docs/architecture/code-map.md`.

Short version:

- `scripts/` is a **command entrypoint layer**, not a place for large
  product logic.
- reusable logic belongs in TypeScript modules or workspace packages.
- Bash remains thin glue for shell-native process boundaries.
- external libraries are allowed for commodity mechanics, but Datacore
  lifecycle/workflow truth remains repo-owned.

This design does not change Runtime's role as lifecycle truth owner or
Coordinator's role as workflow dispatcher.

## Current Problem

The repo has grown a large `scripts/` surface because early product work
needed fast operator proof paths:

- product-health and product-doctor gates
- Local Edition build/verify/proof helpers
- memory capture and compression utilities
- front-door and cutover proof scripts
- Claude Desktop / Claude Code config writers and validators
- live inventory and readiness tools
- migration helpers

That was useful for speed, but it creates long-term problems:

1. **Scripts hide product logic.** A root script such as `scripts/product-health.sh` or
   `scripts/product-doctor.sh` has historically hidden validation policy,
   packaging rules, task-draft generation, support-bundle redaction,
   Runtime API clients, or lifecycle assumptions.
2. **Large Bash files become unreviewable.** Once Bash owns JSON, HTTP,
   redaction, task state, or workflow decisions, it becomes fragile and
   hard to test.
3. **Operator logic is hard to reuse.** CI, Local Edition, and support
   tools often need the same behavior but should import a module rather
   than copy shell snippets.
4. **Package boundaries are unclear.** Some automation is stable enough to
   become a package; some should stay script-local until the API settles.
5. **External workflow frameworks could become a false authority.** The
   product already has Runtime lifecycle truth and Coordinator dispatch.

## Boundary Rule

Every automation file should fit exactly one of these roles.

| Layer | Owns | Does not own |
| --- | --- | --- |
| Thin Bash entrypoint | env loading, process setup, command composition, `exec` | JSON policy, HTTP clients, lifecycle decisions, redaction, task generation |
| Script-local TypeScript module | implementation for one operator tool or proof family | cross-service product contracts, service lifecycle truth |
| Workspace package | stable reusable product logic imported by multiple surfaces | service-specific orchestration or local machine assumptions |
| Service code | Runtime/Coordinator/Gateway product-plane behavior | operator packaging, local host config, support bundles |
| Deploy adapter | topology-specific process bridge or packaging adapter | lifecycle truth, task claim semantics, service-plane ownership |
| External library | commodity mechanics | Datacore workflow authority |

## Scripts Policy

`scripts/` stays as the supported operator command namespace, but root
scripts should be reserved for repo-wide primary commands while
family-specific entrypoints can live under `scripts/<family>/`.

A root script may:

- load environment files
- check required binaries
- call repo-local TypeScript entrypoints with `bun`
- call shell-native tools such as `docker`, `tar`, `curl`, `git`, or
  `shasum`
- compose proof lanes in a readable sequence
- preserve stable operator-facing commands for docs and CI

A root script must not grow new maintained product logic for:

- Runtime HTTP client behavior beyond a one-line readiness check
- JSON object projection or validation
- support-bundle redaction policy
- task-draft generation
- lifecycle readiness rules
- worker routing policy
- memory compression logic
- code-host workflow policy

When a script needs those behaviors, create or extend a TypeScript module
and keep the script as a wrapper.

## TypeScript Module Policy

Script-local TypeScript modules are the first promotion step. Use them
when logic is:

- reusable by one command family but not yet a general package
- still changing quickly
- tied to operator-local filesystem layout
- tied to a deploy adapter or support bundle
- easier to test directly with `bun test`

Recommended shapes:

```text
packages/operator-diagnostics/
  product-health.ts
  product-health-guards.ts

packages/memory-tools/
  capture.ts
  compression.ts
  memory-compression-worker.ts
  src/
  tests/
```

Module directories should have one small CLI entrypoint and several
focused implementation modules. If a module grows past roughly 250-350
lines, split by responsibility before adding features.

## Package Promotion Policy

Promote script-local modules into `packages/` only when at least two of
these are true:

- two or more services or deploy adapters import the same logic
- the logic defines a stable product contract or vocabulary
- CI, Local Edition, and operator proofs all need the same implementation
- tests are stable enough to be package-owned
- the module has few local-machine assumptions
- dependency direction stays clean after promotion

Current package promotions from script-local logic:

| Promoted API | Package |
| --- | --- |
| Memory capture/compression primitives | `packages/memory-tools` |
| Product-health/product-doctor task-draft generation | `packages/operator-diagnostics` |
| Support-bundle redaction/scanning | `packages/operator-diagnostics` |
| READY1 snapshot, observation, and disablement preflight tools | `packages/operator-diagnostics` |
| Coordinator cutover report/audit/fallback diagnostics | `packages/operator-diagnostics` |
| Worker runtime task/event update helpers for deploy wrappers | `packages/worker-runtime` |

`DCP-STR7-6` candidate review and disposition:

| Candidate | Current owner | Review |
| --- | --- | --- |
| Runtime HTTP access helpers for operator tools | `packages/operator-diagnostics/src/operator-http.ts` | Keep in `operator-diagnostics`: the stable probes are shared by several operator command families, include unauthenticated readiness checks, and also serve non-Runtime HTTP requests. They are separate from the authenticated Coordinator/Gateway Runtime client API. |
| Script language/static guards | `packages/script-boundary-guards` and `packages/operator-diagnostics/src/doc-guards/` | Already package-backed with stable entrypoints and package-owned tests; no further promotion is needed. |
| PhD vault sync env-file loading | `packages/operator-diagnostics/src/phd-notion-sync/` | Moved the remaining shell env parser into its existing package owner; `scripts/sync-phd-vault-to-notion.sh` is now a thin stable command. |

Do not promote logic into packages just to make the tree look tidy. A
package is an API commitment inside the workspace graph. `check-package-boundaries.sh`
protects the current `operator-diagnostics`, `memory-tools`, and `worker-runtime`
ownership lines.

## External Library Policy

External packages are welcome for commodity mechanics:

- argument parsing
- JSON schema validation
- archive creation/scanning
- globbing and filesystem traversal
- terminal formatting
- OpenAPI / JSON schema tooling
- test utilities

External packages must not own Datacore product truth:

- no generic AI workflow framework becomes the lifecycle engine
- no third-party task runner owns Runtime task phases or review state
- no package duplicates Coordinator dispatch semantics
- no library-specific DSL becomes the source of truth for product
  lifecycle progression

The product workflow is Datacore-specific:

- Runtime owns task and lifecycle truth
- Coordinator follows Runtime state and dispatches workers
- Gateway provides governed model access and passive attribution
- front doors issue explicit Runtime actions
- scripts and operator tools observe, package, and prove these surfaces

## Migration Bundle: `DCP-STR7`

`DCP-STR7` is the proposed structural bundle for operator automation and
script boundaries.

| Task | Area | Goal |
| --- | --- | --- |
| `DCP-STR7-1` | Policy and inventory | Land this design, classify every root script, and add a living inventory of thin wrappers versus implementation modules. |
| `DCP-STR7-2` | Product-doctor modularization | Replace the Python product doctor with modular TypeScript under `packages/operator-diagnostics/` and keep `product-doctor.sh` as the stable wrapper. |
| `DCP-STR7-3` | READY1 tool migration | Landed: `ready1-disable-live-preflight`, `ready1-live-snapshot`, and `ready1-observation` now use package-backed TypeScript modules with thin shell wrappers. |
| `DCP-STR7-4` | Coordinator cutover diagnostics cleanup | Landed: `coordinator-cutover-report.sh`, `cutover-audit-bundle.sh`, and `log-legacy-fallback.sh` now delegate to package-owned TypeScript modules with Bun tests. |
| `DCP-STR7-5` | Script boundary guard | Landed: root static guards now report script inventory, language policy, and doc guard logic through owned TypeScript modules where logic is non-trivial. |
| `DCP-STR7-6` | Package-candidate review | Complete: existing package boundaries were reviewed, unnecessary package splits were rejected, and the remaining Notion env-file logic moved to its existing package owner. |

Recommended order:

1. `DCP-STR7-1`
2. `DCP-STR7-2`
3. `DCP-STR7-3`
4. `DCP-STR7-4`
5. `DCP-STR7-5`
6. `DCP-STR7-6`

## Acceptance Rules

A migration task under this design must:

- preserve the existing stable command name unless deliberately deprecated
- add or preserve focused Bun tests for TypeScript logic
- keep Bash wrappers small where practical
- update docs and product-health gates in the same change
- remove retired Python or Bash exceptions from guards
- avoid changing Runtime/Coordinator/Gateway ownership semantics

A migration task must not:

- replace product semantics with a third-party workflow framework
- move lifecycle truth out of Runtime
- add a new service plane for operator automation
- bury large JSON/HTTP/product logic in shell
- promote code to `packages/` before it has a stable reusable API

## Guard Direction

The repo should eventually enforce these boundaries mechanically:

- language guard: no new Python maintained product logic
- script-size guard: flag large root Bash files unless allowlisted as
  proof orchestrators
- script-content guard: flag new root Bash JSON/HTTP policy hotspots that
  should move to TypeScript
- package-boundary guard: package candidates must expose root entrypoints,
  package-local tests, and `workspace:*` dependencies
- doc-command guard: documented commands must continue to resolve

These guards should be advisory at first, then blocking once the existing
migration exceptions are retired. The maintained source tree now has no Python files.

## Resulting Mental Model

After this cleanup, a developer should be able to answer:

1. **How do I run it?** Use `scripts/*.sh` stable commands.
2. **Where is the logic?** Look in `scripts/<tool>/` or `packages/*`.
3. **Where is product truth?** Runtime, Coordinator, Gateway, and accepted
   ADRs — not shell scripts.
4. **When do I use external libraries?** For mechanics, not Datacore
   workflow authority.
5. **When do I create a package?** When the module becomes a stable API
   imported by multiple owners.
