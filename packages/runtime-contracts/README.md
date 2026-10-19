# Runtime Contracts Package

Shared Runtime path constants, wire contracts, and pure response
mappers used across services and tooling.

Ownership:

- Runtime HTTP path and MCP JSON-RPC version constants
- shared Runtime DTO shapes
- pure Runtime response-mapping helpers

Supported entrypoints:

- `@datacore/runtime-contracts`
- `@datacore/runtime-contracts/json`
- `@datacore/runtime-contracts/executor-capability-projection`
- `@datacore/runtime-contracts/role-skills`
- `@datacore/runtime-contracts/runtime-client-contracts`
- `@datacore/runtime-contracts/runtime-http-paths`
- `@datacore/runtime-contracts/runtime-mcp`
- `@datacore/runtime-contracts/event-schemas` — generated from Runtime's
  event schemas and supported event, task, and graph type lists; also owns the
  task-scoped workflow prefix predicate shared by Runtime, Coordinator,
  diagnostics, proofs, and the test-support mock.
- `@datacore/runtime-contracts/event-preconditions` — shared checks for event
  type, project scope, and server-owned envelope fields.
- `@datacore/runtime-contracts/event-normalization` — shared envelope and
  task-context normalization used before validation and storage.
- `@datacore/runtime-contracts/schema-validation` — shared JSON Schema
  registry used to validate Runtime-owned contracts consistently.
- `@datacore/runtime-contracts/schema-assets` — shared generated Runtime event
  and package-owned platform schema assets used by Runtime and test support.
- `@datacore/runtime-contracts/worker-fleet-state`

The root entrypoint contains the shared Runtime HTTP paths and client DTOs.
MCP tools, role grants, executor projections, JSON helpers, schema handling,
and worker-fleet contracts use their dedicated subpaths.

Does not own:

- Runtime transport dispatch logic
- Runtime persistence or lifecycle services
- service-specific orchestration behavior
