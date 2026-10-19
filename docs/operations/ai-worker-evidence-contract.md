# AI Worker Evidence Contract

Last updated: 2026-06-13

## Purpose

This is the `DCP-AUTO1-4` worker-facing evidence contract for Datacore
AI workers.

It defines what a worker must write back to Runtime before Claude
Desktop, Coordinator, or another worker can treat implementation,
review, rework, or close work as meaningfully complete.

It does not add a new evidence database. Runtime task history remains
the evidence source of truth.

## Core Rule

A worker's chat output is not lifecycle evidence. Evidence counts only
when it is written to Runtime.

Evidence can be written through:

- `update_task` with `context.evidence`
- `record_review_verdict` with `evidence`
- `log_event` for supporting `decision`, `lesson`, `session_briefing`,
  `question`, `answer`, or proof events
- `link_planning_ledger` for attaching evidence events to plan items

> **Bundle note.** `log_event` is exposed on the `implementation_worker`,
> `lifecycle_operator`, and `memory_specialist` bundles — not on
> `front_door`. Front-door agents (Claude Desktop) write through
> `create_planning_ledger` / `revise_planning_ledger` instead. See
> `docs/operations/front-door-mcp-tool-surface.md` for the full bundle
> membership table.

Runtime enforces required evidence during task completion. If a task's
originating `task_start` declared `required_evidence`, `update_task` to
`status=completed` is rejected until matching evidence strings exist in
task history.

Some evidence strings are graph-backed. When a gated task declares one of
those strings, Runtime requires both the evidence string and a matching
task-scoped graph event. The worker cannot satisfy graph-backed evidence
by only echoing the string in `context.evidence`.

## Evidence Strings

Evidence strings are short, stable names that prove a required outcome
exists. They should be easy for humans and tools to recognize.

Good evidence strings:

- `code_change`
- `test_output`
- `review_note`
- `docs_updated`
- `docs_not_needed`
- `code_graph_updated`
- `doc_graph_updated`
- `doc_code_bridge_updated`
- `source_of_truth_checked`
- `hardcoded_coupling_checked`
- `fallback_behavior_checked`
- `research_gate_v1`
- `language_runtime_gate_v1`
- `contract_gate_v1`
- `architecture_security_review_gate_v1`
- `release_artifact`
- `memory_compression_event`
- `worker_session_event`

Bad evidence strings:

- `done`
- `looks_good`
- `probably_fixed`
- `see_chat`
- `worker_said_done`

Use exact strings from `required_evidence` when satisfying a gate. Extra
trace evidence may be more specific, for example
`test_output:<event_id>` or `memory_compression_event:<event_id>`, but
that does not replace the required base string unless the task declares
the trace form explicitly.

## Minimum Evidence By Work Type

These are defaults for Claude Desktop and workers when creating or
executing lifecycle tasks. A task can declare stricter requirements in
`required_evidence`.

| Phase | Minimum evidence before completion |
|---|---|
| `research` | summary or finding event, with unresolved questions recorded separately |
| `design` | design decision or design note linked to the task or ledger |
| `decision` | explicit `decision` event or decision reference |
| `implementation` | code/change summary plus verification evidence such as `test_output` when testable |
| `review` | `record_review_verdict` with verdict and review evidence |
| `rework` | rework change summary plus evidence addressing the review finding |
| `close` | required evidence, review verdict when applicable, and linked lesson when close discipline requires it |

The minimum is intentionally small. The task's `required_evidence` field
is the binding gate.

**Creation-time defaults (Wave-1 Gap 3, `0.1.65`):** when
`phase=implementation` tasks are created without an explicit
`required_evidence` array, Runtime materializes
`IMPLEMENTATION_DEFAULT_REQUIRED_EVIDENCE` from
`packages/lifecycle-vocabulary` into the `task_start` context (six keys). An explicit
empty array `[]` is a recorded opt-out. The advance gate (Gap 10) blocks
treating a completed implementation as review-ready until those declared keys
are satisfied (event-backed keys need matching Runtime events).

## Graph-Backed Evidence

These evidence strings have additional Runtime semantics when declared in
`required_evidence`:

| Evidence key | Required Runtime graph event |
| --- | --- |
| `code_graph_updated` | at least one task-scoped `code_node` or `code_edge` |
| `doc_graph_updated` | at least one task-scoped `doc_node` or `doc_edge` |
| `doc_code_bridge_updated` | at least one task-scoped `bridge_edge` |

Task-scoped graph events should include `context.task_id` equal to the
task id. Runtime also accepts the existing task work scope shape
`context.work_kind="task"` with `context.work_id=<task id>`.

`docs_not_needed` is not graph-backed; it is a worker assertion that no
active documentation change is needed. If documentation changed, use
`docs_updated` and, when declared, `doc_graph_updated`.

## Engineering Discipline Evidence

These evidence strings capture repeated Datacore lessons and should be
required for implementation tasks that touch config, routing, identity,
packaging, operator flows, compatibility, or control-plane boundaries:

| Evidence key | Required check |
| --- | --- |
| `source_of_truth_checked` | Confirm the change does not create, bypass, or duplicate an authority source |
| `hardcoded_coupling_checked` | Confirm fixed values are intentional contracts or derived from one authority, not hidden coupling |
| `fallback_behavior_checked` | Confirm fallback behavior fails safe and visibly instead of silently masking broken state |

These keys are enforced by the standard required-evidence gate when a
task declares them. They are not graph-backed by themselves, but they
often pair with `code_graph_updated`, `doc_graph_updated`, or
`doc_code_bridge_updated`.

## Structured Lifecycle Gate Evidence

These evidence strings are machine-readable lifecycle gates. When a task
declares one of them in `required_evidence`, Runtime requires both the
matching evidence string and the matching task context object before
completion:

| Evidence key | Required context object | Purpose |
| --- | --- | --- |
| `research_gate_v1` | `context.research_gate_v1` | Captures sources, versions, fit decision, and revalidation rule for fast-moving framework, SDK, cloud, or security-sensitive work. |
| `language_runtime_gate_v1` | `context.language_runtime_gate_v1` | Captures runtime version, package versions, build/test commands, auth/deployment shape, and interop boundary for new-runtime or cross-language work. |
| `contract_gate_v1` | `context.contract_gate_v1` | Captures contract artifacts, fixtures, compatibility proof, owner, and review notes for schema/interface boundaries. |
| `architecture_security_review_gate_v1` | `context.architecture_security_review_gate_v1` | Captures review scope, checks, verdict, reviewer, and notes for tenant, auth, data, approval, action, or external side-effect boundaries. |

The context objects are validated by the task event schema. A worker
cannot satisfy these gates by echoing only the evidence string.

## Worker Completion Routine

Before a worker marks a task complete, it should:

1. read the task context and note `required_evidence`
2. do the assigned work
3. write any supporting Runtime events, such as `session_briefing`,
   `decision`, `lesson`, or `question`
4. emit required graph events for graph-backed evidence keys before
   completion
5. write `update_task` with `context.evidence` containing exact required
   evidence strings
6. use `status=blocked` instead of `completed` if required evidence
   cannot be produced
7. include a short content message that explains what changed and what
   evidence was recorded

Workers should not close a task by only saying "done" in stdout or chat.

## Review Routine

Reviewers must record verdicts through `record_review_verdict`, not by
writing a generic note or by putting verdict-like context on `update_task`.
Runtime terminalizes the review task as part of `record_review_verdict`:
`approved` and `rework_requested` complete the review task, while
`escalated` blocks it for follow-up. If legacy or interrupted state already
has a canonical verdict but no terminal task event, a lifecycle operator can
run `reconcile_review_task` to complete or block the review task from that
verdict.

For the full review/rework/close flow, use
[`docs/operations/review-rework-close-protocol.md`](review-rework-close-protocol.md).

For the parallel worker-fleet / graph-growth stream, use
[`docs/operations/worker-graph-emission-contract.md`](worker-graph-emission-contract.md)
for the graph-emission contract. For forced code/doc discipline, use
[`docs/operations/forced-code-doc-discipline.md`](forced-code-doc-discipline.md).
Neither replaces this worker lifecycle evidence contract.

Allowed verdicts are:

- `approved`
- `rework_requested`
- `escalated`

A review verdict should include evidence that explains the verdict. If
rework is needed, the verdict content should be specific enough for the
front door or Coordinator to route a rework task.

## Blocker Routine

If evidence cannot be produced, the worker should block visibly:

- use `update_task` with `status=blocked`
- include a blocker reason in content
- include any partial evidence that is safe and useful
- ask a directed `question` when another agent or the human must decide
- do not mark the task complete

Runtime readiness will then surface `task_blocked` or another blocker to
Claude Desktop through `get_task_team_state` and `front_door_briefing`.

## Ledger Links

When a worker or front door creates evidence that matters to an open
planning ledger, link it back with `link_planning_ledger`:

| Evidence artifact | Ledger link type |
|---|---|
| proof/supporting event | `evidence_event` |
| review verdict event | `review_verdict` |
| rework task | `rework_task` |
| lesson event | `lesson` |
| worker session event | `worker_session` |

Ledger links help humans and future agents understand the plan, but they
do not satisfy task evidence gates by themselves. The task still needs
matching `context.evidence` entries when `required_evidence` is declared.

## Front-Door Interpretation

Claude Desktop should treat worker evidence as valid only when Runtime
state confirms it.

Use:

- `get_task_team_state` to read `lifecycle_readiness`
- `front_door_health_of` for task-specific readiness
- `front_door_briefing` for project-level blockers and next steps
- `get_planning_ledgers` to inspect linked plan artifacts

If Runtime reports `missing_required_evidence`, Claude Desktop should
name the missing evidence and continue the worker/rework loop. It should
not ask the human to accept a false completion unless the human is
explicitly changing the task requirement.

## No-Overlap Rules

Do not create alternative evidence truth in:

- Claude Desktop chat history
- worker stdout alone
- markdown notes not linked to Runtime
- `ops/` files
- Coordinator audit records alone
- planning-ledger links alone

Coordinator audit can prove dispatch/failure/escalation. It does not
replace the worker's task evidence obligations.

## Existing Runtime Enforcement

This contract is backed by existing Runtime behavior:

- task contexts can declare `required_evidence`
- task history collects `context.evidence`
- task completion is rejected when required evidence is missing
- graph-backed evidence keys require task-scoped Runtime graph events
- task-team readiness surfaces `missing_required_evidence`
- review verdicts are explicit Runtime records

`DCP-AUTO1-4` formalizes how workers and Claude Desktop should use
those existing gates during the AUTO1 multi-round workflow.
