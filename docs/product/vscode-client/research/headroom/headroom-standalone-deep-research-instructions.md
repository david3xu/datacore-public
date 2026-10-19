# Headroom Standalone Deep Research Instructions

Last updated: 2026-06-25

## Purpose

Run deep source-level research on the public Headroom project for a Datacore-like AI workflow platform.

This instruction is fully standalone. You do **not** need access to the Datacore repository.

Your job is to research Headroom's public codebase, workflows, package boundaries, MCP/proxy/cache/eval design, and produce a source-backed report explaining what a Datacore-like platform should borrow, defer, or avoid.

Do not implement code. Do not copy Headroom source. Do not add dependencies to any project.

## Research target

Primary public repository:

```text
https://github.com/headroomlabs-ai/headroom
```

Public docs to inspect if available:

```text
https://headroom-docs.vercel.app/docs
https://headroom-docs.vercel.app/llms.txt
https://headroom-docs.vercel.app/llms-full.txt
https://headroomlabs.ai/
https://pypi.org/project/headroom-ai/
```

Clone or inspect the repository in a temporary location. Record:

1. final canonical repository URL
2. exact commit SHA inspected
3. license file(s)
4. root directory tree summary

## Datacore context you need for comparison

Datacore is an AI workflow platform, not just a token-compression tool.

Think of Datacore as a local/operator-owned platform with these product responsibilities:

1. **Runtime = system of record**
   - owns memory, tasks, audit events, search, facts, questions, lifecycle truth, and operator-visible state
   - front-door clients talk to Runtime first

2. **Coordinator = workflow movement**
   - wakes/resumes workers
   - claims tasks/leases
   - dispatches work
   - writes worker outcomes and coordination evidence back to Runtime

3. **Gateway = model-egress governance**
   - resolves caller identity
   - enforces model/provider policy
   - routes model calls
   - records usage, cost, and governance evidence

4. **Front-door clients**
   - human-facing clients such as Claude Desktop, Claude Code, and a VS Code chat client
   - should not silently send private context
   - should be honest when Runtime does not expose a published contract for a feature

5. **Evidence-driven AI workflow**
   - tasks, decisions, reviews, code references, handoff notes, lessons, and audit events should be recorded
   - AI work should be reviewable, not just conversational

6. **Local-first / operator-owned posture**
   - sensitive source code, logs, and context should not be silently sent to model providers
   - local caches create privacy obligations: retention, deletion, scoping, secret handling, and auditability

7. **Current Datacore interests related to Headroom**
   - context compression
   - reversible retrieval
   - local cache and memory
   - warm-start context
   - semantic search
   - MCP tool design
   - VS Code context chips and selected-text attachment
   - token-cost governance through Gateway
   - benchmark harnesses for real coding-agent workloads

Important comparison boundary:

Headroom may be useful as a reference for compression/retrieval, local proxy, MCP, SDK/wrapper packaging, and benchmarks. It is **not** expected to cover Datacore's full Runtime system-of-record, Coordinator workflow, Gateway governance, task lifecycle, evidence ledger, review workflow, or product-health proof responsibilities.

## What to research deeply

### 1. Exact repository and package organization

Inspect:

```text
README.md
pyproject.toml
setup.py / setup.cfg, if present
package.json
sdk/typescript/package.json
Makefile / justfile / taskfile, if present
headroom/
sdk/typescript/
crates/
docs/
examples/
tests/
e2e/
benchmarks/
agent-evals/
.github/
scripts/
```

Answer:

1. What languages are used?
2. Is this a monorepo, hybrid repo, or single package?
3. Where are Python SDK, TypeScript SDK, CLI, proxy, MCP, dashboard, compression, cache, memory, evals, tests, docs, examples, and Rust/native extensions located?
4. Which files define package exports and public entrypoints?
5. What structure is clear and worth copying?
6. What structure is too complex or risky for a Datacore-like project?

### 2. Exact CLI, package, and workflow command map

Inspect:

```text
pyproject.toml
package.json
sdk/typescript/package.json
headroom/cli.py
headroom/cli/
scripts/
docs quickstart/install pages
README.md
```

Answer:

1. What exact CLI commands are exposed?
2. Which commands are user-facing?
3. Which commands are contributor/test/eval/release commands?
4. Which commands start long-running services such as proxy or dashboard?
5. Which commands require provider keys, network access, model downloads, Python extras, Node packages, or local databases?
6. How does the README guide first-time users from install to first success?
7. How does the project explain library mode versus proxy mode versus wrapper mode versus MCP mode?

### 3. Adapter and boundary map

Map each public integration surface to its source path and core modules:

1. Python library API
2. TypeScript SDK
3. local proxy
4. agent wrappers
5. MCP server/tools
6. dashboard
7. framework adapters
8. memory/cache/retrieval
9. compression algorithms
10. benchmark/eval harnesses

For each surface, answer:

1. What source path owns it?
2. What public command/API exposes it?
3. What core modules does it call?
4. Does it duplicate logic or route through a shared core?
5. What boundary pattern should a Datacore-like project borrow?

### 4. MCP tool semantics

Inspect MCP-related code and docs.

Answer:

1. What MCP tools are actually defined?
2. What are their input and output schemas?
3. Are tools stateless or stateful?
4. Where are original payloads stored for later retrieval?
5. How does a compressed artifact reference its original?
6. What error states exist?
7. How are stats exposed?
8. What ideas could inform future Datacore MCP tools?
9. What ideas would violate Datacore boundaries if copied directly?

Datacore boundary to remember:

Runtime should own memory/task truth. Gateway should own provider/model egress governance. Coordinator should own worker dispatch. A compression MCP tool must not bypass those responsibilities.

### 5. Compression and reversible retrieval correctness

Inspect compression, cache, CCR/retrieval, code-compression, and storage code/docs.

Answer:

1. What compression algorithms or routers exist?
2. How does content-type routing work?
3. How is code compressed?
4. What does "reversible" mean in implementation, not marketing?
5. How are originals keyed, stored, and retrieved?
6. What happens if retrieval fails?
7. Does the model need to know when to retrieve?
8. Are exact line numbers, identifiers, stack traces, config keys, and error strings preserved or only recoverable by retrieval?
9. Which parts are safe for high-level summarization?
10. Which parts are unsafe for correctness-critical coding tasks?

### 6. Benchmark and evaluation reality check

Inspect:

```text
benchmarks/
agent-evals/
headroom/evals/
scripts/*eval*
scripts/*bench*
README benchmark section
docs benchmark pages
```

Answer:

1. What datasets are used?
2. What metrics are measured?
3. What commands reproduce headline results?
4. Are results mostly token savings, answer accuracy, or agent task success?
5. Are there real coding-agent tasks requiring exact patch quality?
6. Do tests include line numbers, identifiers, stack traces, config values, and failing tests?
7. Are compressed and uncompressed outcomes compared?
8. Which claims are credible?
9. Which claims are unproven for Datacore-like workflows?

Datacore needs benchmarks for:

1. multi-file coding changes
2. failing test diagnosis
3. exact stack traces
4. exact config values
5. exact line numbers
6. code review evidence
7. task lifecycle handoff accuracy
8. regression-proof evidence preservation

### 7. Cache, privacy, and local-first behavior

Inspect storage/cache/privacy-related code and docs.

Answer:

1. Where are local caches stored by default?
2. Are caches user-scoped, workspace-scoped, project-scoped, or global?
3. Are TTL, deletion, pruning, encryption, redaction, or secret detection implemented?
4. Is there an audit log of what was compressed and retrieved?
5. Can users inspect or delete cached originals?
6. How does proxy/wrapper mode affect privacy?
7. What must Datacore add if it borrows reversible local caching?

Datacore-specific expectation:

If Datacore ever adopts this pattern, local cache behavior must be visible, scoped, auditable, and controllable by the operator.

### 8. Proxy and wrapper risk analysis

Inspect proxy and wrapper code/docs.

Answer:

1. Which model providers and agent CLIs are supported?
2. How are base URLs, API keys, headers, model names, streaming, retries, and errors handled?
3. Does the proxy preserve request/response auditability?
4. Does it interact safely with provider prompt caching?
5. Could it conflict with an agent's own context strategy?
6. What risks would appear if Datacore inserted compression before Gateway?
7. What risks would appear if Datacore inserted compression inside Gateway?
8. What governance evidence should be recorded for every compressed provider call?

Datacore-specific expectation:

Do not recommend bypassing Gateway with a transparent proxy. Gateway must remain the governance point for provider egress.

### 9. VS Code and front-door UX lessons

Datacore is building a VS Code chat client.

Current front-door UX principles:

1. Chat is the only current surface.
2. No dashboard, Mission Control, task board, worker board, timeline, or code-change UI yet.
3. Selected text must be attached explicitly by the user.
4. Selected text must be bounded by line and byte limits.
5. Oversize selection should be refused, not silently truncated.
6. Token values and secrets must never be rendered.
7. Memory/search must be shown honestly as unavailable/not-supported unless a published Runtime front-door contract exists.
8. The UI must not fabricate assistant answers or fake memory results.

Answer:

1. What Headroom UX ideas help explain context compression or retrieval to a VS Code user?
2. Should the UI show compressed/original token counts?
3. Should the UI show "retrievable original available" indicators?
4. Should users approve compression before sending exact selected code?
5. What should be visible in the transcript after sending context?
6. What would be dangerous or misleading in the VS Code UI?

### 10. Lessons for a Datacore-like platform

Separate conclusions into:

1. **Borrow now** - safe architecture/workflow/doc patterns.
2. **Consider later** - promising ideas needing Datacore-specific validation.
3. **Avoid** - patterns that create correctness, privacy, governance, or product-risk.

Be concrete. For each lesson include:

1. Headroom source evidence
2. why it matters
3. how it maps to Datacore-like responsibilities
4. risk or caveat

## Required deliverable

Create:

```text
headroom-deep-research-report.md
```

Use this structure:

```markdown
# Headroom Deep Research Report

Last updated: YYYY-MM-DD

## Executive summary

## Repository and commit inspected

## Exact repository and package organization

## CLI, package, and workflow command map

## Adapter and boundary map

## MCP tool semantics

## Compression and reversible retrieval correctness

## Benchmark and evaluation reality check

## Cache, privacy, and local-first behavior

## Proxy and wrapper risk analysis

## VS Code and front-door UX lessons

## Lessons for a Datacore-like platform

### Borrow now

### Consider later

### Avoid

## Recommended validation tasks

## Sources checked

## Open questions
```

## Source requirements

Every major claim must cite one of:

1. repository path
2. docs URL
3. README section
4. package/config file
5. source file path
6. command output
7. benchmark command
8. exact commit SHA

The report must distinguish:

1. facts from Headroom source
2. interpretation
3. recommendations for a Datacore-like platform
4. unresolved questions

## Boundaries

Do not:

1. copy or vendor Headroom code
2. implement code
3. add dependencies
4. require private Datacore repo access
5. treat GitHub stars as proof
6. treat marketing benchmark claims as proof
7. recommend bypassing Gateway-style governance with transparent proxying
8. recommend compression for correctness-critical coding tasks without exact-detail validation

Do:

1. inspect exact files
2. record commit SHA
3. cite sources
4. be skeptical about compression quality
5. focus on practical lessons
6. call out privacy and governance obligations

## Copy/paste task message

```text
Run deep source-level research on the public Headroom project for a Datacore-like AI workflow platform.

You do not need access to the Datacore repository. Use the Datacore context embedded in this instruction.

Research target:
https://github.com/headroomlabs-ai/headroom

Also inspect public docs if available:
https://headroom-docs.vercel.app/docs
https://headroom-docs.vercel.app/llms.txt
https://headroom-docs.vercel.app/llms-full.txt
https://headroomlabs.ai/
https://pypi.org/project/headroom-ai/

Clone or inspect the repo in a temporary location and record the exact commit SHA.

Focus on:
1. exact repository and package organization
2. exact CLI/package/workflow command map
3. adapter boundaries: Python SDK, TypeScript SDK, proxy, wrappers, MCP, dashboard, cache, compression, evals
4. MCP tool schemas and retrieval semantics
5. compression and reversible retrieval correctness
6. benchmark/eval reality, especially exact-detail coding-agent tasks
7. cache privacy, TTL, deletion, workspace scoping, secret handling, and retrieval failure behavior
8. proxy/wrapper risks for provider caching, streaming, retries, and governance
9. lessons for VS Code/front-door UX and a Datacore-like platform

Create:
headroom-deep-research-report.md

Do not implement code, add dependencies, vendor Headroom code, or require private Datacore access. Keep all claims source-backed and separate facts from recommendations.
```
