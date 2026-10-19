# AI Team Role Allocation

Last updated: 2026-10-05

## Scope and sources

This page describes the worker roles configured for the hosted `dcp2`
deployment. The current machine uses Azure-hosted DataCore and official Codex
and AgY CLI workers; Local Edition is disabled here. The hosted roster's source of
truth is [`infra/hosted/dcp2-worker-fleet.json`](../../infra/hosted/dcp2-worker-fleet.json).
The generated executor profiles and Runtime registry are validated against
their production readers. The broader CLI catalog is maintained in
`packages/platform-contracts/src/ai-worker-catalog.ts`.

## Hosted worker roster

| Role | Agent identity | Model | Allowed phases | Default |
| --- | --- | --- | --- | --- |
| Implementation | `codex-worker@{gpt-6.1-sol,gpt-6-astra,gpt-6-sol,gpt-6-luna}` | Selected Codex family | implementation, rework | `codex-worker@gpt-6-luna` |
| Review | `codex-review@{gpt-6.1-sol,gpt-6-astra,gpt-6-sol,gpt-6-luna}` | Selected Codex family | review | `codex-review@gpt-6-luna` |
| Implementation | `agy@{gemini-3.8-flash-high,gemini-3.7-flash-high,gemini-3.6-flash-high,gemini-3.1-pro-high,claude-sonnet-4-6,claude-opus-4-6-thinking,gpt-oss-120b-medium}` | Selected AgY family | implementation, rework | none |
| Review | `agy-review@{gemini-3.8-flash-high,gemini-3.7-flash-high,gemini-3.6-flash-high,gemini-3.1-pro-high,claude-sonnet-4-6,claude-opus-4-6-thinking,gpt-oss-120b-medium}` | Selected AgY family | review | none |

Coordinator invokes the official `codex` or `agy` CLI through the host worker
bridge. Each CLI uses its native provider login, and the bridge passes the
registered model alias explicitly. GPT-6 Luna is the default for both Codex
roles. AgY profiles have no default, so a task must select an AgY identity
explicitly. AgY effort is selected per dispatch and defaults to high when task
complexity is omitted and the model supports effort. Implementation and review
use separate identities and role-scoped MCP bundles.

## Service and front-door responsibilities

| Role | Owns | Does not own |
| --- | --- | --- |
| Human-facing Runtime client | Plans and updates Runtime task state, requests execution/review, reads evidence | Does not bypass Runtime lifecycle or claim worker identity |
| Runtime | Canonical tasks, identity, memory, and audit state | Does not spawn CLI processes |
| Coordinator | Claims runnable work, chooses an executor profile, records dispatch outcomes | Does not implement or review product changes |
| Host worker bridge | Pulls dispatch intents from hosted Runtime and starts the configured local CLI in its mapped workspace | Does not accept inbound dispatch from Coordinator or hold a separate task ledger |
| Implementation worker | Changes the assigned workspace and writes required task evidence | Does not approve its own change |
| Review worker | Reviews implementation evidence and records a verdict | Does not silently patch the implementation |
| Gateway | Applies policy and records usage for configured governed provider calls | Is not a front door or task dispatcher |

## Authentication and cost path

Official Codex and AgY worker calls use their native provider logins and do
not pass through a Datacore-owned CLI wrapper, LiteLLM, the Local Edition cost
middleware, or the hosted Gateway. Consequently, those provider calls are not
metered by the Local Edition cost middleware.

The hosted Gateway's deployed upstream configuration is a separate service
path and remains unchanged by this refactor. The Local Edition LiteLLM and
cost-middleware profile is optional and default-off for installs that choose
it; it is not enabled on this machine.

## Lifecycle handoff

1. A human-facing client records the requested work in Runtime.
2. Coordinator claims the runnable task and selects an executor profile.
3. The host bridge pulls the dispatch intent, starts the official CLI in the
   configured project workspace, and reports its outcome.
4. The worker writes the evidence required by the task before completion.
5. A distinct reviewer receives the linked review task and records approve or
   rework. Runtime remains the authority for lifecycle guards.

For per-role routines, see the [role runbooks](ai-team-role-runbooks.md).
For the general lifecycle workflow, see the
[Runtime specialist playbook](../../services/runtime/docs/playbooks/team-of-specialists.md)
and the [front-door support matrix](../ai-client-support-matrix.md).
