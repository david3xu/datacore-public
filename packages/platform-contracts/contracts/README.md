# Platform Contracts

This directory is the active package-backed home for platform-shared
JSON contracts.

Current ownership:

- `auth/_auth.json` is the platform auth contract from ADR 0008
- `audit-events/*.json` are the platform audit-event schemas from ADR
  0009
- Runtime-owned HTTP, MCP, and non-platform event contracts remain
  under `services/runtime/contracts/`

Supported package surface:

- use `@datacore/platform-contracts/assets` to enumerate or resolve
  these assets from code and tooling
- do not hardcode repo-relative walks into
  `packages/platform-contracts/contracts/` from consumers
