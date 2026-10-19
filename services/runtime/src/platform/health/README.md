# `src/platform/health/`

Reserved per `docs/architecture/DIRECTORY.md` ("config, identity, events, pipeline, health"). Health/readiness logic currently lives inline in `src/transport/http/index.ts`; promote here when a second transport (CLI, gRPC, ...) needs the same checks. Until then, empty by design.
