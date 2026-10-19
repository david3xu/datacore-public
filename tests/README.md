# Tests Directory

This directory is the root home for platform-level tests. It must not contain
product runtime implementation or executable proof harness implementation.

Current state:

- stable root proof commands live under `scripts/` as thin shell facades
- cross-component proof implementations live under top-level `proofs/`
- imported service-local tests still live under the corresponding
  `services/*` trees
- `tests/integration/`, `tests/e2e/`, `tests/compatibility/`, and
  `tests/fixtures/` are the product-root shells for cross-component
  test ownership

Do not read this directory as “all tests moved to root” or as “proof/product
code can live under tests.” The current test model is mixed by design:

- cross-component proof: thin root `scripts/` facades, root workflows, and
  top-level `proofs/` verification harnesses
- service-internal proof: `services/runtime`, `services/coordinator`,
  `services/gateway`

Placement rule: keep only root-level test shells, assertions, fixtures, and
test documentation here. If code drives executable product proofs, it belongs
under top-level `proofs/`. If code is reused by product services, operator
commands, deploy adapters, or packages outside verification, promote it to
the narrowest owning `packages/`, `services/`, `deploy/`, or `scripts/`
owner.
