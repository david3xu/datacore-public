# Worker Fleet Assets

Last updated: 2026-05-10

## Purpose

This directory is the explicit product/deploy home for Datacore worker
fleet assets.

It exists to make worker-facing assets visible without introducing a new
service plane.

Datacore remains a three-service product:

- Runtime — durable truth
- Coordinator — orchestration and dispatch
- Gateway — governed model access

Worker scripts, launcher wrappers, and related deploy assets belong here
as product/deploy assets. They are **not** a `services/worker/` plane.

## Current layout

- `ai-team/`
  - generic AI-team dispatch wrapper
  - Codex resume-capable worker wrapper
  - host-bridge dispatch wrapper used by Coordinator executor profiles
- `compose/`
  - local compose/quickstart worker helper scripts

## Ownership rule

- Coordinator continues to own dispatch behavior and executor selection.
- Runtime continues to own worker truth/read surfaces.
- This directory owns the reusable worker-facing deploy assets and their
  stable product/deploy paths.

## Worker runtime compatibility note

Worker wrappers using `@datacore/worker-runtime` resolve Bun defensively to tolerate constrained process environments where
`HOME` and broad PATH entries may be missing.

Resolution order is:

1. `BUN_BIN` / `BUN`
2. `command -v bun`
3. `${HOME}/.bun/bin/bun` when `HOME` is present
4. `~$(id -un)/.bun/bin/bun` when `HOME` is absent
5. `/usr/local/bin/bun` and `/opt/homebrew/bin/bun`
6. Bun parent process binary (`ps`-based fallback)

If none resolve, wrappers fail with exit `127` and ask operators to set
`BUN_BIN` explicitly.

## Migration note

The worker scripts under this directory are the B1 explicit-layout home.
Legacy paths under:

- `services/coordinator/deploy/ai-team/workers/`
- `services/coordinator/deploy/compose/workers/`

are compatibility wrappers that delegate into this directory.
Treat those legacy locations as compatibility entrypoints only; keep
runtime behavior changes in `deploy/workers/*`.
