# Ops Env

Use this directory only for **ops-only environment material** that helps
operators manage Datacore but is not the main supported copy-from
template.

Keep these outside `ops/env/`:

- root `.env.example`
- `deploy/compose/*.env.example`
- generated runtime `.env` files

Good fits here:

- operator-only reference templates
- local override examples that are intentionally not product defaults
- environment migration notes that accompany cutover work
