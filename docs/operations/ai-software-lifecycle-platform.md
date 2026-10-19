# Datacore AI Software Lifecycle Platform

Last updated: 2026-06-13

## Purpose

This note describes Datacore as a universal software lifecycle platform for AI
workers, then uses the Syntion AI Core 404/402 work as an applied example.

The target lifecycle is:

```text
research -> design -> decision -> implementation -> review -> release
  -> operation/learning -> next iteration
```

This is a target operating model, not a claim that every feature below is
already implemented. Current source code, committed docs, accepted ADRs, and
release artifacts remain the source of truth. Datacore memory helps workers
find, preserve, and apply that truth; it does not replace it.

## Status model

| Status | Meaning |
| --- | --- |
| Current | Present in the Datacore product surface or enforced by current docs/proofs. |
| Near-term | Should be modeled next as structured task context, evidence, review, or Coordinator routing. |
| Future | Platform capability that needs additional design before enforcement. |

## Core definition

Datacore should not be only a task tracker or shared memory store. It should be
the coordination layer for the whole AI-assisted software lifecycle:

```text
shared project memory
  + dependency-aware task orchestration
  + research freshness gates
  + contract and architecture review
  + implementation evidence
  + reusable lessons
```

## Non-goals

Datacore must not:

1. replace repository source code, committed documentation, accepted ADRs, or release artifacts as source of truth;
2. own project-specific business logic;
3. become coupled to one agent framework, language runtime, cloud provider, or runner;
4. let AI workers bypass product identity, tenant, approval, action, or evidence boundaries;
5. close work through success-shaped fallbacks when required evidence is missing.

## Capability map

| Capability | Status | Datacore primitive |
| --- | --- | --- |
| Project-scoped memory brief | Current | Runtime memory, facts, search, warm-start/front-door briefing. |
| Task graph and ownership | Current | Runtime tasks, dependencies, leases, Coordinator dispatch. |
| Worker task claim | Current | Runtime task leases and Coordinator worker routing. |
| Evidence/proof capture | Current | Runtime events, task updates, required evidence keys, review verdicts. |
| Review/rework flow | Current | `send_to_review`, `request_rework`, review verdict events, close gates. **0.1.65:** opt-in Coordinator review auto-dispatch and rework iteration limit. |
| Role-scoped tool exposure | Current | Runtime role-skill contract and MCP tool bundles. |
| Stuck lifecycle recovery | Current | Trusted `lifecycle_operator` MCP bundle for wake/continue, verdict, and terminal-status repair without widening front-door permissions. |
| Research freshness gate | Current | `research_gate_v1` required evidence plus `context.research_gate_v1` for source/version/decision capture. |
| Language/runtime gate | Current | `language_runtime_gate_v1` required evidence plus `context.language_runtime_gate_v1` for runtime, build, test, auth, deployment, and interop. |
| Contract/interface gate | Current | `contract_gate_v1` required evidence plus `context.contract_gate_v1` for artifact, fixture, owner, and compatibility proof. |
| Architecture/security gate | Current | `architecture_security_review_gate_v1` required evidence plus `context.architecture_security_review_gate_v1` for tenant, auth, side effects, data, approvals, and external actions. |
| Reusable lesson promotion | Near-term | Memory observations promoted into project or platform facts with source links. |
| Contract artifact registry | Future | Versioned contract, fixture, compatibility, and owner registry. |
| Policy simulation | Future | Sample request replay against tenant/action/security rules before merge. |
| Evidence replay | Future | Reconstruct worker/runtime actions from recorded evidence events. |
| Framework compatibility matrix | Future | Framework/runtime capability records for tools, memory, workflows, streaming, hosting, telemetry, and approvals. |
| Lifecycle analytics | Future | Gate effectiveness, blocker frequency, stale research, and review defect trends. |

## Universal memory model

Datacore memory should be scoped and typed. It should not be a single global
chat history.

| Memory scope | What it stores | Example use |
| --- | --- | --- |
| Organization memory | Broad engineering standards and compliance rules. | Required review gates, security policies, coding standards. |
| Project memory | Stable project facts, architecture, conventions, decisions. | Frameworks, data model, deployment model, known risks. |
| Story memory | Parent initiative context, child tasks, dependencies, decisions. | A feature spanning frontend, backend, contracts, and workers. |
| Task memory | Current assignee, status, blockers, changed files, proof. | Worker execution trace for a specific task. |
| Research memory | Sources, versions, SDK docs, open questions, volatility notes. | Fast-moving framework research and revalidation history. |
| Lesson memory | Reusable findings and gotchas. | "Do not trust client tenant id"; "C# runner must use JSON contract." |

## Research lifecycle support

Datacore should require research gates when new implementation depends on:

1. fast-changing frameworks or SDKs;
2. prerelease packages;
3. cloud platform behavior;
4. new programming languages in an existing repository;
5. cross-service or cross-runtime integration;
6. security-sensitive capabilities such as auth, tenant isolation, connector access, approvals, or external actions.

Research gate output should include:

| Output | Meaning |
| --- | --- |
| Source list | Official docs, samples, SDK repo, issues, migration notes. |
| Version capture | SDK/package version, runtime version, API version, date checked. |
| Capability matrix | What the framework supports now: tools, memory, workflows, streaming, hosting, telemetry, human approval. |
| Risk notes | Prerelease risks, breaking changes, missing features, lock-in concerns. |
| Fit decision | Whether to use, spike, defer, or reject the technology for this task. |
| Revalidation rule | When workers must re-check docs before continuing. |

This is important for agent frameworks because they evolve quickly. A worker
should not rely on stale memory when implementing against a current SDK.

## Programming-language lifecycle support

Datacore should treat a new programming language or runtime as a lifecycle
concern, not just a code detail.

Language-specific gates should capture:

| Gate | Required answer |
| --- | --- |
| Runtime version | Which language/runtime version is required? |
| Package version | Which SDK/package versions are used? Are they stable or prerelease? |
| Build/test commands | How do workers build and test only this language package? |
| Developer setup | What must be installed locally, and can it be isolated? |
| Interop boundary | JSON, HTTP, gRPC, CLI, message queue, shared schema, or direct library import? |
| Contract compatibility | How are types validated across languages? |
| Secrets/auth | How does this runtime authenticate locally and in deployment? |
| Logging/evidence | How does it emit structured events back to the platform? |
| Error mapping | How are runtime/SDK failures mapped to product-level errors? |
| Deployment shape | Library, worker, function, container, sidecar, or external service? |

For cross-language work, Datacore should prefer contract-first boundaries:

```text
primary product runtime
  -> shared contract
  -> secondary runtime worker
  -> shared result/events
  -> primary product runtime
```

This keeps the product architecture stable while allowing language-specific
strengths where needed.

## Universal task graph pattern

For a multi-part implementation, Datacore should represent the work as:

```text
parent: FEATURE-INITIATIVE
  child: RESEARCH
    output: current evidence and recommended approach

  child: DESIGN
    depends_on: RESEARCH
    output: architecture, task split, contracts, review gates

  child: CONTRACT
    depends_on: DESIGN
    output: schemas/interfaces/examples

  child: IMPLEMENT-A
    depends_on: CONTRACT or DESIGN
    output: code + tests + proof

  child: IMPLEMENT-B
    depends_on: CONTRACT
    output: code + tests + proof

  child: REVIEW-SECURITY
    depends_on: IMPLEMENT-A/IMPLEMENT-B
    output: review verdict and required rework

  child: REVIEW-ARCHITECTURE
    depends_on: IMPLEMENT-A/IMPLEMENT-B
    output: boundary/maintainability verdict

  child: CLOSE
    depends_on: reviews
    output: final proof, lessons, follow-up tasks
```

The goal is not bureaucracy. The goal is to prevent AI workers from coding
without current research, clear dependencies, contract alignment, or review.

## Universal worker start checklist

Every worker should answer these before coding:

1. Which project, story, and task am I assigned?
2. What project facts and decisions apply?
3. Is a research gate required?
4. Is a programming-language/runtime gate required?
5. What upstream task, contract, or review do I depend on?
6. What files or modules am I allowed to change?
7. What proof must I produce?
8. What review gate must pass before this closes?

## Applied example: Syntion 404 + 402

The Syntion story is one concrete use of the universal pattern.

```text
404 - Create company-level agent in database
402 - AI Foundry adapter runner proof
```

### Project facts Datacore should preserve

| Fact | Meaning |
| --- | --- |
| AI Core definition | AI Core centralizes Syntion AI control flow and business-aware evidence while agentic frameworks remain replaceable runners. |
| 404 scope | `/dashboard/agents` creates Syntion-owned dashboard agents under the active company tenant. |
| Agent identity | Dashboard agents should have `userId` plus `organizationId`; personal/private versus company/shared is visibility/permission, not null company id. |
| Current 404 gap | `AgentTable.organization_id` exists, but types, dashboard list/detail reads, and repository contracts are not consistently tenant-aware. |
| 402 scope | Microsoft Agent Framework / AI Foundry is a C# runner package under the monorepo, not the source of truth. |
| Runner boundary | TypeScript app talks to C# runner through JSON contracts, not direct DB/session access. |
| Action boundary | Side-effect tool/action requests must return to Syntion `runAction` or equivalent control boundary. |

### Applied task graph

```text
parent: SYN-AICORE-AGENT-RUNNER
  title: AI Core agent foundation and runner proof

  child: RESEARCH-AGENT-FRAMEWORK
    output: current Microsoft Agent Framework / AI Foundry evidence

  child: SYN-404-AGENT-TENANT
    output: company-scoped Syntion agent identity

  child: SYN-CONTRACT-RUNNER
    depends_on: SYN-404-AGENT-TENANT design decision
    output: AgentRunnerRequest / AgentRunnerResult / EvidenceEvent schemas

  child: SYN-402-FOUNDRY-RUNNER
    depends_on: RESEARCH-AGENT-FRAMEWORK, SYN-CONTRACT-RUNNER
    output: C# AI Foundry runner package spike

  child: SYN-REVIEW-TENANT-BOUNDARY
    depends_on: SYN-404-AGENT-TENANT
    output: tenant isolation review verdict

  child: SYN-REVIEW-RUNNER-BOUNDARY
    depends_on: SYN-402-FOUNDRY-RUNNER
    output: runner/action-boundary review verdict
```

This keeps implementation parallel enough to move quickly, but preserves the
dependency:

```text
404 defines the Syntion agent identity.
Contract work translates that identity into runner JSON.
Research verifies the current Agent Framework path.
402 consumes the contract and current research.
```

### Applied research gate for 402

Before implementing the AI Foundry runner, Datacore should require a research
record with:

| Research item | Required capture |
| --- | --- |
| Official docs | Microsoft Agent Framework overview, tools, sessions, workflows, hosting. |
| SDK version | Exact `Microsoft.Agents.AI.Foundry` prerelease version. |
| Runtime | .NET version and C# language/runtime assumptions. |
| Language choice | Why C# is chosen first; why Python is deferred. |
| Capability fit | Agents, tools, MCP, memory/persistence, workflows, telemetry, middleware. |
| Integration fit | Console first, HTTP worker next, Azure Function/Container later. |
| Risk | Prerelease churn, cloud auth, data boundary, third-party system warning, lock-in. |
| Decision | Use as runner spike only; not source of truth for Syntion agent identity. |

### Applied C# language gate for 402

Datacore should require the 402 worker to answer:

| Gate | Required answer |
| --- | --- |
| .NET version | Which .NET SDK version is needed for the runner package? |
| Package version | Which `Microsoft.Agents.AI.Foundry` package version is installed? |
| Build command | How to build only `packages/runners/ai-foundry/`? |
| Test command | How to run only C# runner tests? |
| Local auth | Azure CLI credential, developer identity, or local config? |
| Production auth | Managed identity, workload identity, or service principal? |
| Interop | JSON contract first; console for spike, HTTP worker next. |
| Type compatibility | JSON schema validates TS request builder and C# DTOs. |
| Error mapping | Foundry errors map to `AgentRunnerResult.status` and evidence events. |
| Developer friction | TypeScript-only developers are not forced into C# unless working on runner package. |

### Applied stage suggestions

#### Stage 0 - memory bootstrap

Datacore should provide a warm-start packet:

```text
project: Syntion-Business
story: AI Core agent foundation and runner proof
required docs:
  - README.md
  - 404-create-company-level-agent.md
  - 402-ai-foundry-adapter-runner.md
key decisions:
  - personal agents also carry organizationId
  - AI Foundry is a runner
  - C# integration is contract-first JSON
research rule:
  - re-check current Microsoft Agent Framework docs before 402 implementation
```

#### Stage 1 - 404 implementation support

| Gate | Required proof |
| --- | --- |
| Schema/type gate | `organizationId` is part of typed agent read/repository contracts. |
| Create gate | Server derives `organizationId` from validated tenant context, not request body trust. |
| List/detail gate | Dashboard list/detail flows use tenant-aware reads/access checks. |
| Visibility gate | Personal/private agents are private within company tenant; shared agents are visible only inside tenant. |
| Test gate | Same-tenant and cross-tenant behavior is tested. |

#### Stage 2 - runner contract support

Before C# runner implementation, Datacore should require:

```text
AgentRunnerRequest
AgentRunnerResult
EvidenceEvent
ToolActionRequest
```

Required proof:

1. JSON schemas exist.
2. TypeScript request builder validates against the schema.
3. C# DTOs map to the same schema.
4. Example request/result fixtures exist for review.

#### Stage 3 - 402 AI Foundry runner support

| Gate | Required proof |
| --- | --- |
| Research gate | Current Microsoft Agent Framework docs and SDK version are recorded. |
| Language gate | .NET/C# version, build/test commands, auth path, and deployment path are recorded. |
| Package shape gate | C# runner is under monorepo runner package, not a flat or disconnected project. |
| Contract gate | Runner consumes `AgentRunnerRequest` and returns `AgentRunnerResult`. |
| Foundry gate | Minimal Microsoft Agent Framework run works with instructions + input. |
| Evidence gate | Runner returns start/completed/failed evidence records. |
| Action gate | Tool/action requests are represented as requests back to Syntion, not executed directly. |
| Replacement gate | No Syntion DB/auth imports or hard dependency on Foundry as the only runtime. |

#### Stage 4 - integration and review support

| Review | Checks |
| --- | --- |
| Tenant review | No cross-company agent visibility, edit, or runner execution. |
| Runner boundary review | AI Foundry cannot bypass Syntion context, approval, evidence, or action control. |
| Contract review | TS schemas, C# DTOs, fixtures, and example requests stay compatible. |
| Research review | Implementation still matches current SDK docs and captured version. |

The parent story should not close until review gates record evidence.

## Suggested implementation roadmap

| Step | Status | Implementation direction |
| --- | --- | --- |
| Lifecycle status vocabulary | Near-term | Add structured current/near-term/future labels to docs and planning ledgers. |
| Research gate evidence | Current | `research_gate_v1` is a required-evidence key with matching schema-validated task context. |
| Language/runtime gate evidence | Current | `language_runtime_gate_v1` is a required-evidence key with matching schema-validated task context. |
| Contract gate evidence | Current | `contract_gate_v1` is a required-evidence key with matching schema-validated task context. |
| Architecture/security review gate | Current | `architecture_security_review_gate_v1` is a required-evidence key with matching schema-validated task context. |
| Lesson promotion | Near-term | Promote durable discoveries into scoped memory facts with source links. |
| Contract registry | Future | Store schemas, fixtures, version history, owner, and compatibility notes. |
| Policy simulation | Future | Replay sample requests against policy/tenant/action rules. |
| Evidence replay | Future | Reconstruct a worker or runtime action sequence from evidence events. |
| Framework compatibility matrix | Future | Track fast-moving framework capabilities and revalidation rules. |

## Bottom line

Datacore should be a universal AI-assisted software lifecycle platform. For any
project, its job is to keep AI workers aligned across research, design,
implementation, review, evidence, and learning.

For Syntion, that means:

```text
404 produces the correct company-scoped agent identity.
Research verifies the current Microsoft Agent Framework path.
Contracts connect TypeScript and C# safely.
402 consumes the contract through a replaceable Foundry runner.
AI Core remains the control/evidence/action boundary.
```
