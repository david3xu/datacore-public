# Datacore

Datacore gives AI tools and workers shared memory, durable task state and an
auditable record of work across sessions. It is a self-hosted TypeScript/Bun
platform with MCP and HTTP interfaces and PostgreSQL storage.

## Services

| Service | Responsibility |
| --- | --- |
| Runtime | System of record for memory, tasks, evidence, search and audit events. |
| Coordinator | Claims work, dispatches workers, manages retries and records outcomes through Runtime. |
| Gateway | Governs model access through identity and allowlist policies and records usage through Runtime. |

Runtime is the system of record. Coordinator and Gateway are Runtime clients.
Supported combinations are defined by the checked-in compatibility manifests:
[Runtime/Coordinator](services/coordinator/compatibility/runtime-coordinator.json),
[Runtime/Gateway](services/gateway/compatibility/runtime-gateway.json) and
[full platform](compatibility/full-platform.json). A runnable demonstration
does not establish support for an unpromoted combination.

## Development

Requirements: Bun (the exact workspace version is in `package.json`), Docker
with Compose for container-backed proofs, and PostgreSQL for database tests.

```sh
bun run install:workspace
bun run test:packages
bash scripts/product-health.sh --quick
```

For configuration and startup, read the
[install guide](docs/operations/install-to-usage-guide.md) and `.env.example`.
Create your own credentials and review deployment targets before starting
services. No live configuration, accounts or event databases are included.
The root `docker-compose.yml` is the developer entry point; Local Edition
is a separate optional packaging surface.

## Documentation

- [Documentation map](docs/documentation-map.md)
- [Architecture](docs/architecture/component-interaction-model.md)
- [Implementation status and sequencing](plan.md)
- [Runtime setup](services/runtime/SETUP.md)
- [Public source release decision](docs/decisions/0030-mit-public-source-snapshot.md)

This source snapshot excludes private research/application files, live
operator records and the original private Git history. It preserves the
product source, contracts, tests and reusable deployment templates.

## License

[MIT](LICENSE). Third-party dependencies retain their respective licenses.
Previously distributed artifacts retain their original release terms.
