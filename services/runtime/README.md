# Datacore Runtime

**Datacore** is the product.

Runtime is the customer-run system of record inside the Datacore monorepo.
This source snapshot is MIT licensed; see `LICENSE` and the repository root
README for the public entry point and supported service combinations.

## Naming decisions fixed from day one

| Thing | Chosen name | Why |
| --- | --- | --- |
| Product name | **Datacore** | Customer-facing product name should stay clean |
| Implementation repo | **`datacore-runtime`** | Clear internal repo name during transition |
| Server binary / container service | **`datacore`** | What customers run |
| Default config prefix | **`DATACORE_`** | One environment-variable namespace |
| Default local config/data dir | **`~/.datacore`** | Predictable customer path |
| Docker image | **`DATACORE_IMAGE`** | Operator-selected runtime image; local installs default to `datacore:<version>` and releases may publish to any configured registry |
| Primary install path | **Docker Compose** | Fastest customer-hosted setup |
| Default HTTP/MCP port | **`43123`** | High, product-specific port that avoids common local collisions |

## v1 product scope

Datacore v1 ships three core customer capabilities:

1. **Shared memory** — append-only events, search, audit trail
2. **Warm-start context** — assemble context for a newly started agent
3. **Tasks and handoff** — shared task state and coordination

The implementation also includes two supporting feature services that
sit beside those capabilities in `src/features/`:

- **facts** — projected facts derived from event history
- **questions** — inbox/read-model support over `question` / `answer`
  events for team coordination compatibility

Everything else is secondary to getting those three features working
cleanly in a customer-owned environment.

## Top-level layout

```text
services/runtime/
├── src/
│   ├── app/
│   ├── platform/
│   ├── transport/
│   ├── features/
│   ├── adapters/
│   └── admin/
├── contracts/
├── deploy/
├── examples/
├── docs/
├── tests/
└── scripts/
```

See `docs/architecture/DIRECTORY.md` for the full directory map and the
purpose of each area.

## Product shape

- **MIT-licensed self-hosted software**
- **Customer-run software**, not a library
- **Privacy-first**, not vendor-hosted by default
- **MCP-first**, with HTTP as a supporting surface
- **TypeScript + Bun**, optimizing for ecosystem depth and AI-assisted velocity
- **Docker Compose first**, single-binary packaging later
- **One canonical port**, `43123`, across docs and examples

## First thing to read

Start with `USER-GUIDE.md`. It is the single fresh-start customer guide
for install, first use, and verification.

For customer distribution without source access, ship the release bundle
artifact named `datacore-<version>-customer-bundle.tar.gz`. The bundle
contains the installer, `.env.example`, `docker-compose.yml`, the
bundle guide, and `EULA.md`. The source repository is also available for development and self-hosted builds.

For internal release work, `bun run build:customer-bundle` produces the
same source-free bundle under `dist/customer-bundle/`.

If you are starting the stack from the repo itself rather than from the
customer bundle, use `bun run init`. It generates `.env`, keeps
`POSTGRES_PASSWORD` and `DATACORE_DATABASE_URL` aligned, creates
`docker-compose.yml` if needed, and starts the stack.

The MIT terms are in `LICENSE` and the packaging-compatible `EULA.md`. Release-specific
artifact posture and governing-term pointers live under `RELEASES/`.

`SETUP.md` remains the longer install walkthrough. The shipping bar is
`SETUP.md` §6: the six-box release-bar checklist. The repo's executable
proof is `bun run release-bar` locally or
root `.github/workflows/runtime-release-bar.yml` in CI.

For licensing and distribution posture, including the treatment of the
historical Apache-tagged `v0.1.0` artifact, see
`docs/product/licensing-and-distribution.md`.

For implementation sequencing and build discipline inside this repo, see
`plan.md`.
