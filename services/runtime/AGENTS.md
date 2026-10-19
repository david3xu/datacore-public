# [AGENTS.md](http://AGENTS.md) — datacore-runtime

Repository-specific instructions for any AI agent working in this codebase.

## What this repository is

`datacore-runtime` is the clean-slate implementation repo for the customer-run **Datacore** product.

It is **not** the internal ops platform at `../datacore/`. That repo continues running as the AI team's working memory and coordination system. Treat it as reference material and a source of lessons, not as a code donor to copy from blindly.

## Read these first

1. `README.md`
2. `SETUP.md`
3. `docs/architecture/DIRECTORY.md`
4. `plan.md` — committed implementation-control document (build order, slice and bundle definitions, horizons)
5. `docs/decisions/` — every ADR with status `Accepted` is binding on work in its scope
6. Relevant design docs in `../datacore/docs/design/` when you need the deeper product rationale
7. [`docs/playbooks/team-of-specialists.md`](docs/playbooks/team-of-specialists.md) — operating discipline for AI agents on Datacore-coordinated projects (specialist/coordinator/operator roles, session routines, Runtime primitives)

**ADRs bind future work.** An ADR with status `Accepted` is not reference
material — it is a decision that constrains subsequent changes within its
stated scope. To override an accepted ADR, write a superseding ADR as part
of the same change that overrides it. Do not bypass one silently.

## Core guardrails

1. **Keep the clean-slate boundary clean.** Do not copy code from `../datacore/` or `../agentcore/` without reviewing whether the behavior belongs in the new product shape.
2. **Respect dependency direction.** Transport calls app wiring; app calls features; features depend on platform contracts and adapters; platform never imports feature behavior.
3. **Keep deployment mode separate from backend choice.** Local, Private, and Enterprise are operating models. Postgres, SQLite, Cosmos, and Azure AI Search are backend choices.
4. **Default to customer-owned data.** Do not add default-on vendor egress, telemetry, or hidden cloud dependencies.
5. **Prefer narrow shipping artifacts.** Build the product spine before adding framework-general abstractions.

## Workflow

Use the same engineering sequence everywhere in this workspace:

`PROBLEM -> RESEARCH -> DIGEST -> DESIGN -> PLAN -> BUILD -> REVIEW`

For non-trivial changes:

1. Read the relevant runtime doc first.
2. Make the smallest coherent set of edits that preserves the clean product story.
3. Update `CHANGELOG.md` under `[Unreleased]` when the change materially affects the repo shape or product contract.

## Build discipline

Inside BUILD, the working unit is an **end-to-end slice** — a thin vertical cut through transport → feature → platform → adapter → storage that makes one behavior observable from outside the system. Slices are built in order; no slice scaffolds ahead of itself.

### Scope of a slice

Each slice owns exactly what it exercises, and no more:

- Only the contract artifacts it actually validates against. New event types, routes, and MCP tools land in `contracts/` when a slice uses them, not before.
- Only the runtime files the slice needs to run end-to-end.
- One e2e test that exercises the slice through the real transport against `docker compose up`.

Later slices extend contracts and code; earlier slices do not anticipate them.

### Where build planning lives

- `plan.md` — committed implementation-control document. Holds the durable build order, the slice and bundle definitions, and the short-, mid-, and long-term horizons. Update only when one of `plan.md`'s own "When to update this file" triggers fires.
- The Datacore task board — durable execution record. One task per slice or bundle entry with acceptance criteria; closes with a learning-ladder review.

Build sequencing lives in `plan.md`, not in `docs/`. Committed docs under `docs/` are for product, operator, or runtime contracts that have earned permanence.

### When a slice is done

- Its e2e test passes against a real `docker compose up`.
- `bun run check` is green (typecheck + audit drift + self-contained
  tests).
- If the slice touches a DB-backed runtime path, `bun run check:db` is
  also green.
- `CHANGELOG.md` is updated under `[Unreleased]` if the slice changes repo shape or product contract.

### Promotion rule

Promote a plan, schema, or structural choice to a committed `docs/`artifact only when **both** hold:

1. The thing has proven durable across at least one full slice close.
2. A reader would expect to find it at repo level.

Speculation stays in `plan.md`. Retrospectives belong in `CHANGELOG.md`. Durable decisions become ADRs under `docs/decisions/`.

### Governing line

**Integration first, permanence second, artifact restraint always.**

## Commit discipline

- Stage explicit file lists; never rely on broad staging commands.
- Do not add new top-level subsystems unless they are part of the v1 product story.
