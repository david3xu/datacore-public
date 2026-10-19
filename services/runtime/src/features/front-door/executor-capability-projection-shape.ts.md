---
node_id: executor-capability-projection-shape
aliases: ["executor-capability-projection-shape"]
up: "[[front-door]]"
code_file: services/runtime/src/features/front-door/executor-capability-projection-shape.ts
kind: projection
layer: front-door
depends_on:
  - packages/runtime-contracts/executor-capability-projection
risk: medium
code_sha: b432d1dd90e0034acfffead275b120e9a8bf83dc
last_verified: 2026-06-14
tags: [front-door, capability-projection-shape]
---

# executor-capability-projection-shape.ts
## Summary
Validates and normalizes an unknown capability-projection payload into the runtime executor capability projection contract used by front-door orchestration.

## Responsibilities
- Establishes the preflight contract for capability-projection payloads by validating required fields and expected types.
- Produces an `ok` projection value only when the payload matches the shape required by the executor capability projection contract.
- Produces a structured `invalid` reason string for unknown/structural mismatches, including a consistent fallback reason.
- Converts a set of allowlist-like fields into a normalized representation (supporting missing vs explicit null vs explicit arrays).
- Provides stable, ISO-based string formatting helpers for preflight timestamps and projection version values.

## Edges
- Depends on / constrains contract `@datacore/runtime-contracts/executor-capability-projection` (imported constants and types).

## Decisions
- Uses `PROJECTION_CONTRACT_V1` as the contract marker embedded into the validated projection output.
- Uses `PREFLIGHT_UNKNOWN_REASON_INVALID_SHAPE` as the shared preflight failure reason for shape/type mismatches.

## Risk / gotchas
- If the imported contract (`PROJECTION_CONTRACT_V1`) changes its expected structure, the validator must be kept consistent or preflight will reject otherwise-intentional payloads.
- The validator is intentionally strict about runtime types (e.g., objects vs arrays, strings, and allowlist array element constraints); changing these rules can break cross-service payload compatibility.
- The allowlist normalization differentiates `null`, `missing`, and `invalid` array entries; downstream logic may rely on this distinction.

## Open the real code when
- Investigating a reported preflight rejection reason for a capability-projection payload.
- Updating the runtime contracts for capability projections (v1->vN) or adjusting the required payload fields.
- Fixing allowlist field normalization discrepancies across coordinator/gateway payload generation.
