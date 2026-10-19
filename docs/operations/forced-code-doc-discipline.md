# Forced Code and Documentation Discipline

Last updated: 2026-06-13

## Purpose

This document defines the target contract for making Datacore engineering,
code, and documentation discipline enforceable by Runtime rather than
remembered by individual AI workers.

It extends the existing worker evidence contract and graph-emission
contract. It does not replace Runtime task history as the source of truth.

## Current status

Datacore already has the foundations:

- task `required_evidence` gates
- Runtime-owned task history
- explicit review verdicts
- graph write tools: `append_graph_event` and
  `append_graph_event_idempotent`
- graph read tools: project graph events, history, snapshot,
  neighborhood, and gaps

The first hardening slice is graph-backed evidence enforcement: Runtime
rejects a gated completion when graph-related evidence is claimed without
matching graph events.

**Wave-1 (0.1.65):** implementation tasks created without explicit
`required_evidence` inherit `IMPLEMENTATION_DEFAULT_REQUIRED_EVIDENCE`
at `startTask` (Gap 3; six keys). Runtime blocks lifecycle advance when
required evidence is missing (Gap 10a). Lesson capture (`lesson_ref`,
Gap 6 / `8abc30d`) is gate-enforced at close via `missing_lesson_capture`,
not in the implementation-create default.

## Core rule

A worker's chat output is not code or documentation discipline.

Discipline counts only when Runtime can observe it through task evidence,
review verdicts, or Runtime graph events.

## Engineering discipline

Every implementation worker and reviewer should apply these high-level
checks before treating a code or documentation task as complete:

| Discipline | Forced question |
| --- | --- |
| Source-of-truth discipline | Did the change create, bypass, or duplicate an authority source? |
| Hardcode discipline | Is each fixed value intentional contract locking, derived from one authority, or harmful coupling removed? |
| Fallback discipline | Does fallback fail safe and visible, or does it silently hide broken configuration/state? |
| Config/identity discipline | Are project, worker, URL, token, repo, and workspace identities explicit at process and request boundaries? |
| Doc authority discipline | Did the authoritative doc/map change when behavior, policy, or operator workflow changed? |
| Graph discipline | Did Runtime graph evidence record the code/doc/bridge relationship when required? |

These checks are intentionally higher level than "tests passed." They
capture repeated Datacore lessons: avoid hidden hardcoded coupling, keep
one source of truth, and reject harmful fallback that makes the system
look healthy while using stale, wrong, or implicit state.

## Forced evidence keys

Use these evidence keys when shaping tasks that touch maintained product
code or active documentation:

| Evidence key | Meaning |
| --- | --- |
| `code_change` | Product code, script, contract, proof, or test files changed |
| `test_output` | Relevant validation was run, or the task records why it could not run |
| `code_graph_updated` | Runtime has graph evidence for touched code nodes or edges |
| `docs_updated` | Active documentation was updated for behavior, contract, workflow, or operator-facing change |
| `docs_not_needed` | Worker explicitly recorded why no documentation change is required |
| `doc_graph_updated` | Runtime has graph evidence for touched documentation nodes or edges |
| `doc_code_bridge_updated` | Runtime has bridge evidence linking relevant docs and code when behavior/contract changed |
| `source_of_truth_checked` | Worker/reviewer checked that the change preserves a single authority source |
| `hardcoded_coupling_checked` | Worker/reviewer checked fixed values for canonical contract vs harmful coupling |
| `fallback_behavior_checked` | Worker/reviewer checked fallback paths fail safe and visibly |

## Code discipline

For code-changing tasks, Runtime should require:

1. `code_change`
2. `test_output`
3. `code_graph_updated`
4. `source_of_truth_checked`
5. `hardcoded_coupling_checked`
6. `fallback_behavior_checked`

`code_graph_updated` is satisfied only when Runtime can find matching
`code_node` or `code_edge` graph events for the project and task scope.
The preferred write path is `append_graph_event_idempotent` so workers
and extractors can retry safely.

If deterministic extractors own the signal, workers should record the
extractor event or proof output instead of hand-writing speculative graph
edges.

## Documentation discipline

For tasks that change user-visible behavior, operator workflow,
architecture, contracts, lifecycle rules, packaging, or release
semantics, Runtime should eventually require one of:

- `docs_updated`
- `docs_not_needed`

If docs changed, Runtime should also require `doc_graph_updated`.

If the task changes the relationship between docs and code, Runtime
should require `doc_code_bridge_updated`, backed by `bridge_edge` graph
events.

## Runtime enforcement target

The Runtime gate is:

1. read the task's `required_evidence`
2. reject `update_task(status=completed)` if declared evidence strings
   are absent from task history
3. for graph-backed evidence keys, verify matching task-scoped graph
   events exist
4. surface a lifecycle blocker with the missing graph-backed evidence

Graph-backed keys should not be satisfied by a worker merely writing the
string into `context.evidence`.

## Worker routine

Before completing a code or documentation task, workers should:

1. read `required_evidence`
2. perform the code/doc work
3. emit graph events with explicit source attribution
4. run relevant validation or record a clear blocker
5. call `update_task` with exact evidence keys
6. use `status=blocked` instead of `completed` when any required
   discipline cannot be proven

## Front-door routine

Front doors should shape code/doc tasks with explicit required evidence.

For normal code changes, start with:

```text
code_change
test_output
code_graph_updated
source_of_truth_checked
hardcoded_coupling_checked
fallback_behavior_checked
docs_updated or docs_not_needed
```

For behavior, contract, architecture, or operator workflow changes, also
require:

```text
doc_graph_updated
doc_code_bridge_updated
```

## Review routine

Reviewers should reject or request rework when:

- code evidence is claimed but no validation evidence exists
- graph-backed evidence is claimed without graph events
- docs were needed but neither `docs_updated` nor `docs_not_needed` was
  recorded
- behavior/contract changes lack doc-to-code bridge evidence
- source-of-truth, hardcoded-coupling, or fallback checks were skipped on
  changes touching config, routing, identity, packaging, operator flows,
  or compatibility

Reviewers must record this through `record_review_verdict`.

## Implementation todos

Tracked todos:

1. `discipline-contract-design`
2. `discipline-runtime-gates`
3. `discipline-worker-briefs`
4. `discipline-validation`

The first implementation slice should keep this document aligned with
`docs/operations/ai-worker-evidence-contract.md` and
`docs/operations/worker-graph-emission-contract.md`.
