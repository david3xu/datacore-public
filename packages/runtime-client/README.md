# Runtime Client Package

Shared Runtime HTTP client mechanics and DTO mappers used by
Coordinator and Gateway.

Ownership:

- shared Runtime transport wrapper
- Shared service config readers
- Absolute HTTP URL parsing
- Runtime CA certificate validation
- Runtime auth/task/team-state/client DTO mappers
- service-facing client entrypoints for Coordinator and Gateway

Supported entrypoints:

- `@datacore/runtime-client`
- `@datacore/runtime-client/config`
- `@datacore/runtime-client/coordinator`
- `@datacore/runtime-client/errors`
- `@datacore/runtime-client/gateway`

Does not own:

- Coordinator workflow policy
- Gateway governance policy
- Runtime server-side business logic
