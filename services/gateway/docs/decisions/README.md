# Gateway ADRs

Component-internal architectural decisions for Datacore Gateway.

## Scope rule

This directory holds ADRs that are **scoped to Gateway**: ingress
adapter shapes, provider adapter contracts, policy engine internals,
audit-buffer behavior, etc.

**Cross-component ADRs do not live here.** They live at the platform
level under `../../../../docs/decisions/`
(ADRs 0008-0012).
This is the rule from ADR 0011 ("the matrix is the support contract")
applied to design decisions: cross-component decisions get a platform
authority, not a per-component copy.

## Numbering

Gateway ADRs start at `0001` and are independent of Runtime's and
Coordinator's ADR numbering. The first ADR will likely be the MVP
scope alignment ADR (ingress shape and audit-durability defaults)
referenced in
`../../plan.md`
§"Short-term horizon".
