# Ops Migrations

Use this directory for **ops-owned migration materials** that support
cutover, rollback, and transition management without becoming supported
user commands.

Good fits here:

- operator checklists or inventories that back a migration window
- rollback payloads or notes kept with the ops surface
- one-off transition helpers that should not graduate into stable command
  entrypoints
- historical migration verification helpers kept for audit or replay of a
  completed import/cutover step

Current example:

- `runtime-import-dry-run.sh` — historical Runtime import verification helper
  retained after the Runtime import moved into archive history

Supported operator commands still belong under root `scripts/` or an owned
script family. Do not move a stable user-facing command into `ops/`.
