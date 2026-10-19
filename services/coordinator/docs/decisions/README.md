# Coordinator ADRs

Component-internal architectural decisions for Datacore Coordinator.

## Scope rule

This directory holds ADRs that are **scoped to Coordinator**:
internal subsystem boundaries, executor adapter contracts,
Coordinator-side configuration shape, retry semantics, etc.

**Cross-component ADRs do not live here.** They live at the platform
level under `../../../../docs/decisions/`
(ADRs 0008-0012).
This is the rule from ADR 0011 ("the matrix is the support contract")
applied to design decisions: cross-component decisions get a platform
authority, not a per-component copy.

## Numbering

Coordinator ADRs start at `0001` and are independent of Runtime's ADR
numbering.

- `0001` — Coordinator MVP scope
