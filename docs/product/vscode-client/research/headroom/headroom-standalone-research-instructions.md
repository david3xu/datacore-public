# Headroom Standalone Research Instructions

Last updated: 2026-06-25

## Purpose

Research the public Headroom project and produce a source-backed report about:

1. how its codebase is organized
2. how its user, developer, and agent workflows are organized
3. what lessons may be useful for a Datacore-like AI workflow platform

This instruction is standalone. You do not need access to the Datacore repository.

## Research target

Primary repository:

```text
https://github.com/headroomlabs-ai/headroom
```

If GitHub redirects from an older repository path, record the final canonical repository URL in the report.

Public docs to inspect if available:

```text
https://headroom-docs.vercel.app/docs
https://headroom-docs.vercel.app/llms.txt
https://headroom-docs.vercel.app/llms-full.txt
```

## Datacore context for comparison

You do not need Datacore source access. Use this high-level context only:

Datacore is an AI workflow platform concept with these intended responsibilities:

1. **Runtime as system of record** for memory, tasks, audit, search, lifecycle truth, and operator-visible state.
2. **Coordinator** that wakes/resumes workers, claims tasks, dispatches execution, and writes outcomes back to Runtime.
3. **Gateway** that governs model egress, identity, policy, provider routing, usage, and cost evidence.
4. **Front-door clients** such as Claude Desktop, Claude Code, and a VS Code chat client.
5. **Evidence-driven workflow** where AI work should leave auditable records: task state, decisions, review verdicts, code references, and lessons.
6. **Local-first / operator-owned posture** where sensitive context should not be silently sent to model providers.
7. **Future interest areas** include context compression, reversible retrieval, memory warm-start, semantic search, token-cost governance, and real agentic coding benchmarks.

Important comparison boundary:

Headroom may overlap with Datacore's context-compression, local-cache, MCP, proxy, and token-efficiency interests. It is not expected to cover Datacore's full system-of-record, task lifecycle, evidence, Coordinator, Gateway governance, or product-health proof responsibilities.

## Research questions

Answer these questions from Headroom's public repository and docs.

### 1. Codebase organization

1. What are the top-level directories?
2. Which languages are used?
3. Where are the library, CLI, proxy, MCP server, wrapper, dashboard, memory, benchmark/eval, docs, tests, and examples located?
4. Is the repository a monorepo, multi-package repo, single package, or hybrid?
5. How are Python and TypeScript/JavaScript surfaces separated, if both exist?
6. What files define public package entrypoints?
7. What commands does the project expose for install, test, benchmark, docs, proxy, MCP, and wrapper use?

### 2. Workflow organization

1. How does the README guide a new user from install to first successful use?
2. What workflows are emphasized: library, proxy, MCP, agent wrapper, dashboard, benchmarks, or docs site?
3. How does a developer contribute or validate changes?
4. What CI, tests, coverage, benchmarks, or release packaging are present?
5. How does the project communicate compatibility with agents such as Claude, Cursor, Codex, Aider, Copilot, or MCP clients?
6. Does the project separate quickstart, architecture, benchmarks, advanced usage, and API reference clearly?

### 3. Agent integration model

1. Is Headroom primarily library-first, proxy-first, MCP-first, wrapper-first, or a combination?
2. How does it sit inside an agent loop?
3. What does it compress: prompts, tool outputs, logs, RAG chunks, files, conversation history, model output, or other data?
4. How does reversible retrieval work?
5. What data stays local, and what can still be sent to model providers?
6. What assumptions does the model need to follow for retrieving original content?

### 4. Evidence and benchmark claims

1. What token-savings claims are made?
2. What accuracy claims are made?
3. What benchmark commands reproduce the claims?
4. Which benchmarks are generic Q&A versus real agentic coding or production-debug workloads?
5. Are there benchmarks for exact-detail preservation: line numbers, identifiers, config values, error strings, stack traces, and code edits?
6. Which claims are source-backed, and which look like marketing claims?

### 5. Safety, correctness, and privacy risks

Assess risks for coding-agent use:

1. Compression may drop exact details needed for correct code changes.
2. Reversible retrieval may fail or be unavailable at the moment the model needs it.
3. Compression may change meaning, order, or evidence relationships.
4. Proxy/wrapper mode may conflict with an agent's own caching or context strategy.
5. Local caches may create privacy, retention, or secret-handling obligations.
6. Benchmark success may not transfer to messy real-world coding workflows.

### 6. Lessons for a Datacore-like project

Separate lessons into:

1. **Borrow now** - patterns that are safe and useful immediately.
2. **Consider later** - promising ideas that require Datacore-specific validation.
3. **Avoid** - ideas that would create product, safety, governance, or architecture risk.

Evaluate lessons in these areas:

1. codebase structure
2. docs layout
3. CLI/proxy/wrapper packaging
4. MCP tool naming and scope
5. local-first cache/retrieval model
6. context compression strategy
7. benchmark harness design
8. token-cost governance
9. agent compatibility matrix
10. user onboarding flow

## Required deliverable

Create a markdown report named:

```text
headroom-research-report.md
```

Use this structure:

```markdown
# Headroom Project Research Report

Last updated: YYYY-MM-DD

## Executive summary

## What Headroom is

## Codebase organization

## Workflow organization

## Agent integration model

## Benchmark and evidence claims

## Safety, correctness, and privacy risks

## Comparison with a Datacore-like platform

## Lessons

### Borrow now

### Consider later

### Avoid

## Recommended follow-up tasks

## Sources checked

## Open questions
```

## Source requirements

The report must be source-backed.

For every major claim, cite one of:

1. repository path
2. docs URL
3. README section
4. package/config file
5. benchmark command
6. source file path
7. issue/PR/discussion URL, if used

The `Sources checked` section must list all public sources inspected.

## Boundaries

Do not:

1. copy or vendor Headroom code
2. implement code
3. add dependencies to any other project
4. claim Headroom's benchmark results prove performance for Datacore
5. assume GitHub stars prove quality
6. turn recommendations into commitments
7. rely on private Datacore files or private Datacore repo access

Do:

1. use public Headroom sources
2. separate facts from interpretation
3. call out uncertainty
4. be skeptical about compression quality for coding agents
5. identify practical lessons for codebase organization and workflow design
6. include concrete next steps for deeper validation

## Suggested final answer format

When finished, summarize:

1. where the report was written
2. top 3 Headroom organization lessons
3. top 3 workflow lessons
4. top 3 risks or caveats
5. recommended next validation step

## Copy/paste task message

```text
Research the public Headroom project and produce a source-backed comparison report.

You do not need access to the Datacore repository. Use only the standalone context in this instruction.

Research target:
https://github.com/headroomlabs-ai/headroom

Also inspect public docs if available:
https://headroom-docs.vercel.app/docs
https://headroom-docs.vercel.app/llms.txt
https://headroom-docs.vercel.app/llms-full.txt

Focus on:
1. how Headroom organizes its codebase
2. how it organizes user, developer, and agent workflows
3. what lessons a Datacore-like AI workflow platform should borrow, consider later, or avoid

Create:
headroom-research-report.md

Use this report structure:
- Executive summary
- What Headroom is
- Codebase organization
- Workflow organization
- Agent integration model
- Benchmark and evidence claims
- Safety, correctness, and privacy risks
- Comparison with a Datacore-like platform
- Lessons: Borrow now / Consider later / Avoid
- Recommended follow-up tasks
- Sources checked
- Open questions

Requirements:
- Source every major claim with repository paths, docs URLs, commands, or public files.
- Do not copy Headroom code.
- Do not implement anything.
- Do not treat GitHub stars or marketing claims as proof.
- Be especially skeptical about compression quality for real coding-agent workloads that need exact line numbers, identifiers, config values, stack traces, and evidence.
```
