# Ops Directory

This directory owns **ops-only** product-root assets that support running
Datacore but are not product source, package API, deploy adapter source,
or supported user entrypoints.

Current boundary:

- the active operator entrypoint is still the repo root:
  - `docker-compose.yml`
  - `.env.example`
  - `scripts/bootstrap-platform.sh`
- supported deploy topology assets stay under `deploy/`
- supported operator commands stay under `scripts/`
- shared implementation should be promoted to `packages/`

That means `ops/` is real structure, but it should stay narrow:

- use `ops/compose/` for ops-only compose fragments or local overlays that
  are not the supported product topology
- use `ops/env/` for ops-only env templates that are not the main
  copy-from examples
- use `ops/monitoring/` for dashboards, alerts, and observability assets
  that support operations without becoming shipped product source
- use `ops/migrations/` for operator migration inventories, cutover aids,
  and rollback materials that are not user-facing commands

Do **not** move code here just because it feels operational. If it is:

- a supported command, keep it in `scripts/`
- a supported deploy asset, keep it in `deploy/`
- reusable implementation, move it to `packages/`
