# ADR 0009 — Platform Audit Event Vocabulary for Coordinator and Gateway

- **Status**: Accepted
- **Date**: 2026-04-26
- **Supersedes**: none

## Context
Datacore Runtime's shipped event vocabulary is intentionally small:
`note`, `conversation`, `session_briefing`, `decision`, `lesson`,
`question`, `answer`, and the `task_*` lifecycle events.

That vocabulary is sufficient for Runtime as a standalone product, but
the platform design now adds two new components:

1. **Datacore Coordinator** — claims work, dispatches executors,
   observes failures, and escalates when automation cannot continue.
2. **Datacore Gateway** — authenticates callers, evaluates model egress
   policy, forwards allowed traffic, and records governance/usage
   outcomes.

ADR 0008 closes the identity problem: Runtime can now verify which
component or agent wrote a request. That is necessary, but not
sufficient. If Coordinator and Gateway write their core behavior as
generic `note` events, the platform loses three things:

- **Queryable audit semantics.** "Was this task claimed?" and "Which
  policy denied this request?" become prose-search problems instead of
  schema-backed reads.
- **Surface discipline.** Each component would invent its own log text,
  which is exactly the drift ADR 0003 tries to prevent on public
  surfaces.
- **Additive evolution.** Runtime's event model allows new event types
  as additive minor-version changes. Platform behavior should use that
  mechanism rather than overloading human-oriented event types.

The platform interaction model already implies the minimum
Coordinator/Gateway audit families. This ADR turns that design intent
into a proposed runtime vocabulary extension.

## Decision

Datacore Runtime will add an explicit **platform audit vocabulary** for
Coordinator and Gateway behavior. These event types are additive to the
existing v1 event model; they do not replace `task_*`, `decision`,
`lesson`, `question`, or `answer`.

### Coordinator event types

| Type | Purpose | Required context focus |
| --- | --- | --- |
| `coordination_claimed` | Coordinator acquired the right to work a runnable unit | `work_kind`, `work_id`, `lease_id`, `attempt` |
| `coordination_dispatched` | Coordinator handed work to a specific executor | `work_kind`, `work_id`, `lease_id`, `executor_id`, `attempt` |
| `coordination_failed` | Dispatch or observed execution failed before successful handoff/closure | `work_kind`, `work_id`, `lease_id`, `executor_id`, `attempt`, `failure_class` |
| `coordination_escalated` | Automation intentionally handed the work to a human/operator/manual path | `work_kind`, `work_id`, `lease_id`, `escalation_reason` |

### Gateway event types

| Type | Purpose | Required context focus |
| --- | --- | --- |
| `gateway_request_recorded` | Gateway accepted an attributable request for policy evaluation / provider routing | `request_id`, `effective_agent`, `provider`, `model` |
| `gateway_policy_denied` | Gateway blocked a request before egress | `request_id`, `effective_agent`, `provider`, `model`, `policy_rule_id`, `denial_reason` |
| `gateway_usage_recorded` | Gateway recorded billable usage for an allowed request | `request_id`, `effective_agent`, `provider`, `model`, `usage` |
| `gateway_redaction_applied` | Gateway transformed payload content before egress under a configured redaction rule | `request_id`, `effective_agent`, `redaction_profile` |

### Shared rules

- Every platform audit event still uses the normal event envelope:
  `project`, `source`, `type`, `content`, optional `context`.
- `source` remains the verified writing identity from ADR 0008.
- Where a proxy acts for another agent, `context.effective_agent` and
  `context.proxy_agent` are both recorded when relevant.
- `content` stays human-readable, but the primary machine meaning lives
  in `context` and the event type itself.
- Platform audit events are written to Runtime's append-only event log
  and validated by published schemas under
  `packages/platform-contracts/contracts/audit-events/`.

### Deliberate omissions

- **No `coordination_completed`.** Successful work closure remains
  visible through the worker's own `task_complete`, `answer`, or other
  domain event. Coordinator's audit job is claim / dispatch / failure /
  escalation, not duplicating the worker's domain success record.
- **No generic `gateway_allowed`.** `gateway_request_recorded` covers
  admitted requests, and `gateway_usage_recorded` covers the measurable
  result of successful upstream traffic.
- **No replacement of `note` / `decision` / `lesson`.** Coordinator and
  Gateway may still write those for human-oriented commentary, but not
  as the primary audit record of core platform behavior.

## Required surface

Acceptance of this ADR requires one Runtime slice that adds:

- event schemas under `packages/platform-contracts/contracts/audit-events/` for the
  eight platform audit event types
- vocabulary extension in `src/platform/events/types.ts`
- validator coverage through the shared Ajv path used by HTTP and MCP
- at least one e2e proving a Coordinator-style event append and one e2e
  proving a Gateway-style event append
- updated event-model documentation naming the new platform audit
  vocabulary and its relationship to existing task/activity events

## Relationship to other ADRs

- **ADR 0003** — the new platform event types are published contracts,
  so they must flow through the same contract-authority path as the
  existing event schemas.
- **ADR 0008** — verified identity is what makes Coordinator and Gateway
  audit events attributable rather than declarative.
- **Future deploy-topology / compatibility ADRs** — those depend on the
  platform's audit semantics being stable enough to observe cross-
  component behavior consistently.

## Consequences

### Positive

- Coordinator and Gateway behavior becomes queryable without relying on
  prose conventions.
- Platform operators can distinguish workflow-plane and control-plane
  behavior from human/team memory events.
- The event log remains the single audit source rather than forcing
  separate Coordinator/Gateway audit stores.

### Negative

- The controlled event vocabulary grows, which raises the cost of schema
  review and requires discipline to avoid speculative types.
- Gateway traffic may generate meaningful event volume; customers who
  route all model traffic through Gateway will store more events than a
  Runtime-only deployment.

### Neutral

- Existing Runtime-only deployments are unaffected until they adopt
  Coordinator or Gateway or start emitting the new types themselves.
- The new types are additive; they do not require changing existing
  event payloads or queries for the v1 vocabulary.

## Alternatives considered

- **Use `note` or `conversation` for all platform audit.** Rejected.
  Too prose-oriented, weakly queryable, and guaranteed to drift between
  components.
- **Overload `task_*` for Coordinator and Gateway behavior.** Rejected.
  Task lifecycle describes domain work state, not workflow-plane claims
  or control-plane denials.
- **Keep Gateway/Coordinator audit outside Runtime.** Rejected. That
  would split the platform audit trail across products and undermine the
  design goal that Runtime remains the durable source of truth.

## References

- `docs/architecture/component-interaction-model.md` — platform-level
  interaction model and role boundaries
- `../../services/runtime/docs/architecture/event-model.md` —
  current event envelope and additive evolution rules
- `../../services/runtime/src/platform/events/types.ts` —
  current controlled runtime vocabulary
- ADR 0008 — verified identity for platform actors

## Review triggers

Revisit this ADR if:

- Coordinator needs a success/finalization event that cannot be cleanly
  inferred from worker-owned domain events
- Gateway proves that `gateway_request_recorded` and
  `gateway_usage_recorded` should collapse into one type for throughput
  or operator simplicity
- a future component besides Coordinator or Gateway needs its own
  reserved audit vocabulary family
