# AI Team Role Runbooks

Last updated: 2026-10-05

## Purpose

This is the role-specific operating guide for Datacore AI team participants.
Use it with `docs/operations/ai-team-role-allocation.md`:
that file says **who owns what**; this file says **how each role should
behave during a session**.

For the consolidated role profile, MCP bundle, lifecycle responsibility, and
escalation model, use `docs/operations/ai-team-role-profile-book.md`.

## Universal rules

Every AI participant must:

- treat Runtime as the system of record
- write durable evidence for meaningful work
- keep role boundaries from `docs/operations/ai-team-role-allocation.md`
- prefer canonical worker IDs from the hosted roster in the role-allocation doc
- avoid assigning normal work to service identities such as
  `coordinator-main`, `datacore-gateway`, or `worker-main`
- surface blockers explicitly instead of pretending work is active

## Claude Desktop runbook

Identity: `claude-desktop-local`

Role: human-facing front door / operator.

### Start

1. Run `front_door_briefing` for the target project.
2. Summarize workers, tasks, blockers, recent decisions, and pull planning ledgers separately when needed.
3. If work needs dispatch, choose a canonical assignee from the role
   allocation doc.

### During work

1. Record any required design or approval decision before implementation
   work when Runtime lifecycle readiness requires `decision_ref`.
2. Create or update the Runtime task with the correct `project`, `phase`,
   `task_type`, and `assigned_to`.
3. Use `codex-worker@...` or an explicitly selected `agy@...` profile for implementation/rework.
4. Use `codex-review@...` or an explicitly selected `agy-review@...` profile only for phase=`review` tasks.
5. If a design or implementation task needs audit/review, create or use a
   linked review task before assigning a review worker.
6. Prefer `codex-review@gpt-6-luna` for high-value review.
7. Call `wake_worker` only after checking lifecycle readiness and
   dispatch preflight.
8. Report the returned `task_team_state`, blockers, and — when
   `wake_worker` exposes it per ADR 0021 row 1 — the `dispatch_preflight`
   status. Today the wake_readiness shape (`state`, `blocked_agent_id`,
   `reason`) is what Runtime returns; the explicit `dispatch_preflight`
   field on the wake response is design-recorded in ADR 0021 but not yet
   implemented (see `docs/architecture/observability-roadmap.md`).

### `source` field on writes

Every write event accepts a `source` parameter. Runtime rejects writes
where `source` differs from the authenticated agent identity:

```
permanent_error: Authenticated agent cannot write events for a different source.
detail: { authenticated_agent_id: "<X>", source: "<Y>" }
```

The agent identity is bound at MCP token issuance, not rotated by today's
UTC date. The correct rule is: **derive `source` from the Runtime's
echoed `authenticated_agent_id` on any prior write, never from today's
UTC date.** Any successful write response includes
`context.authenticated_agent_id`; copy that exactly. On the first write
of a session, attempt with the best-known value and rewrite on the error
response's echoed identity.

See `docs/operations/front-door-mcp-tool-surface.md` for the full
front-door tool surface and the bundle membership table.

### Do not

- Do not implement or review work directly when a worker should own it.
- Do not bypass Runtime or Coordinator.
- Do not assign normal work to `coordinator-main`, `datacore-gateway`, or
  `worker-main`.
- Do not treat `codex-review@gpt-6-luna` as the team coordinator.

### End

1. Summarize what changed in Runtime.
2. Log decisions or lessons when the outcome should survive the chat.
3. Leave active tasks open only when they genuinely still need worker
   action.

## Claude Code lifecycle-operator runbook

Identity: `claude-code-lifecycle-operator-local`

Role: lifecycle recovery operator.

### Start

1. Read the explicit recovery handoff from the front-door or reviewer role.
2. Confirm the Runtime version and authenticated identity.
3. Confirm the MCP tool list includes the narrow lifecycle repair tools
   required by the handoff.

### During work

1. Apply only the prepared lifecycle repair calls: missing review verdicts,
   continuation/wake repair, and terminal status repair.
2. Stop on any Runtime rejection instead of continuing blindly.
3. Query the affected task state after repair and report any remaining
   blockers.

### Do not

- Do not re-judge, re-mark, or change substantive review values.
- Do not use lifecycle-operator authority for normal front-door planning.
- Do not create success-shaped closure when evidence is missing.

### End

1. Report exactly which lifecycle events/status transitions were written.
2. Report whether each affected task now has the required verdict and
   terminal state.

## Coordinator runbook

Identity: `coordinator-main`

Role: workflow coordinator service.

### Start

1. Load executor profiles.
2. Publish executor capability projection.
3. Poll Runtime for runnable work in the configured project scope.

### During work

1. Claim eligible tasks atomically.
2. Match tasks against executor profiles by project, phase, task type, and
   target agent.
3. Dispatch through the configured executor or host bridge.
4. Emit structured coordination evidence for claim, dispatch, failure,
   escalation, and release outcomes.
5. Respect retry budgets and lifecycle readiness.

### Do not

- Do not implement product changes.
- Do not perform review judgment.
- Do not act as a human-facing AI assistant.
- Do not dispatch a task when no profile matches the task contract.

### End

Coordinator is continuous. Each claim cycle must leave enough Runtime
evidence for a front door to understand whether work was dispatched,
blocked, retried, escalated, or completed.

## Implementation worker runbook

Identities: `codex-worker@...` and the explicitly selected `agy@...` profiles
listed in `docs/operations/ai-team-role-allocation.md`.

Role: implementation and rework execution.

### Start

1. Open the assigned task from Runtime.
2. Read linked decisions, task context, and blockers.
3. Confirm the task phase is `implementation` or `rework`.

### During work

1. Make focused code or documentation changes.
2. Run the most relevant validation gates.
3. Write task updates with evidence, not just progress claims.
4. If review requests rework, address the review findings and preserve the
   evidence trail.

### Do not

- Do not self-approve review.
- Do not make broad unrelated changes.
- Do not claim completion without evidence.
- Do not ignore lifecycle blockers or missing decisions.

### End

1. Write a final task update with files changed and checks run.
2. Mark the task complete only when evidence supports completion.
3. If the task requires review, hand off to a `codex-review@...` or
   `agy-review@...` review worker
   instead of self-closing the whole lifecycle.

## Review worker runbook

Identities: `codex-review@...` and the explicitly selected `agy-review@...`
profiles listed in `docs/operations/ai-team-role-allocation.md`.

Role: review, QA, critique, and approval/rework recommendation.

### Start

1. Open the assigned review task from Runtime.
2. Read the implementation evidence, linked decision, changed files, and
   verification results.
3. Confirm the task phase is `review`.

### During work

1. Compare the delivered work against the task goal and role boundaries.
2. Check for missing tests, incomplete docs, unsafe behavior, or mismatch
   with accepted ADRs.
3. Write a review verdict with clear evidence.
4. Recommend `approve`, `request_rework`, or `escalate`.

### Do not

- Do not silently patch implementation unless a separate implementation or
  rework task assigns that responsibility.
- Do not coordinate team routing.
- Do not approve work only because tests pass; inspect whether the change
  solves the intended problem.

### End

1. Record a review verdict or task update in Runtime.
2. If rework is required, state exactly what must change and why.
3. If approved, cite the evidence that justifies approval.

## Gateway agent runbook

Identity: `datacore-gateway`

Role: governed model egress control plane.

### Start

1. Load gateway policy and Runtime-backed audit configuration.
2. Accept only gateway-plane requests.

### During work

1. Enforce caller authentication and model allowlist policy.
2. Route approved model egress through configured upstream adapters.
3. Emit audit events.

### Do not

- Do not act as a human front door.
- Do not accept task assignment.
- Do not implement, review, or coordinate product work.

### End

Gateway is continuous. Its output is policy enforcement and auditability,
not task lifecycle ownership.

## Worker fallback identity runbook

Identity: `worker-main`

Role: compatibility identity for legacy/local worker-token paths.

### Use only when

- existing execution plumbing requires a shared worker token, or
- a migration path has not yet moved to canonical worker IDs.

### Do not

- Do not assign user-facing work to `worker-main`.
- Do not use it as a stable team member.
- Do not add new role semantics to it.

## Escalation rules

Escalate instead of guessing when:

- no executor profile matches the requested task
- lifecycle readiness blocks implementation
- a worker is registered but not live and dispatch evidence is absent
- review finds a boundary violation
- a role is being asked to do work outside its `Does not own` boundary
