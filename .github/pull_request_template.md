## Summary

- What changed?
- Why is this change needed?

## Affected ownership layers

- [ ] `services/runtime`
- [ ] `services/coordinator`
- [ ] `services/gateway`
- [ ] `packages/*`
- [ ] `scripts/*`
- [ ] `deploy/*`
- [ ] `docs/*`
- [ ] `.github/*`

## Boundary checks

- [ ] Runtime remains the only system of record.
- [ ] Coordinator and Gateway remain Runtime clients.
- [ ] Coordinator and Gateway do not call each other directly.
- [ ] No new maintained code was added under `services/shared/src`.
- [ ] Root shell scripts stayed thin, or this PR explains why not.

## Validation run

List only the commands you actually ran.

- [ ] `bun run test:packages`
- [ ] `bash scripts/check-docs.sh`
- [ ] `bash scripts/product-health.sh --quick`
- [ ] `cd services/runtime && bun run check`
- [ ] `cd services/runtime && DATACORE_TEST_DATABASE_URL=... bun run test:db`
- [ ] `cd services/coordinator && bun run check`
- [ ] `cd services/gateway && bun run check`
- [ ] Focused `bun test <path-to-test-file>`
- [ ] Other:

## Docs, contracts, and release notes

- [ ] No docs or contract updates were needed.
- [ ] `plan.md` was updated because cross-component status or sequencing changed.
- [ ] Authority docs were updated in the same change.
- [ ] `services/runtime/CHANGELOG.md` was updated under `[Unreleased]`.
- [ ] Compatibility manifests or proof surfaces were updated.

## Refactor checklist (if this PR is structural)

- [ ] Public exports, commands, routes, or entrypoints stayed stable, or intentional drift is called out.
- [ ] The hotspot became a thinner router/delegator/composition layer.
- [ ] One coherent boundary was extracted at a time.
- [ ] Dependency direction is cleaner after the change.
- [ ] Drift protection exists through focused tests, export checks, contract tests, or smoke coverage.

## Notes for reviewers

- Risks / edge cases:
- Follow-up work, if any:
