# Platform Contracts Package

Package-backed home for the narrow platform-shared contract set.

Ownership:

- platform auth contract
- platform audit-event schemas
- package-owned asset resolution metadata for those contracts
- the shared AI worker catalog and worker-run attribution metadata

Supported entrypoints:

- `@datacore/platform-contracts`
- `@datacore/platform-contracts/ai-worker-catalog`
- `@datacore/platform-contracts/assets`

See also:

- `contracts/README.md` for the concrete contract inventory

Does not own:

- Runtime-local HTTP or MCP contracts
- Runtime-local non-platform event schemas
- service-specific lifecycle or transport behavior
