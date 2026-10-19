# Lifecycle Vocabulary Package

Shared task-lifecycle vocabulary used across Runtime, Coordinator, and
Gateway.

Ownership:

- task phases
- task actions
- review verdict enums
- lifecycle blocker category enums

Supported entrypoints:

- `@datacore/lifecycle-vocabulary`

Does not own:

- service-specific lifecycle rules
- task replay, readiness, or persistence logic
- transport-specific request/response contracts
