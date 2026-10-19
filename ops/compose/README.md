# Ops Compose

Use this directory only for **ops-only compose material** that supports
operators but is not the supported product topology.

Keep these in `deploy/compose/` instead:

- `docker-compose.platform.yml`
- shipped `*.env.example` files
- generated/local runtime state such as `runtime-data/`
- host bridge runtime state tied to the supported compose flow

Good fits here:

- local operator overlays that are not part of the supported quickstart
- ad hoc compose fragments for internal maintenance work
- compose-side operational notes or inventories that should not become
  product entrypoints
