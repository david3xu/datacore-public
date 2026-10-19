# Datacore Refactor PR Review Checklist

Last updated: 2026-05-09

Use this checklist for structural refactor PRs in the Datacore
workspace. It is the short review companion to
`docs/architecture/hotspot-refactor-playbook.md`.

## Scope and ownership

- [ ] The hotspot and its owner are explicit.
- [ ] The change stays in the narrowest correct layer:
  - `services/*` for service-owned behavior
  - `packages/*` for stable shared surfaces
  - `scripts/*` only for thin entrypoints
- [ ] The refactor does not reintroduce code under `services/shared/src`.

## Boundary protection

- [ ] Runtime remains the only system of record.
- [ ] Coordinator and Gateway remain Runtime clients.
- [ ] Coordinator and Gateway do not call each other directly.
- [ ] Runtime lifecycle enforcement did not leak into packages or shell.
- [ ] Shell wrappers stayed thin.

## Public-surface stability

- [ ] Public exports, entrypoints, routes, commands, or module paths stayed stable, or the PR clearly calls out intentional changes.
- [ ] Contract-shaped behavior is protected by tests or parity coverage.
- [ ] Important drift risks are covered by export, contract, or smoke tests.

## Structural quality

- [ ] The original hotspot is now a thin router, delegator, or composition layer.
- [ ] One coherent boundary was extracted at a time.
- [ ] The resulting modules have clearer responsibility than before.
- [ ] Dependency direction is cleaner and does not loop back upward into the old hotspot.

## Verification

- [ ] The narrowest relevant tests were run after each extraction step.
- [ ] The relevant service or package verification lane is green.
- [ ] DB-backed Runtime changes also ran `bun run test:db` or `bun run check:db`.
- [ ] Docs changes ran `bash scripts/check-docs.sh`.
- [ ] Broader operator-surface changes ran the appropriate product-health lane when needed.

## Closure

- [ ] External behavior is unchanged unless the PR intentionally changes it.
- [ ] New ownership is obvious to the next editor.
- [ ] Required docs, changelog, or authority-map updates are included.
- [ ] The change is small enough to review and revert by boundary if needed.
