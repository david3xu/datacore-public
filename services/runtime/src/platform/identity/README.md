# `src/platform/identity/`

Per-agent authentication and authorization primitives for Datacore Runtime.

This layer owns:

- bearer-token digesting and verification
- fixed scope vocabulary (`events:*`, `tasks:*`, `facts:*`, `forward_identity`, `admin`)
- the legacy shared-key bootstrap path
- source/effective-agent enforcement for authenticated writes
- forwarded-identity handling for trusted proxies via `X-Datacore-Forwarded-Agent`

It does **not** own transport parsing for request bodies or any project-level authorization model yet.
