# Headroom Local Validation Messages

Last updated: 2026-06-25

## Implementation / research message

```text
Run the Headroom local validation pass.

Read:
1. docs/product/vscode-client/research/headroom/headroom-local-validation-instructions.md
2. docs/product/vscode-client/research/headroom/headroom-deep-research-report.md
3. docs/product/vscode-client/research/headroom/headroom-deep-research-instructions.md
4. docs/product/vscode-client/research/headroom/headroom-research-report.md

Clone Headroom outside the Datacore repo:
git clone https://github.com/headroomlabs-ai/headroom /tmp/headroom-validation
cd /tmp/headroom-validation
git rev-parse HEAD

Create:
docs/product/vscode-client/research/headroom/headroom-local-validation-report.md

Goal:
Close the open source-verification gaps from the deep report. Do not redo the entire research report.

Validate from local source:
1. canonical remote URL, branch, full 40-character commit SHA, license files, and root tree
2. exact package entrypoints and CLI commands from pyproject.toml, Makefile, package.json, sdk/typescript/package.json, and CLI source
3. exact MCP tool definitions, schemas, statefulness, retrieval handles, and error states
4. exact CCR/cache TTL, storage paths, keying, deletion, retrieval-failure behavior, and privacy controls
5. exact proxy behavior for providers, headers, streaming, retries, errors, and auditability
6. exact benchmark/eval commands and whether agent-evals covers line numbers, identifiers, stack traces, config values, failing tests, and patch quality
7. any factual corrections needed in the existing deep report

If local source contradicts the deep report, update only the factual sections of:
docs/product/vscode-client/research/headroom/headroom-deep-research-report.md

Do not copy Headroom code, add dependencies, change Datacore product code, run live provider-key tests, or create product commitments.

Run:
./scripts/check-docs.sh
```

## Audit message

```text
Audit the Headroom local validation report.

Read:
1. docs/product/vscode-client/research/headroom/headroom-local-validation-instructions.md
2. docs/product/vscode-client/research/headroom/headroom-local-validation-report.md
3. docs/product/vscode-client/research/headroom/headroom-deep-research-report.md

Check:
1. The report pins the exact canonical URL, branch, full 40-character SHA, and license files.
2. Every major claim cites local source paths, command output, docs URLs, or the pinned commit.
3. The report validates package entrypoints and CLI commands from actual source files.
4. MCP tool definitions and retrieval semantics are source-backed, not inferred from marketing docs.
5. CCR/cache TTL, storage, deletion, failure behavior, and privacy controls are source-backed.
6. Proxy streaming/retry/header/error behavior is source-backed or clearly marked unresolved.
7. Benchmark/eval claims distinguish token savings, generic QA, and exact-detail coding-agent evidence.
8. Any contradictions with the earlier deep report are corrected narrowly.
9. Datacore recommendations preserve Runtime/Gateway/Coordinator boundaries and do not bypass Gateway governance.
10. No Headroom code, dependencies, or product implementation changes were added.

Run:
./scripts/check-docs.sh

Verdict format:
APPROVE or REWORK NEEDED, followed by specific required fixes.
```
