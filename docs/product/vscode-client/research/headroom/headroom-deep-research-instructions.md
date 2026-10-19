# Headroom Deep Research Instructions

Last updated: 2026-06-25

## Purpose

Run a second-stage, source-level research pass on Headroom after the initial report:

```text
docs/product/vscode-client/research/headroom/headroom-research-report.md
```

The first report is useful directional research. This task should close the most important open questions with exact file-level evidence, especially around codebase organization, CLI/proxy/MCP workflows, benchmarks, cache behavior, and risks for Datacore's VS Code context/memory direction.

This is research only. Do not change Datacore product code and do not add Headroom as a dependency.

## Required read order

1. `docs/product/vscode-client/research/headroom/headroom-research-report.md`
2. `docs/product/vscode-client/design/product-architecture.md`
3. `docs/product/vscode-client/design/roadmap.md`
4. `docs/product/vscode-client/previews/milestone-2-context-preview.md`
5. `docs/product/vscode-client/instructions/milestone-2-context-implementation-instructions.md`
6. `docs/product/phase-4.5-cache-hints-guide.md`
7. `docs/product/phase-5-lazy-memory-guide.md`
8. `docs/architecture/component-interaction-model.md`

## Research target

Primary public repository:

```text
https://github.com/headroomlabs-ai/headroom
```

Clone or inspect the repository in a temporary location outside the Datacore repo. Record:

1. final canonical repository URL
2. exact commit SHA inspected
3. license file(s)
4. root tree summary

## Deep research questions

### 1. Exact package and command map

Inspect:

```text
pyproject.toml
setup.py / setup.cfg, if present
package.json
sdk/typescript/package.json
Makefile
justfile / taskfile, if present
headroom/cli.py
headroom/cli/
headroom/proxy/
headroom/mcp_registry/
```

Answer:

1. What are the exact Python CLI entrypoints?
2. What commands are officially exposed?
3. What TypeScript package commands are exposed?
4. Which commands are user-facing versus contributor-only?
5. Which commands require local services, provider keys, model downloads, or network access?

### 2. Adapter and boundary map

Inspect the implementation boundaries for:

1. Python SDK / library API
2. TypeScript SDK
3. proxy
4. agent wrapper
5. MCP server/tools
6. dashboard
7. memory/cache/retrieval
8. compression algorithms
9. benchmark/eval harnesses

Produce a concise map showing each adapter, its source path, and the core module(s) it calls.

### 3. MCP tool semantics

Inspect the MCP implementation and tool definitions.

Answer:

1. What tools are actually defined?
2. What are their input/output schemas?
3. Are tools stateful?
4. Where are originals stored for retrieval?
5. How does the tool expose handles or IDs for later retrieval?
6. What error states are represented?
7. Which ideas, if any, could inform future Datacore MCP tools without violating Runtime/Gateway/Coordinator boundaries?

### 4. Benchmark and eval reality check

Inspect:

```text
benchmarks/
agent-evals/
headroom/evals/
scripts/*eval*
scripts/*bench*
```

Answer:

1. What benchmark datasets are used?
2. What metrics are measured?
3. What commands reproduce headline results?
4. Are there exact-detail coding tasks: line numbers, stack traces, config keys, identifiers, patch quality, failing tests, or multi-file edits?
5. Do evals compare compressed versus uncompressed agent outcomes, or only token counts?
6. Which benchmark claims should Datacore treat as credible, unproven, or irrelevant?

### 5. Cache, privacy, and reversibility

Inspect cache/retrieval/storage code and docs.

Answer:

1. Where are originals stored by default?
2. Are cache paths workspace-scoped, user-scoped, or global?
3. Are TTL, deletion, encryption, secret detection, or redaction implemented?
4. How is a compressed fragment linked to the original?
5. What happens when retrieval fails?
6. How would Datacore need to adapt this idea to preserve auditability and operator control?

### 6. Proxy/wrapper risk analysis

Inspect proxy and wrapper code/docs.

Answer:

1. Which providers or agent CLIs are explicitly supported?
2. How are base URLs, API keys, headers, streaming, retries, and model names handled?
3. Does the proxy preserve request/response auditability?
4. Where could it conflict with provider prompt caching or an agent's own context strategy?
5. What lessons apply to Datacore Gateway without bypassing Gateway governance?

### 7. VS Code client relevance

Based on Datacore's current VS Code client direction, answer:

1. What can inform the VS Code context chip and attachment UX now?
2. What can inform future memory/search UX later?
3. What must not be copied into the VS Code client because no published Runtime front-door memory/search contract exists yet?
4. What benchmark would prove selection attachment and memory compression are safe for coding-agent tasks?

## Required deliverable

Create:

```text
docs/product/vscode-client/research/headroom/headroom-deep-research-report.md
```

Use this structure:

```markdown
# Headroom Deep Research Report

Last updated: YYYY-MM-DD

## Executive summary

## Repository and commit inspected

## Exact package and command map

## Adapter and boundary map

## MCP tool semantics

## Benchmark and eval reality check

## Cache, privacy, and reversibility

## Proxy and wrapper risk analysis

## VS Code client relevance

## Datacore lessons

### Borrow now

### Consider later

### Avoid

## Recommended Datacore validation tasks

## Sources checked

## Open questions
```

Every major claim must cite a source path, docs URL, command output, or commit SHA.

## Boundaries

Do not:

1. copy Headroom source into Datacore
2. add dependencies
3. implement Datacore code
4. change Datacore Runtime, Gateway, Coordinator, or VS Code client source
5. turn research recommendations into product commitments
6. use Headroom marketing claims as proof
7. recommend bypassing Datacore Gateway governance with a transparent proxy

Do:

1. inspect exact files and cite them
2. separate facts from interpretation
3. call out unverified or missing evidence
4. preserve Datacore's Runtime/Gateway/Coordinator boundaries
5. focus on lessons that are useful for context, memory, token-cost, and VS Code UX decisions

## Validation

After writing the report, run:

```bash
./scripts/check-docs.sh
```

## Copy/paste task message

```text
Run deep source-level research on Headroom for Datacore VS Code context/memory planning.

Read:
1. docs/product/vscode-client/research/headroom/headroom-deep-research-instructions.md
2. docs/product/vscode-client/research/headroom/headroom-research-report.md
3. docs/product/vscode-client/design/product-architecture.md
4. docs/product/vscode-client/design/roadmap.md
5. docs/product/vscode-client/previews/milestone-2-context-preview.md
6. docs/product/vscode-client/instructions/milestone-2-context-implementation-instructions.md
7. docs/product/phase-4.5-cache-hints-guide.md
8. docs/product/phase-5-lazy-memory-guide.md
9. docs/architecture/component-interaction-model.md

Research target:
https://github.com/headroomlabs-ai/headroom

Clone or inspect Headroom outside the Datacore repo and record the exact commit SHA.

Focus on:
1. exact package and CLI command map
2. adapter boundaries: SDK, proxy, wrapper, MCP, dashboard, cache, compression, evals
3. MCP tool schemas and retrieval semantics
4. benchmark/eval reality, especially exact-detail coding-agent tasks
5. cache privacy, TTL, deletion, workspace scoping, and retrieval failure behavior
6. proxy/wrapper risks for provider caching, streaming, retries, and governance
7. concrete lessons for Datacore VS Code context and memory UX

Create:
docs/product/vscode-client/research/headroom/headroom-deep-research-report.md

Do not change Datacore product code, add dependencies, vendor Headroom code, or create product commitments. Keep all claims source-backed.

Run:
./scripts/check-docs.sh
```
