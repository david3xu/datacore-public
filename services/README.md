# Services Directory

This directory contains the internal service implementation trees for
the Datacore product.

Service roles:

- `services/runtime/` — shared memory, tasks, audit, MCP/HTTP system of
  record
- `services/coordinator/` — workflow claiming, dispatch, and execution
  observation
- `services/gateway/` — governed model egress and Runtime-backed policy
  enforcement
- `services/shared/` — the cross-component shared contracts that now
  belong at product scope

Repository rule:

- supported build, proof, CI, and release work now runs from this repo
- these `services/*` trees are the active implementation source path
- historical split repos may remain as lineage or mirrors, but they are
  not the supported execution surface

Important caveat:

- one repo does **not** automatically mean every topology/support claim
  is closed
- support status still follows the compatibility matrix and cutover
  gates, not directory layout alone
