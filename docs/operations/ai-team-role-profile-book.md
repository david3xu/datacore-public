# AI Team Role Profile Book

Last updated: 2026-10-05

## Purpose

This is the consolidated role profile book for Datacore's AI-assisted
software lifecycle team. It explains each role's identity shape, ownership
boundary, MCP tool bundle, operating rules, and escalation path.

Use this with:

- `docs/operations/ai-team-role-allocation.md` for the current hosted worker
  roster; Local Edition compatibility identities are noted where relevant;
- `docs/operations/ai-team-role-runbooks.md` for session-level routines;
- `docs/operations/role-scoped-tool-bundles.md` for exact MCP tool-bundle
  membership.

## Core role model

Datacore is a Runtime-first lifecycle platform. Roles do not own truth; they
write evidence into Runtime. Coordinator routes work from Runtime state, and
Gateway governs model egress. Tool bundles enforce least privilege so a role
can do its job without inheriting unrelated lifecycle powers.

| Role profile | Identity pattern | MCP bundle | Owns | Must not own |
| --- | --- | --- | --- | --- |
| Front door | `claude-desktop-local`, other non-operator `claude*` sessions | `front_door` | Human-facing planning, briefing, task shaping, next action, lifecycle start, worker wake. | Raw lifecycle repair, implementation, review judgment, team coordination internals. |
| Implementation worker | `agy@...`, `claude-worker@...`, `codex-worker@...`, `worker-main` compatibility | `implementation_worker` | Code/doc implementation, rework, evidence updates, send-to-review handoff. | Final approval, review verdict authority, Coordinator routing. |
| Review worker | `agy-review@...`, `claude-review@...`, `codex-review@...`, `reviewer-main` compatibility | `review_worker` | Review, QA, critique, approval/rework verdicts, review evidence. | Silent implementation patches, team routing, lifecycle recovery outside review authority. |
| Coordinator operator | `coordinator*` | `coordinator_operator` | Claim/release/continue/wake diagnostics, queue inspection, dispatch visibility. | Product implementation, review judgment, human-facing front-door decisions. |
| Lifecycle operator | `lifecycle-operator`, `lifecycle-operator@...`, `recovery-operator`, `recovery-operator@...`, Local Edition Claude Code `claude-code-lifecycle-operator...` | `lifecycle_operator` | Stuck lifecycle recovery: wake/continue repair, review-verdict repair, terminal status repair after evidence is present. | Normal front-door planning, implementation, review, or broad event fabrication. |
| Graph specialist | identities containing `graph`, `extractor:*` | `graph_specialist` | Graph registration, graph event capture, graph reads, gap/history/snapshot checks. | Task lifecycle closure or review approval. |
| Memory specialist | identities containing `memory` | `memory_specialist` | Facts, questions, search, compression candidates, memory/task evidence updates. | Implementation/review ownership or Coordinator routing. |
| Gateway agent | `datacore-gateway` | service API, not an MCP team role | Governed model egress, model policy, audit emission. | Human front-door work, task assignment, implementation, review, coordination. |
| Fallback worker identity | `worker-main` | compatibility worker grant | Legacy/local worker-token compatibility only. | New user-facing assignment or durable role semantics. |

## Lifecycle responsibility matrix

| Lifecycle phase | Primary owner | Supporting roles | Required handoff evidence |
| --- | --- | --- | --- |
| Research | Front door or assigned specialist | Memory specialist, graph specialist | Source/version capture, decision impact, freshness note when required. |
| Design / decision | Front door or explicit design specialist | Review worker for design review when needed | `decision_ref`, linked planning ledger, or documented blocker. |
| Implementation | Implementation worker | Memory/graph specialists for evidence capture | Task update, changed files, relevant checks, required evidence keys. |
| Review | Review worker | Front door for user-facing decision context | Review verdict with approve/rework/escalate and evidence. |
| Rework | Implementation worker | Review worker for follow-up verdict | Rework evidence linked to review findings. |
| Release / close | Front door prepares; Runtime enforces | Lifecycle operator only for stuck closure repair | Required evidence, review verdict, linked lesson/decision when required. |
| Operation / learning | Memory specialist or front door | Graph specialist | Promoted lessons, facts, questions, and evidence references. |

## Profile details

### Front door

The front door is the human-facing Datacore control role. It starts lifecycle
work, reads briefings, shapes tasks, asks for next actions, and wakes workers
only after Runtime readiness is clear.

Use the front door when the human asks what to do next, which worker should
act, whether a task is blocked, or how to start a new lifecycle thread. Do
not use it to forge review verdicts, terminal status updates, or raw recovery
events. If the correct next action needs `continue_task`,
`record_review_verdict`, or direct terminal `update_task` repair, escalate to
the lifecycle operator.

### Implementation worker

The implementation worker changes the repository or artifact under task
control. It reads task context, linked decisions, blockers, and required
evidence before editing. It updates Runtime with concrete evidence and hands
off to review when review is required.

Implementation workers should not self-approve. Passing tests is evidence,
not approval. When review requests rework, the implementation worker owns the
fix and must preserve the review-to-rework evidence chain.

### Review worker

The review worker independently evaluates implementation or design evidence.
It records a verdict, requests rework, or escalates when the work does not
meet the task contract, accepted ADRs, security boundaries, or validation
requirements.

Review workers should not silently patch implementation. If a reviewer must
make changes, create or assign a separate implementation/rework task instead
of blending review authority with implementation authority.

### Coordinator operator

The Coordinator operator profile is for workflow-plane operations: claims,
releases, dispatch visibility, wake/continue diagnostics, and queue state. It
helps explain why work did or did not route.

Coordinator operator authority is not product authorship. It should not make
code changes or review judgments just because it can see the queue.

### Lifecycle operator

The lifecycle operator is a trusted recovery role for stuck lifecycle state.
It exists so front-door identities can stay safe while operational repair
remains possible.

Use it only when Runtime already has enough evidence but the lifecycle loop is
stuck because a verdict, continuation, wake, or terminal task status did not
land correctly. It may repair `record_review_verdict`, `continue_task`,
`wake_worker`, and direct `update_task` status transitions. It must not create
success-shaped closure when evidence is missing.

### Graph specialist

The graph specialist captures and audits project graph evidence: graph
events, gaps, histories, neighborhoods, snapshots, and graph registration. It
supports discovery, traceability, and architecture memory.

Graph specialists do not close tasks or approve reviews. They provide graph
evidence that other lifecycle roles can cite.

### Memory specialist

The memory specialist manages facts, questions, search, compression
candidates, and reusable lessons. It keeps Datacore memory structured and
evidence-backed instead of turning chat history into unscoped memory.

Memory specialists may update task evidence when capturing memory-related
outcomes, but they do not own implementation, review, or dispatch.

### Gateway agent

The Gateway agent is a control-plane service role. It enforces model egress
policy and writes audit evidence. It is not a human-facing assistant, worker,
reviewer, or Coordinator replacement.

## Escalation rules

Escalate rather than widening a role when:

1. front-door work needs raw lifecycle repair: use `lifecycle_operator`;
2. implementation needs approval: create or use a review task for
   `review_worker`;
3. review finds defects: request rework for `implementation_worker`;
4. routing fails: inspect Coordinator/operator state instead of assigning
   work to service identities;
5. memory or graph evidence is missing: assign the relevant specialist rather
   than asking an implementation worker to invent it;
6. Gateway policy blocks model egress: fix policy/config or caller identity,
   not task lifecycle state.

## Assignment checklist

Before assigning or waking work, confirm:

1. the task has an explicit `project`;
2. the task phase matches the target role;
3. the target identity maps to the expected MCP bundle;
4. required decisions, evidence gates, or workspace intent are present;
5. Coordinator has an executor profile for the target identity when dispatch
   is expected;
6. the role can complete the next action without crossing its "must not own"
   boundary.
