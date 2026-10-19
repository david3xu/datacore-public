# ADR 0002 — First real provider adapter

- Status: Accepted
- Date: 2026-04-26

## Context

Gateway Slice 1 deliberately shipped with `mock` only so the Runtime
auth, policy, and audit path could land before choosing a real upstream
surface. Platform-5 now requires one real adapter so Runtime + Gateway
supportability can be proven with actual egress semantics.

The first adapter should satisfy three constraints:

1. exercise a real upstream HTTP contract
2. preserve the Gateway-internal normalized request model
3. avoid prematurely locking the component to one vendor-specific
   control plane

## Decision

Gateway's first real provider adapter is `openai-compatible`.

The adapter:

- sends one normalized prompt as a single chat-completions request
- requires explicit `baseUrl`, `requestPath`, `apiKey`, and timeout
  configuration
- returns output text plus usage metrics from the provider response
- remains one adapter behind the existing provider seam rather than
  changing the Gateway request model

## Consequences

- Gateway can now prove real upstream routing without coupling the repo
  to one hosted vendor
- deployments that expose an OpenAI-compatible surface can adopt Gateway
  first without waiting for vendor-specific adapters
- additional provider adapters remain additive follow-ups rather than a
  rewrite of the core request path
