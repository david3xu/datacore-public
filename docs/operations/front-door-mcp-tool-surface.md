# Front-Door MCP Tool Surface

Last updated: 2026-05-17

## Purpose

This is the **operational reference** for what MCP tools a front-door agent (Claude Desktop, Claude Code, or any agent ID matching the front-door bundle in the role-skill contract) actually sees on the wire, and what it must use to substitute for tools that are role-scoped out.

For the **strategy and rationale** behind bundle scoping, see `docs/operations/role-scoped-tool-bundles.md`. This document does not restate that strategy.

## Single source of truth

The bundle-to-tool mapping is owned by Runtime code, not by documentation. Three files together form the binding contract:

| File | What it owns |
| --- | --- |
| `packages/runtime-contracts/src/role-skills.ts` | The seven role-skill definitions and which agent IDs map to which bundle |
| `services/runtime/src/platform/contracts/mcp-tools.ts` | `MCP_TOOL_BUNDLE_TABLE` — the exhaustive tool name list per bundle |
| `packages/runtime-contracts/src/runtime-mcp.ts` | The full Runtime MCP tool name vocabulary (`RUNTIME_MCP_TOOLS_ALL`) |

If this doc disagrees with those files, those files win. Update this doc in the same change that updates the table.

## Front-door bundle: tools exposed today

Derived from `MCP_TOOL_BUNDLE_TABLE[frontDoor]` in `services/runtime/src/platform/contracts/mcp-tools.ts`. Twenty-eight tools, grouped here by what they're for:

| Group | Tools |
| --- | --- |
| Briefing and read-side health | `front_door_briefing`, `front_door_health_of`, `front_door_next_action_of`, `explain_task_blockers`, `close_handoff_of` |
| Project and workflow reads | `get_tasks`, `get_task_team_state`, `get_workers`, `get_planning_ledgers`, `get_questions`, `project_next_work_set`, `project_workflow_queue`, `project_staffing_dashboard`, `search`, `warm_start` |
| Planning ledger writes | `create_planning_ledger`, `revise_planning_ledger`, `link_planning_ledger`, `close_planning_ledger`, `create_task_from_planning_ledger` |
| Lifecycle transitions | `start_lifecycle_work`, `prepare_execution_transition`, `prepare_review_flow`, `prepare_close_transition`, `resume_rework_flow`, `shape_task_for_execution` |
| Worker direction | `request_task_action`, `wake_worker` |

## Tools front-door does NOT have

The following tools exist in the Runtime MCP surface but are deliberately not in the `front_door` bundle. Each one matters operationally because front-door agents have repeatedly hit them and been confused by their absence.

| Tool | Granted to | Why front-door is excluded |
| --- | --- | --- |
| `log_event` | `implementation_worker`, `lifecycle_operator`, `memory_specialist` | Raw event writes belong to workers and trusted operators. Front-door agents must write through higher-level helpers (planning-ledger or lifecycle-transition tools). |
| `update_task` | `implementation_worker`, `lifecycle_operator`, `review_worker`, `memory_specialist` | Direct task mutation is reserved for the role doing the work. Front-door uses `request_task_action` to express intent and lets Coordinator route. |
| `record_review_verdict` | `lifecycle_operator`, `review_worker` | Verdicts are owned by the review role. |
| `request_rework` | `review_worker` | Same. |
| `send_to_review` | `implementation_worker` | Implementation completes; front-door does not push tasks forward by hand. |
| `reconcile_review_task` | `lifecycle_operator` | Recovery tool. Front-door is not a recovery role. |
| `continue_task`, `claim_task`, `release_task_claim` | `coordinator_operator`, `lifecycle_operator` | Claim/lease primitives belong to Coordinator. |
| `append_graph_event`, `append_graph_event_idempotent`, `register_project_graph` | `graph_specialist` (+ `implementation_worker` for the append pair) | Graph mutation is owned by graph-specialist workers. |
| `get_facts`, `get_memory_compression_candidates`, `get_project_graph_*` | various | Front-door uses `front_door_briefing` for decision/lesson reads instead of raw facts/graph reads. |

A complete cross-bundle membership table is at the end of this document.

## Practical front-door patterns

### Logging session activity

There is no front-door tool that appends arbitrary events to the Runtime log. The substitute pattern is:

1. **Use planning ledgers as the session journal.** Open a ledger with `create_planning_ledger` at the start of meaningful work. Append revisions with `revise_planning_ledger`. Link evidence with `link_planning_ledger`. Close with `close_planning_ledger` when the work ends. This gives the same audit shape as a session log without needing raw `log_event`.
2. **Use `start_lifecycle_work` for shaped work.** When the front-door has a concrete deliverable in mind, this combines ledger creation and implementation-task creation in one call.
3. **Do not try to satisfy a per-response logging preference with `log_event`.** The tool is not on the wire for this identity. Such a preference is incompatible with the current bundle and should be rewritten against the planning-ledger surface or escalated as a bundle-scope question.

### The `source` field on writes

Every write event accepts a `source` parameter. Runtime rejects writes where `source` differs from the authenticated agent identity:

```
permanent_error: Authenticated agent cannot write events for a different source.
detail: { authenticated_agent_id: "<X>", source: "<Y>" }
```

The agent identity is bound at MCP token issuance, not rotated by today's UTC date. The correct rule is:

> **Derive `source` from the Runtime's echoed `authenticated_agent_id` on any prior write, never from today's UTC date.** Any successful write response includes `context.authenticated_agent_id`; copy that exactly. On the first write of a session, attempt with the best-known value and rewrite on the error response's echoed identity.

This rule supersedes any older "date-rotated source" guidance in working notes or agent memory.

### Terminating a blocked task

There is currently **no front-door path to terminate a blocked task**. `request_task_action` accepts the enum `continue | delegate | review | rework` — no `abandon`, `fail`, or `force_close`. `front_door_next_action_of` will report `allowed_actions: [update_task]` for a blocked task, but `update_task` is not in the front-door bundle either.

The available workaround:

1. Close the linked planning ledger as `abandoned` with rationale via `close_planning_ledger`. This clears the planning view but does not retire the task entry from `get_tasks(status=active)`.
2. The orphaned task entry will remain. There is no front-door cleanup path for it today.

If terminal abandonment is required, the work must go through a `lifecycle_operator` identity (which has `update_task`). This is tracked as an open structural question; see `docs/architecture/open-structural-questions.md`.

## All seven bundles — tool membership reference

The columns mark which bundles include each tool. **F** = `front_door`, **I** = `implementation_worker`, **R** = `review_worker`, **L** = `lifecycle_operator`, **C** = `coordinator_operator`, **G** = `graph_specialist`, **M** = `memory_specialist`. This table is generated by reading `MCP_TOOL_BUNDLE_TABLE` directly; reproduce from source when updating.

| Tool | F | I | R | L | C | G | M |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `append_graph_event` | | ✓ | | | | ✓ | |
| `append_graph_event_idempotent` | | ✓ | | | | ✓ | |
| `claim_task` | | | | | ✓ | | |
| `close_handoff_of` | ✓ | | | ✓ | | | |
| `close_planning_ledger` | ✓ | | | ✓ | | | |
| `continue_task` | | | | ✓ | ✓ | | |
| `create_planning_ledger` | ✓ | | | | | | |
| `create_task_from_planning_ledger` | ✓ | | | ✓ | | | |
| `explain_task_blockers` | ✓ | | | ✓ | ✓ | | |
| `front_door_briefing` | ✓ | | | | | | |
| `front_door_health_of` | ✓ | | | ✓ | | | |
| `front_door_next_action_of` | ✓ | | | ✓ | | | |
| `get_facts` | | ✓ | ✓ | | | | ✓ |
| `get_memory_compression_candidates` | | | | | | | ✓ |
| `get_planning_ledgers` | ✓ | | | ✓ | | | |
| `get_project_graph_events` | | | ✓ | | | ✓ | |
| `get_project_graph_gaps` | | | ✓ | | | ✓ | |
| `get_project_graph_history` | | | ✓ | | | ✓ | |
| `get_project_graph_neighborhood` | | | ✓ | | | ✓ | |
| `get_project_graph_snapshot` | | | ✓ | | | ✓ | |
| `get_questions` | ✓ | ✓ | | | | | ✓ |
| `get_tasks` | ✓ | ✓ | ✓ | ✓ | ✓ | | ✓ |
| `get_task_team_state` | ✓ | ✓ | ✓ | ✓ | ✓ | | ✓ |
| `get_workers` | ✓ | | | ✓ | ✓ | | |
| `link_planning_ledger` | ✓ | | | ✓ | | | |
| `log_event` | | ✓ | | ✓ | | | ✓ |
| `prepare_close_transition` | ✓ | | | | | | |
| `prepare_execution_transition` | ✓ | | | | | | |
| `prepare_review_flow` | ✓ | | | | | | |
| `project_next_work_set` | ✓ | | | | | | |
| `project_staffing_dashboard` | ✓ | | | | ✓ | | |
| `project_workflow_queue` | ✓ | | | | ✓ | | |
| `record_review_verdict` | | | ✓ | ✓ | | | |
| `reconcile_review_task` | | | | ✓ | | | |
| `register_project_graph` | | | | | | ✓ | |
| `release_task_claim` | | | | | ✓ | | |
| `request_rework` | | | ✓ | | | | |
| `request_task_action` | ✓ | | | ✓ | ✓ | | |
| `resume_rework_flow` | ✓ | | | | | | |
| `revise_planning_ledger` | ✓ | | | ✓ | | | |
| `review_handoff_evidence` | | | ✓ | ✓ | | | |
| `review_handoff_of` | | | ✓ | ✓ | | | |
| `search` | ✓ | ✓ | ✓ | | | | ✓ |
| `send_to_review` | | ✓ | | | | | |
| `shape_task_for_execution` | ✓ | | | | | | |
| `start_lifecycle_work` | ✓ | | | ✓ | | | |
| `update_task` | | ✓ | ✓ | ✓ | | | ✓ |
| `wake_worker` | ✓ | | | ✓ | ✓ | | |
| `warm_start` | ✓ | ✓ | | | | | ✓ |

## Tools defined in the MCP surface but not in any bundle

A small set of tools have schemas, scopes, and contract files but do not appear in any of the seven bundle arrays in `MCP_TOOL_BUNDLE_TABLE`:

- `get_workflow_templates`
- `instantiate_template`

These are reachable only by an identity that bypasses bundle filtering (admin scope or `legacyShared`). Front-door agents will not see them in `tools/list`. ADR 0017 records the workflow-templates surface design; the bundle membership for these tools is currently an open gap.

## How agent identity maps to bundle

Per `packages/runtime-contracts/src/role-skills.ts`, the front-door bundle is assigned by any of these agent ID patterns (matched against the normalized lowercase agent ID):

- contains `claude-desktop`, `front-door`, `front_door`, or `operator`
- starts with `claude`

Worker bundles use explicit families: `agy@`, `claude-worker@`, and
`codex-worker@` map to implementation; `agy-review@`, `claude-review@`, and
`codex-review@` map to review. Exact compatibility identities are listed in
`role-skills.ts`. If an agent ID matches none of the seven role rules, it
receives no bundle grant by default; only admin/`legacyShared` identities
receive the full surface.

## When to revise this document

Revise in the same change as any of:

- a tool name is added to or removed from `MCP_TOOL_BUNDLE_TABLE` in `mcp-tools.ts`
- a new bundle constant is added to `runtime-mcp.ts`
- a role-skill definition changes in `role-skills.ts` (target agent matching rules)
- `request_task_action` enum widens (would close the task-termination gap above)
- `log_event` becomes available on the front-door bundle (would close the session-logging gap above)
