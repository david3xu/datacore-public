# `src/transport/cli/`

Operator CLI transport for the shipped `datacore` binary.

Current commands live in `src/platform/contracts/cli.ts` and dispatch
through `src/transport/cli/index.ts`. The current operator surface
includes status, migrate, export-events, rotate-key, and diagnose.
