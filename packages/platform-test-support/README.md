# Platform Test Support Package

Shared test-only helpers for cross-service Runtime contract proofs.

Ownership:

- reusable mock Runtime server support
- test fixtures that exercise shared Runtime client/contract behavior

Supported entrypoints:

- `@datacore/platform-test-support` — the shared `walkFiles` utility used by
  test and repository-guard code
- `@datacore/platform-test-support/mock-runtime` — the mock Runtime server
  used by cross-service integration tests

Does not own:

- production Runtime behavior
- service-specific integration orchestration
- broad fake implementations that replace end-to-end Runtime proofs
