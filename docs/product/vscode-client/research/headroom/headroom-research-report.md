# Headroom Project Research Report
Last updated: 2026-06-25

## Executive summary

Headroom is a public, local-first context-compression layer for LLM applications and coding agents. Its public README describes it as compressing “tool outputs, logs, RAG chunks, files, and conversation history” before content reaches the LLM, with library, proxy, agent-wrapper, and MCP modes. Source: `README.md`, https://github.com/headroomlabs-ai/headroom/blob/main/README.md; PyPI package page, https://pypi.org/project/headroom-ai/.

For a Datacore-like platform, Headroom is most relevant as a reference for packaging multiple integration surfaces around one compression pipeline: Python SDK, TypeScript SDK, local proxy, MCP tools, coding-agent wrappers, benchmarks/evals, and documentation. It should not be treated as a reference architecture for Datacore’s system-of-record responsibilities, task lifecycle, audit trails, Coordinator, Gateway governance, or evidence ledger because those are outside Headroom’s public positioning. Source: standalone Datacore comparison boundary in `<File>headroom-standalone-research-instructions.md</File>`; Headroom README, https://github.com/headroomlabs-ai/headroom/blob/main/README.md.

The main lesson is architectural separation: keep compression/retrieval as a local, inspectable subsystem, expose it through several thin adapters, and provide reproducible benchmarks. The main caveat is correctness: compression claims such as “same answers” and “60–95% fewer tokens” are useful hypotheses, not proof for real coding-agent workloads that require exact line numbers, identifiers, config values, error strings, stack traces, and edit evidence. Source: `README.md` claims and “Proof”/benchmark positioning, https://github.com/headroomlabs-ai/headroom/blob/main/README.md; benchmark/eval directories shown in repo tree, https://github.com/headroomlabs-ai/headroom.

## What Headroom is

Headroom presents itself as “the context compression layer for AI agents” and says it compresses content before it reaches the model provider. The public surfaces include a Python library function, a transparent proxy, a CLI wrapper for coding agents, an MCP server, a TypeScript SDK, framework integrations, and local reversible retrieval. Sources: `README.md`, https://github.com/headroomlabs-ai/headroom/blob/main/README.md; PyPI package page, https://pypi.org/project/headroom-ai/; TypeScript SDK README under `sdk/typescript/README.md`, https://github.com/headroomlabs-ai/headroom/tree/main/sdk/typescript.

Headroom’s public documentation and marketing emphasize token savings, local execution, reversible compression, and compatibility with Claude Code, Codex, Cursor, Aider, Copilot, LangChain, Agno, LiteLLM, MCP, and AWS Strands. These compatibility statements should be recorded as project claims unless independently tested. Sources: project website, https://headroomlabs.ai/; README, https://github.com/headroomlabs-ai/headroom/blob/main/README.md; PyPI page, https://pypi.org/project/headroom-ai/.

## Codebase organization

The repository is a hybrid monorepo. The root contains Python, Rust, TypeScript, documentation, benchmark/eval, Docker, CI, scripts, plugin, and SQL assets. The repository tree includes `.github`, `agent-evals`, `benchmarks`, `crates`, `docker`, `docs`, `e2e`, `examples`, `headroom`, `plugins`, `scripts`, `sdk/typescript`, `sql`, `tests`, and `wiki`. Source: repository root listing, https://github.com/headroomlabs-ai/headroom.

The Python package lives under `headroom/`. Publicly visible subpackages include `audit`, `backends`, `cache`, `capture`, `ccr`, `cli`, `compression`, `dashboard`, `evals`, `graph`, `image`, `install`, `integrations`, `lean_ctx`, `learn`, `mcp_registry`, `memory`, `models`, `observability`, `perf`, `prediction`, `pricing`, `providers`, `proxy`, `relevance`, `reporting`, `rtk`, `storage`, `subscription`, `telemetry`, `tokenizers`, and `transforms`. Key Python entry files include `__init__.py`, `cli.py`, `client.py`, `compress.py`, `pipeline.py`, `config.py`, `paths.py`, and `tools.json`. Source: `headroom/` tree, https://github.com/headroomlabs-ai/headroom/tree/main/headroom.

The TypeScript package is separated under `sdk/typescript/`, with `src`, `examples`, `test`, `package.json`, `tsconfig.json`, `tsup.config.ts`, and `vitest.config.ts`. Its README says `npm install headroom-ai`, exposes `compress`, and provides adapters for Vercel AI SDK, OpenAI SDK, Anthropic SDK, and Google Gemini; it also states that it requires a running Headroom proxy or a Headroom Cloud API key. Source: `sdk/typescript` tree and README excerpt, https://github.com/headroomlabs-ai/headroom/tree/main/sdk/typescript.

Rust appears to be used through a workspace and native extensions: root files include `Cargo.toml`, `Cargo.lock`, `rust-toolchain.toml`, `deny.toml`, and a `crates/` directory; scripts include `build_rust_extension.sh`, and the repository has wheel/CI references for Windows `win_amd64` builds. Sources: root tree, https://github.com/headroomlabs-ai/headroom; `scripts/` tree, https://github.com/headroomlabs-ai/headroom/tree/main/scripts.

The docs site is under `docs/` and is a Next.js/Fumadocs app. `docs/README.md` says the docs app has `app/`, `app/docs`, `app/api/search/route.ts`, `lib/source.ts`, and `lib/layout.shared.tsx`, and can be run with `npm run dev`, `pnpm dev`, or `yarn dev`. Source: `docs/README.md`, https://github.com/headroomlabs-ai/headroom/blob/main/docs/README.md.

The visible testing and validation structure includes `tests/`, `e2e/`, `agent-evals/`, `benchmarks/`, TypeScript `test/`, CI workflows under `.github`, Codecov config, and scripts such as `validate-workflows.sh`, `pr-governance.py`, `record_fixtures.py`, and evaluation/replay tools. Sources: repository root listing, https://github.com/headroomlabs-ai/headroom; `scripts/` tree, https://github.com/headroomlabs-ai/headroom/tree/main/scripts; `sdk/typescript` tree, https://github.com/headroomlabs-ai/headroom/tree/main/sdk/typescript.

## Workflow organization

The README’s onboarding path is: install with `pip install "headroom-ai[all]"` or `npm install headroom-ai`, choose a mode (`headroom wrap claude`, `headroom proxy --port 8787`, or `from headroom import compress`), then run `headroom perf` to see savings. Source: `README.md`, https://github.com/headroomlabs-ai/headroom/blob/main/README.md.

The public quickstart documentation takes a library-first path: install, build a sample message list containing tool output, call `compress(messages, model=...)`, send `result.messages` to the LLM, and inspect fields such as `tokensBefore`, `tokensAfter`, and `tokensSaved`. It separately notes that the TypeScript SDK requires a local Python proxy at `http://localhost:8787`. Source: Quickstart docs, https://headroom-docs.vercel.app/docs/quickstart.

The project also supports proxy-first onboarding. Public install guidance shows `headroom proxy --port 8787`, then setting `ANTHROPIC_BASE_URL=http://localhost:8787` for Claude-style clients or `OPENAI_BASE_URL=http://localhost:8787/v1` for OpenAI-compatible clients. Source: project website, https://headroomlabs.ai/; installation page mirror, https://chopratejas.github.io/headroom/getting-started/.

Agent-wrapper workflows are emphasized through commands such as `headroom wrap claude`, `headroom wrap codex`, `headroom wrap cursor`, `headroom wrap aider`, and `headroom wrap copilot`. These wrappers start or reuse the proxy and route supported agent traffic through Headroom. Sources: README, https://github.com/headroomlabs-ai/headroom/blob/main/README.md; PyPI page, https://pypi.org/project/headroom-ai/.

Developer workflow signals include a large `tests/` suite, `e2e/`, `benchmarks/`, `agent-evals/`, TypeScript `vitest.config.ts`, `codecov.yml`, `.pre-commit-config.yaml`, `.github`, and governance/fixture/replay scripts. However, without opening all CI YAML and test files, the exact required contributor command sequence should be treated as partially unresolved. Sources: repository root tree, https://github.com/headroomlabs-ai/headroom; `scripts/` tree, https://github.com/headroomlabs-ai/headroom/tree/main/scripts; `sdk/typescript` tree, https://github.com/headroomlabs-ai/headroom/tree/main/sdk/typescript.

## Agent integration model

Headroom is not only library-first; it is a combination of library, proxy, wrapper, MCP, and framework-adapter patterns. The README explicitly lists: library `compress(messages)`, proxy `headroom proxy --port 8787`, agent wrapper `headroom wrap claude|codex|cursor|aider|copilot`, MCP server tools, and framework integrations. Source: `README.md`, https://github.com/headroomlabs-ai/headroom/blob/main/README.md.

Inside an agent loop, Headroom sits between the agent/application and the LLM provider. It receives prompts, tool outputs, logs, RAG results, files, and conversation history; applies CacheAligner, ContentRouter, CCR, SmartCrusher, CodeCompressor, and/or text compression; then sends compressed prompts plus retrieval affordances to the model provider. Source: README architecture diagram, https://github.com/headroomlabs-ai/headroom/blob/main/README.md; PyPI architecture text, https://pypi.org/project/headroom-ai/.

The compression model is content-type aware. Public docs describe CodeAwareCompressor as AST-aware and powered by tree-sitter, preserving imports, function/method signatures, class definitions, type annotations, decorators, and error handlers while compressing function bodies, comments, and verbose docstrings. Supported language tiers listed in the docs include Python/JavaScript/TypeScript as Tier 1 and Go/Rust/Java/C/C++ as Tier 2. Source: Code Compression docs, https://headroom-docs.vercel.app/docs/code-compression.

The reversible retrieval model is described as CCR: originals are cached locally and the LLM can call `headroom_retrieve` when it needs original content. The MCP server exposes at least `headroom_compress`, `headroom_retrieve`, and `headroom_stats`. This is a useful design, but it depends on the model recognizing when compressed detail is insufficient and successfully invoking retrieval. Sources: README, https://github.com/headroomlabs-ai/headroom/blob/main/README.md; PyPI page, https://pypi.org/project/headroom-ai/.

## Benchmark and evidence claims

Headroom’s public claims include “60–95% fewer tokens”, “same answers”, “50–90% cost reduction”, and examples such as “10,144 → 1,260 tokens — same FATAL found.” These are project claims; they are not sufficient evidence for Datacore unless reproduced on Datacore-like coding tasks. Sources: README, https://github.com/headroomlabs-ai/headroom/blob/main/README.md; PyPI page, https://pypi.org/project/headroom-ai/; website, https://headroomlabs.ai/.

The repository contains `benchmarks/`, `agent-evals/`, and `headroom/evals/`, suggesting both benchmark and evaluation infrastructure. The root commit snippets mention “coding-agent accuracy A/B framework” in `agent-evals`, which is directionally relevant, but the exact benchmark dataset, metrics, and reproduction commands require deeper file-level inspection. Source: repository root listing and commit snippets, https://github.com/headroomlabs-ai/headroom.

The public quickstart has a synthetic search-results example that demonstrates token counting and compression fields; that is useful for onboarding but should be classified as a generic compression demonstration rather than proof for coding agents. Source: Quickstart docs, https://headroom-docs.vercel.app/docs/quickstart.

The code-compression docs provide structural preservation claims, but preserving syntax and selected structures is not equivalent to preserving exact line numbers, local variable values, error strings, stack traces, config values, or edit-ready evidence. Source: Code Compression docs, https://headroom-docs.vercel.app/docs/code-compression.

## Safety, correctness, and privacy risks

1. **Exact-detail loss risk.** Compressing function bodies, comments, logs, or RAG chunks may remove details a coding agent needs for a correct patch. Even AST-aware compression that preserves signatures may hide the exact local logic where a bug occurs. Source: Code Compression docs preservation/compression split, https://headroom-docs.vercel.app/docs/code-compression.

2. **Retrieval-dependency risk.** CCR assumes originals are available locally and that the model or tool loop retrieves them when needed. If retrieval is not available, not triggered, or not correctly scoped, the model may reason from lossy summaries. Source: README CCR description and MCP tool list, https://github.com/headroomlabs-ai/headroom/blob/main/README.md.

3. **Ordering and evidence-link risk.** Compression can change or omit sequence relationships in logs, test failures, and stack traces. This is especially risky when the decisive evidence is a low-frequency token, exact path, exact config key, or one-line error. Source: project compression scope includes logs, files, RAG chunks, and conversation history, https://github.com/headroomlabs-ai/headroom/blob/main/README.md; Quickstart shows tool-output compression, https://headroom-docs.vercel.app/docs/quickstart.

4. **Proxy/wrapper interaction risk.** Transparent proxy and wrapper modes may conflict with an agent’s own prompt caching, context-window strategy, retries, or transcript expectations. Source: proxy and wrapper commands in README, https://github.com/headroomlabs-ai/headroom/blob/main/README.md; install/proxy guidance, https://chopratejas.github.io/headroom/getting-started/.

5. **Local cache obligations.** “Local-first” reduces silent provider egress but creates retention, secret-handling, deletion, audit, and workspace-boundary obligations for local stores. Source: local-first and CCR claims in README/PyPI, https://github.com/headroomlabs-ai/headroom/blob/main/README.md; https://pypi.org/project/headroom-ai/.

6. **Benchmark-transfer risk.** Token savings and synthetic QA success may not transfer to messy production debugging, multi-file refactoring, or agentic coding benchmarks requiring exact edits. Source: repository contains benchmarks/evals but public headline claims are broad, https://github.com/headroomlabs-ai/headroom; README claims, https://github.com/headroomlabs-ai/headroom/blob/main/README.md.

## Comparison with a Datacore-like platform

Headroom overlaps with Datacore interests in context compression, local caching, MCP exposure, proxy routing, token savings, and agent compatibility. It does not publicly position itself as a runtime system of record for task state, audit, search, lifecycle truth, operator-visible workflow state, evidence review, or governance. Sources: Datacore context in `<File>headroom-standalone-research-instructions.md</File>`; Headroom README, https://github.com/headroomlabs-ai/headroom/blob/main/README.md.

Datacore should view Headroom as a compression/retrieval subsystem reference, not as a full workflow-platform reference. The strongest architectural pattern to borrow is the separation between core transforms and integration adapters. The weakest area for Datacore adoption without validation is relying on compressed context for correctness-critical software engineering decisions. Sources: `headroom/` subpackage organization, https://github.com/headroomlabs-ai/headroom/tree/main/headroom; SDK/proxy/wrapper/MCP claims in README, https://github.com/headroomlabs-ai/headroom/blob/main/README.md.

A Datacore-like platform would need stronger governance than Headroom’s public materials demonstrate: explicit task records, decision logs, model-egress policy, provider routing evidence, per-task cost accounting, retrieval audit logs, review verdicts, and operator-visible state transitions. Source: Datacore context in `<File>headroom-standalone-research-instructions.md</File>`.

## Lessons

### Borrow now

- **Hybrid monorepo layout with clear adapter boundaries.** Keep core runtime/compression modules separate from CLI, proxy, MCP, SDK, integrations, tests, evals, docs, and examples. Headroom’s root layout and `headroom/` subpackages make these surfaces discoverable. Sources: root tree, https://github.com/headroomlabs-ai/headroom; `headroom/` tree, https://github.com/headroomlabs-ai/headroom/tree/main/headroom.
- **Multi-mode onboarding.** Offer one-function SDK, proxy, wrapper, and MCP paths, but explain when to use each. Headroom’s README and quickstart do this well. Sources: README, https://github.com/headroomlabs-ai/headroom/blob/main/README.md; Quickstart, https://headroom-docs.vercel.app/docs/quickstart.
- **MCP tool minimalism.** A small tool set such as compress/retrieve/stats is easier to reason about than many overlapping tools. Source: README/PyPI MCP tool list, https://github.com/headroomlabs-ai/headroom/blob/main/README.md; https://pypi.org/project/headroom-ai/.
- **Local-first retrieval as a design principle.** Store originals locally and retrieve on demand, but add Datacore-specific audit and policy controls. Source: CCR/local-first claims, https://github.com/headroomlabs-ai/headroom/blob/main/README.md.
- **Benchmark/eval directories as first-class product assets.** Keep `benchmarks/`, `agent-evals/`, and reproducibility scripts visible at the top level. Source: root tree, https://github.com/headroomlabs-ai/headroom.

### Consider later

- **AST-aware code compression.** Useful for browsing and high-level reasoning, but Datacore must test it against exact-edit tasks, failing tests, stack traces, and multi-file changes before production use. Source: Code Compression docs, https://headroom-docs.vercel.app/docs/code-compression.
- **Transparent proxy mode.** Convenient for adoption, but Datacore should validate interactions with Claude Code, Codex, Cursor, Copilot, and internal caching strategies before encouraging default use. Sources: README proxy/wrapper commands, https://github.com/headroomlabs-ai/headroom/blob/main/README.md; installation guidance, https://chopratejas.github.io/headroom/getting-started/.
- **TypeScript SDK backed by local Python proxy.** This keeps compression logic centralized, but adds operational dependency on a local service. Source: Quickstart note that TypeScript SDK requires the proxy, https://headroom-docs.vercel.app/docs/quickstart; `sdk/typescript` README, https://github.com/headroomlabs-ai/headroom/tree/main/sdk/typescript.
- **Output-token reduction.** Potentially useful for cost control, but risky if it suppresses rationale or evidence that Datacore needs for audit. Source: README/PyPI output-token reduction claim, https://github.com/headroomlabs-ai/headroom/blob/main/README.md; https://pypi.org/project/headroom-ai/.

### Avoid

- **Do not market “same answers” as proof.** Treat it as a benchmark hypothesis until reproduced on real coding-agent workloads with exact-detail checks. Source: Headroom README claim, https://github.com/headroomlabs-ai/headroom/blob/main/README.md.
- **Do not compress correctness-critical evidence without retrieval/audit fallback.** Stack traces, config values, line numbers, identifiers, patch hunks, and test outputs need exact preservation or reversible access. Source: Code Compression docs show body/comment/docstring compression, https://headroom-docs.vercel.app/docs/code-compression.
- **Do not let proxy convenience bypass governance.** Datacore’s Gateway should retain policy, identity, model routing, cost evidence, and provider-egress records even if compression is inserted into the path. Source: Datacore boundary in `<File>headroom-standalone-research-instructions.md</File>`; Headroom proxy positioning, https://github.com/headroomlabs-ai/headroom/blob/main/README.md.
- **Do not count stars, forks, or marketing pages as quality evidence.** They may indicate attention, not correctness or suitability. Source: user requirement in `<File>headroom-standalone-research-instructions.md</File>`.

## Recommended follow-up tasks

1. Clone the public repository in a controlled environment and record the exact commit SHA, final canonical URL, root tree, and license files. Source target: https://github.com/headroomlabs-ai/headroom.
2. Inspect `pyproject.toml`, root `package.json`, `sdk/typescript/package.json`, `Makefile`, and CLI source files to extract exact entrypoints and commands. Source paths: `pyproject.toml`, `package.json`, `sdk/typescript/package.json`, `Makefile`, `headroom/cli.py`, `headroom/cli/`.
3. Read `benchmarks/`, `agent-evals/`, and `headroom/evals/` to identify datasets, metrics, and reproduction commands. Source paths: `benchmarks/`, `agent-evals/`, `headroom/evals/`.
4. Run a Datacore-style validation set with exact-detail tasks: line numbers, config keys, stack traces, error messages, multi-file edits, test-failure diagnosis, and regression-proof evidence.
5. Test wrapper/proxy compatibility with Claude Code, Codex, Cursor, Copilot, Aider, and an MCP client, recording request/response traces and provider egress.
6. Evaluate local cache privacy: storage location, deletion, TTL, workspace scoping, secret detection, encryption, and auditability.
7. Compare Headroom’s MCP tool semantics with Datacore’s desired Runtime/Gateway/Coordinator boundaries before adopting tool names or routes.

## Sources checked

- User-provided standalone instructions: `<File>headroom-standalone-research-instructions.md</File>`.
- Repository root: https://github.com/headroomlabs-ai/headroom.
- Repository README: https://github.com/headroomlabs-ai/headroom/blob/main/README.md.
- Python package tree: https://github.com/headroomlabs-ai/headroom/tree/main/headroom.
- TypeScript SDK tree and README: https://github.com/headroomlabs-ai/headroom/tree/main/sdk/typescript.
- Scripts tree: https://github.com/headroomlabs-ai/headroom/tree/main/scripts.
- Docs README: https://github.com/headroomlabs-ai/headroom/blob/main/docs/README.md.
- Public docs quickstart: https://headroom-docs.vercel.app/docs/quickstart.
- Public docs code compression: https://headroom-docs.vercel.app/docs/code-compression.
- Project website: https://headroomlabs.ai/.
- PyPI package page: https://pypi.org/project/headroom-ai/.
- Installation page mirror found in search: https://chopratejas.github.io/headroom/getting-started/.

## Open questions

- What is the exact canonical repository URL if older `chopratejas/headroom` links redirect? The current target inspected was `https://github.com/headroomlabs-ai/headroom`.
- What exact CLI entrypoints are defined in `pyproject.toml`, and what commands are officially supported beyond those shown in README/PyPI/docs?
- Which benchmark commands reproduce the headline token-savings and answer-accuracy claims?
- Do `agent-evals/` benchmarks include exact line numbers, identifiers, config values, stack traces, and patch-quality checks, or mainly high-level success metrics?
- What are the default local cache paths, TTLs, deletion semantics, workspace boundaries, and secret-handling controls?
- How robust is `headroom_retrieve` when the model must recover exact evidence during a multi-step coding task?
- How does transparent proxy mode interact with provider prompt caching, Claude Code/Codex/Cursor/Copilot internal state, retries, and streaming?
