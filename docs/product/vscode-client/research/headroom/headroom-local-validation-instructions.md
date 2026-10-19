# Headroom Local Validation Instructions

Last updated: 2026-06-25

## Purpose

Validate the Headroom deep research report against a locally cloned repository with `git` available.

This task exists because the previous deep research worker could not clone/download Headroom in their sandbox. They recorded useful research, but left source-verification gaps around the full commit SHA, exact package entrypoints, CCR/cache source, proxy behavior, and benchmark/eval files.

## Baseline

Read:

1. `docs/product/vscode-client/research/headroom/headroom-deep-research-report.md`
2. `docs/product/vscode-client/research/headroom/headroom-deep-research-instructions.md`
3. `docs/product/vscode-client/research/headroom/headroom-research-report.md`

Do not redo the whole research report from scratch. Close the open validation items with exact local-source evidence.

## Research target

Clone outside the Datacore repo:

```bash
git clone https://github.com/headroomlabs-ai/headroom /tmp/headroom-validation
cd /tmp/headroom-validation
git rev-parse HEAD
```

Record:

1. canonical remote URL
2. branch
3. full 40-character commit SHA
4. license file names
5. root tree summary

## Required validation scope

Validate these open questions from the deep report:

1. exact full SHA for the inspected repository
2. exact CLI group definitions and package entrypoints
3. exact commands exposed by `pyproject.toml`, `Makefile`, root `package.json`, and `sdk/typescript/package.json`
4. exact MCP tool definitions and schemas
5. exact CCR/cache TTL, storage path, keying, deletion, and retrieval-failure behavior
6. exact proxy handling for provider protocols, streaming, retries, headers, and error passthrough
7. exact benchmark/eval commands and whether `agent-evals/` covers line numbers, identifiers, stack traces, config values, failing tests, and patch quality
8. exact evidence for cache privacy: encryption, redaction, secret scanning, workspace scoping, pruning, and user deletion controls

## Files to inspect

At minimum inspect:

```text
pyproject.toml
Makefile
package.json
sdk/typescript/package.json
sdk/typescript/src/
headroom/cli/main.py
headroom/cli.py
headroom/cli/proxy.py
headroom/cli/wrap.py
headroom/cli/mcp.py
headroom/cache/
headroom/ccr/
headroom/proxy/
headroom/mcp_registry/
headroom/memory/
headroom/compression/
headroom/evals/
benchmarks/
agent-evals/
tests/
e2e/
.github/workflows/
LICENSE
NOTICE
```

If a listed file or directory is absent, record that explicitly.

## Required deliverable

Create:

```text
docs/product/vscode-client/research/headroom/headroom-local-validation-report.md
```

Use this structure:

```markdown
# Headroom Local Validation Report

Last updated: YYYY-MM-DD

## Executive summary

## Repository pinned

## Findings confirmed from local source

## Findings corrected from earlier reports

## Package and command map

## MCP source validation

## CCR/cache/source validation

## Proxy/source validation

## Benchmark and eval source validation

## Privacy and local-storage validation

## Datacore implications

### Confirmed lessons

### Changed lessons

### Remaining risks

## Recommended Datacore follow-up

## Sources checked

## Open questions
```

## Update existing report if needed

If local source contradicts the deep report, update:

```text
docs/product/vscode-client/research/headroom/headroom-deep-research-report.md
```

Only change factual corrections. Do not rewrite the whole report.

## Boundaries

Do not:

1. copy Headroom source into Datacore
2. add dependencies
3. run provider-key or live model tests unless explicitly available and safe
4. change Datacore product code
5. turn research findings into product commitments
6. recommend bypassing Datacore Gateway governance

Do:

1. cite exact local source paths
2. cite the pinned commit SHA
3. separate source facts from Datacore interpretation
4. call out uncertainty if a behavior cannot be proven from source
5. preserve the existing `research/headroom/` folder organization

## Validation

Run:

```bash
./scripts/check-docs.sh
```

If source corrections touch doc-guarded files, run the relevant package test as well:

```bash
cd packages/operator-diagnostics && bun test tests/doc-guards/docs-audit.test.ts
```

