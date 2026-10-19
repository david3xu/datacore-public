# Headroom Deep Research Report
Last updated: 2026-06-25

## Executive summary

This report inspects the public Headroom project as a source-level reference for a Datacore-like AI workflow platform. Headroom publicly describes itself as a local-first context optimization layer that compresses tool outputs, logs, files, RAG chunks, and conversation history before content reaches an LLM provider. It exposes multiple integration surfaces: Python SDK, TypeScript SDK, local proxy, agent wrappers, MCP tools, framework integrations, memory/cache, and benchmark/eval harnesses. Sources: repository root and README listing (`README.md`, root tree), https://github.com/headroomlabs-ai/headroom; PyPI page, https://pypi.org/project/headroom-ai/; public website, https://headroomlabs.ai/.

The strongest Datacore-relevant pattern is **adapter separation around a shared core**: `headroom/` owns Python runtime modules, `sdk/typescript/` owns the TypeScript package, `headroom/proxy/` and `headroom/cli/proxy.py` own proxy mode, `headroom/cli/wrap.py` and provider installer modules own wrapper mode, `headroom/cli/mcp.py` / memory MCP files own MCP exposure, and `benchmarks/`, `agent-evals/`, `headroom/evals/`, `tests/`, and `e2e/` make validation visible. Sources: repository root tree, https://github.com/headroomlabs-ai/headroom; Python package tree, https://github.com/headroomlabs-ai/headroom/tree/main/headroom; CLI tree, https://github.com/headroomlabs-ai/headroom/tree/main/headroom/cli; TypeScript SDK tree, https://github.com/headroomlabs-ai/headroom/tree/main/sdk/typescript.

The biggest Datacore caveat is that Headroom’s headline claims such as “60–95% fewer tokens” and “same answers” are not sufficient proof for correctness-critical coding-agent workflows. The public benchmark documentation includes token/latency/HTML-extraction metrics and production telemetry, while the repository also has `agent-evals/` and recent “coding-agent accuracy A/B framework” work. However, the public evidence still needs Datacore-specific reproduction for exact line numbers, identifiers, config values, stack traces, patch quality, test-failure diagnosis, and lifecycle handoff evidence. Sources: benchmark docs, https://chopratejas.github.io/headroom/benchmarks/; repository root showing `agent-evals` and `benchmarks`, https://github.com/headroomlabs-ai/headroom; Headroom deep-research instruction file `<File>headroom-standalone-deep-research-instructions.md</File>`.

Important limitation: I attempted to clone the repository in the Python sandbox, but `git` is not installed in that environment. I also attempted to download the repository ZIP through Python, but outbound access failed with a tunnel error. Therefore, this report is based on public GitHub pages, public docs, PyPI, and indexed source/documentation snippets. The public GitHub root page at inspection time showed latest short commit `90734b6` with commit message `fix (proxy): keep large compression results on the critical path (#296)`. A later local validation pass resolved the full commit SHA as `90734b691a50669eaaae7c8739243e7bfc313326`; see `docs/product/vscode-client/research/headroom/headroom-local-validation-report.md`.

## Repository and commit inspected

- **Canonical repository inspected:** `https://github.com/headroomlabs-ai/headroom`. The public root page shows this as the active target and lists the project as `headroomlabs-ai / headroom`. Source: repository root, https://github.com/headroomlabs-ai/headroom.
- **Commit observed from public GitHub root:** short SHA `90734b6`, shown as the latest commit on `main` with message `fix (proxy): keep large compression results on the critical path (#296)`. Source: repository root listing, https://github.com/headroomlabs-ai/headroom.
- **Full SHA status:** resolved by later local validation as `90734b691a50669eaaae7c8739243e7bfc313326`; see `docs/product/vscode-client/research/headroom/headroom-local-validation-report.md`.
- **License:** Headroom is advertised as open-source under Apache 2.0; the root tree includes `LICENSE` and `NOTICE`. Sources: public website text “Apache 2.0”, https://headroomlabs.ai/; repository root listing, https://github.com/headroomlabs-ai/headroom.
- **Root tree summary:** visible top-level directories include `.claude-plugin`, `.codegraph`, `.devcontainer`, `.github`, `.serena`, `REALIGNMENT`, `agent-evals`, `benchmarks`, `crates`, `docker`, `docs`, `e2e`, `examples`, `headroom`, `plugins`, `scripts`, `sdk/typescript`, `sql`, `tests`, and `wiki`; root files include `README.md`, `pyproject.toml`, `Cargo.toml`, `Cargo.lock`, `Makefile`, `Dockerfile`, `docker-compose.yml`, `LICENSE`, `NOTICE`, `CONTRIBUTING.md`, `SECURITY.md`, `RUST_DEV.md`, `codecov.yml`, `mkdocs.yml`, and `uv.lock`. Source: repository root listing, https://github.com/headroomlabs-ai/headroom.

## Exact repository and package organization

**Fact.** Headroom is a hybrid monorepo rather than a single Python-only package. It includes a Python package under `headroom/`, a TypeScript SDK under `sdk/typescript/`, Rust/native extension assets under `crates/` plus root `Cargo.toml`/`Cargo.lock`, docs under `docs/` and `wiki/`, tests under `tests/` and `e2e/`, benchmark/eval assets under `benchmarks/`, `agent-evals/`, and `headroom/evals/`, and deployment assets under `docker/`, root Docker files, and install scripts. Sources: repository root, https://github.com/headroomlabs-ai/headroom; Python package tree, https://github.com/headroomlabs-ai/headroom/tree/main/headroom; TypeScript SDK tree, https://github.com/headroomlabs-ai/headroom/tree/main/sdk/typescript.

**Python runtime layout.** The `headroom/` package is broad and modular. Publicly visible folders include `audit`, `backends`, `cache`, `capture`, `ccr`, `cli`, `compression`, `dashboard`, `evals`, `graph`, `image`, `install`, `integrations`, `lean_ctx`, `learn`, `mcp_registry`, `memory`, `models`, `observability`, `perf`, `prediction`, `pricing`, `providers`, `proxy`, `relevance`, `reporting`, `rtk`, `storage`, `subscription`, `telemetry`, `tokenizers`, and `transforms`. Publicly visible package files include `__init__.py`, `_version.py`, `agent_savings.py`, `binaries.py`, `cli.py`, `client.py`, `compress.py`, `config.py`, `exceptions.py`, `hooks.py`, `onnx_runtime.py`, `parser.py`, `paths.py`, `pipeline.py`, `py.typed`, `release_version.py`, `shared_context.py`, `tokenizer.py`, `tools.json`, `update_check.py`, and `utils.py`. Source: `headroom/` tree, https://github.com/headroomlabs-ai/headroom/tree/main/headroom.

**CLI layout.** The `headroom/cli/` directory separates command groups into files such as `agent_savings.py`, `audit.py`, `capture.py`, `copilot_auth.py`, `doctor.py`, `evals.py`, `init.py`, `install.py`, `learn.py`, `main.py`, `mcp.py`, `memory.py`, `output_savings.py`, `perf.py`, `proxy.py`, `toin_publish.py`, `tools.py`, `update.py`, `wrap.py`, and `wrap_rtk_metrics.py`. This is a useful boundary because commands are visible as separate modules rather than concentrated in one large CLI file. Source: CLI tree, https://github.com/headroomlabs-ai/headroom/tree/main/headroom/cli.

**TypeScript SDK layout.** The TypeScript SDK lives under `sdk/typescript/` with `src`, `examples`, `test`, `package.json`, `package-lock.json`, `tsconfig.json`, `tsup.config.ts`, and `vitest.config.ts`. Its README advertises `npm install headroom-ai`, a `compress()` API, and adapters/wrappers for Vercel AI SDK, OpenAI SDK, Anthropic SDK, and Google Gemini; it also says the SDK requires a running Headroom proxy or a Headroom Cloud API key. Sources: TypeScript SDK tree and README excerpt, https://github.com/headroomlabs-ai/headroom/tree/main/sdk/typescript; Quickstart note on TS proxy dependency, https://headroom-docs.vercel.app/docs/quickstart.

**Docs layout.** The `docs/README.md` says the docs site is a Next.js/Fumadocs application with `app/`, `app/docs`, `app/api/search/route.ts`, `lib/source.ts`, and `lib/layout.shared.tsx`, and can be run with `npm run dev`, `pnpm dev`, or `yarn dev`. Source: `docs/README.md`, https://github.com/headroomlabs-ai/headroom/blob/main/docs/README.md.

**Interpretation for Datacore.** The structure worth copying is the explicit separation of SDK, proxy, CLI, MCP, memory/cache, compression, docs, e2e, and benchmark surfaces. The structure to treat carefully is the large number of runtime modules and CLI commands: for Datacore, premature breadth could blur Runtime, Coordinator, Gateway, and front-door boundaries.

## CLI, package, and workflow command map

**Install commands.** Public docs and PyPI show `pip install "headroom-ai[all]"`, `pip install "headroom-ai[proxy]"`, `pip install "headroom-ai[mcp]"`, and `npm install headroom-ai`. The installation profile docs identify Python 3.10+ support and optional extras such as `proxy`, `proxy-prod`, `code`, `ml`, `memory`, `memory-stack`, `relevance`, `image`, `reports`, `otel`, `anyllm`, `langchain`, and `agno`. Sources: PyPI page, https://pypi.org/project/headroom-ai/; installation/dependency source summary, https://deepwiki.com/chopratejas/headroom/2.1-installation-and-dependencies; Quickstart, https://headroom-docs.vercel.app/docs/quickstart.

**User-facing commands from README/docs.** The public onboarding commands include `headroom wrap claude`, `headroom wrap codex`, `headroom wrap cursor`, `headroom wrap aider`, `headroom wrap copilot`, `headroom proxy --port 8787`, `headroom perf`, `headroom mcp install`, and persistent install commands such as `headroom install apply --preset persistent-service --providers auto`, `headroom install status`, `headroom install start`, `headroom install stop`, `headroom install restart`, and `headroom install remove`. Sources: README/PyPI onboarding text, https://pypi.org/project/headroom-ai/; public website, https://headroomlabs.ai/; MCP docs, https://chopratejas.github.io/headroom/mcp/; persistent installs docs, https://chopratejas.github.io/headroom/persistent-installs/.

**Proxy commands.** The proxy docs show `headroom proxy`, `headroom proxy --port 8080`, and a fuller form with `--host 0.0.0.0`, `--port 8787`, `--log-file /var/log/headroom.jsonl`, and `--budget 100.0`. Proxy docs also list options such as `--mode token|cache`, `--no-optimize`, `--no-cache`, `--no-rate-limit`, `--log-file`, `--budget`, `--code-aware`, `--no-code-aware`, `--anthropic-api-url`, and `--openai-api-url`. Sources: proxy docs, https://chopratejas.github.io/headroom/proxy/; proxy configuration source summary, https://deepwiki.com/chopratejas/headroom/4.1-proxy-configuration-and-deployment.

**Agent routing commands.** Headroom examples route Claude Code with `ANTHROPIC_BASE_URL=http://localhost:8787 claude` and OpenAI-compatible clients with `OPENAI_BASE_URL=http://localhost:8787/v1 your-app`; GitHub Copilot CLI is shown as `headroom wrap copilot -- --model claude-sonnet-4-20250514`. Sources: proxy docs, https://chopratejas.github.io/headroom/proxy/; public website, https://headroomlabs.ai/.

**Contributor/eval commands.** The `agent-evals/Makefile` exposes `make install`, `make lint`, `make fmt`, `make typecheck`, `make test`, `make test-live`, and `make gate`. It says `make test` skips `live` and `real_llm`, while `make test-live` includes live tests and requires provider keys. Source: `agent-evals/Makefile`, https://github.com/headroomlabs-ai/headroom/blob/main/agent-evals/Makefile.

**Dependency and service implications.** Proxy mode requires the `proxy` extra and a local HTTP server; TypeScript SDK mode requires a running local proxy unless using a cloud API key; ML text compression may require model downloads/heavy dependencies; code-aware compression requires tree-sitter language support; live evals require provider keys. Sources: Quickstart TS proxy note, https://headroom-docs.vercel.app/docs/quickstart; installation/dependency source summary, https://deepwiki.com/chopratejas/headroom/2.1-installation-and-dependencies; agent-evals Makefile, https://github.com/headroomlabs-ai/headroom/blob/main/agent-evals/Makefile.

## Adapter and boundary map

- **Python library API:** exposed by `from headroom import compress`, `headroom.compress`, and `headroom.client:HeadroomClient`; it routes into shared transform/compression pipeline concepts such as ContentRouter, SmartCrusher, CacheAligner, CCR, and Kompress. Sources: README/PyPI API text, https://pypi.org/project/headroom-ai/; getting-started source summary, https://deepwiki.com/chopratejas/headroom/2-getting-started.
- **TypeScript SDK:** located under `sdk/typescript/`; exposes `compress()` and framework wrappers, but docs say it calls the Python proxy or Headroom Cloud API rather than duplicating the Python compression implementation locally. Sources: TypeScript SDK tree, https://github.com/headroomlabs-ai/headroom/tree/main/sdk/typescript; Quickstart, https://headroom-docs.vercel.app/docs/quickstart.
- **Local proxy:** located under `headroom/proxy/` and exposed by `headroom/cli/proxy.py` / `headroom proxy`; docs describe a FastAPI server that intercepts OpenAI, Anthropic, Gemini, Cloud Code, and related endpoints and applies optimization before forwarding. Sources: proxy source summary, https://deepwiki.com/chopratejas/headroom/4-proxy-server; proxy docs, https://chopratejas.github.io/headroom/proxy/.
- **Agent wrappers:** exposed by `headroom wrap ...` and owned by `headroom/cli/wrap.py` plus provider-specific modules under `headroom/providers/`; public docs mention Claude Code, Codex, Cursor, Aider, Copilot, OpenClaw, and other supported tools. Sources: CLI tree, https://github.com/headroomlabs-ai/headroom/tree/main/headroom/cli; repository root snippets mentioning providers, https://github.com/headroomlabs-ai/headroom; public website, https://headroomlabs.ai/.
- **MCP tools:** exposed by `headroom mcp install` and tools `headroom_compress`, `headroom_retrieve`, and `headroom_stats`; relevant source paths include `headroom/cli/mcp.py`, `headroom/mcp_registry/`, and memory MCP modules. Sources: MCP docs, https://chopratejas.github.io/headroom/mcp/; CLI tree, https://github.com/headroomlabs-ai/headroom/tree/main/headroom/cli; Python package tree, https://github.com/headroomlabs-ai/headroom/tree/main/headroom.
- **Dashboard:** visible as `headroom/dashboard/`; public website links “Dashboard”, but this report did not verify dashboard commands or code behavior. Sources: Python package tree, https://github.com/headroomlabs-ai/headroom/tree/main/headroom; public website, https://headroomlabs.ai/.
- **Cache/retrieval:** visible as `headroom/cache/` and `headroom/ccr/`; CCR stores originals and retrieves by hash through MCP/proxy retrieval paths. Sources: Python package tree, https://github.com/headroomlabs-ai/headroom/tree/main/headroom; CCR source summary, https://deepwiki.com/chopratejas/headroom/3.3-ccr:-compress-cache-retrieve-system.
- **Compression algorithms:** visible in `headroom/compression/`, `headroom/transforms/`, `headroom/relevance/`, `headroom/tokenizers/`, and Rust `crates/`; docs describe ContentRouter, SmartCrusher, CodeCompressor, Kompress, Magika detection, and structure masks. Sources: compression docs, https://chopratejas.github.io/headroom/compression/; Code Compression docs, https://headroom-docs.vercel.app/docs/code-compression; repository root and Python tree, https://github.com/headroomlabs-ai/headroom/tree/main/headroom.
- **Benchmark/eval harnesses:** visible at `benchmarks/`, `agent-evals/`, and `headroom/evals/`; `agent-evals/Makefile` defines a local gate and live-test separation. Sources: root tree, https://github.com/headroomlabs-ai/headroom; `agent-evals/Makefile`, https://github.com/headroomlabs-ai/headroom/blob/main/agent-evals/Makefile.

**Datacore boundary lesson.** This adapter map is worth borrowing, but Datacore must keep governance boundaries explicit: Runtime owns task/memory truth, Coordinator owns work movement, Gateway owns provider egress. Headroom-style compression should be a governed subsystem, not an untracked shortcut around Gateway.

## MCP tool semantics

**Defined tools.** Public MCP docs define three tools: `headroom_compress`, `headroom_retrieve`, and `headroom_stats`. `headroom_compress` takes required `content` and returns `compressed`, `hash`, `original_tokens`, `compressed_tokens`, `savings_percent`, and `transforms`. `headroom_retrieve` takes required `hash` and optional `query`, returning either `original_content` for full retrieval or `results` for query/search retrieval plus a `source` value such as `local` or `proxy`. `headroom_stats` returns `compressions`, `retrievals`, `tokens_saved`, `savings_percent`, `estimated_cost_saved_usd`, `recent_events`, sub-agent stats, combined totals, and proxy cache/request stats if the proxy is running. Source: MCP docs, https://chopratejas.github.io/headroom/mcp/.

**Statefulness.** MCP compression is stateful because `headroom_compress` stores the original locally for later retrieval by hash. MCP docs say originals are stored locally for the session with a 1-hour TTL; the CCR source summary says `CompressionStore` typically uses a 30-minute default TTL (`ttl=1800s`). This discrepancy should be resolved by inspecting exact current source. Sources: MCP docs, https://chopratejas.github.io/headroom/mcp/; CCR source summary, https://deepwiki.com/chopratejas/headroom/3.3-ccr:-compress-cache-retrieve-system.

**Retrieval semantics.** Retrieval checks the MCP local store first, then falls back to the proxy store; hashes from either source are intended to work transparently. The compressed artifact references its original through a hash key, and public CCR descriptions mention retrieval markers like `[Retrieve more: hash=abc123]`. Sources: MCP docs, https://chopratejas.github.io/headroom/mcp/; CCR source summary, https://deepwiki.com/chopratejas/headroom/3.3-ccr:-compress-cache-retrieve-system.

**Datacore lesson.** The minimal compress/retrieve/stats tool shape is useful, but Datacore should not copy it as a direct memory/task contract. A Datacore MCP tool should report provenance, workspace scope, caller identity, TTL/deletion policy, whether the content has already crossed Gateway, and whether retrieval was full, partial, failed, or refused.

## Compression and reversible retrieval correctness

**Compression routing.** Public docs describe a ContentRouter that detects content type and routes to specialized compressors. The compression docs describe ML-based detection using Magika, structure preservation, optional Kompress ML compression, and CCR storage for reversibility. Source: compression docs, https://chopratejas.github.io/headroom/compression/.

**Code compression.** CodeAwareCompressor is described as AST-aware and powered by tree-sitter. It preserves imports, function/method signatures, class definitions, type annotations, decorators, and error handlers, while compressing function bodies, comments, and verbose docstrings. Tier 1 languages are Python, JavaScript, and TypeScript; Tier 2 languages include Go, Rust, Java, C, and C++. Source: Code Compression docs, https://headroom-docs.vercel.app/docs/code-compression.

**Reversibility in implementation terms.** “Reversible” means the original is cached, keyed by a hash, and later retrieved through `headroom_retrieve`, `/v1/retrieve`, or a CCR response handler; it does not mean the compressed text itself losslessly encodes all details. Source: MCP docs, https://chopratejas.github.io/headroom/mcp/; CCR source summary, https://deepwiki.com/chopratejas/headroom/3.3-ccr:-compress-cache-retrieve-system.

**Retrieval failure risk.** Public docs do not prove that the model will always know when to retrieve, that retrieval will remain available when needed, or that partial query retrieval will include all decisive details. Therefore, for Datacore, exact identifiers, stack traces, config keys, line numbers, error strings, patch hunks, and failing-test output should be either preserved exactly or retrieved under auditable control before the agent makes a correctness-critical decision.

**Safe vs unsafe uses.** Headroom-style compression is safer for high-level summarization, large repetitive JSON arrays, noisy logs where the task is to find broad anomalies, onboarding previews, and cost estimation. It is unsafe as a default for edit-critical code, exact stack traces, failing test assertions, config migrations, security-sensitive logs, and task handoff evidence unless exact-detail tests prove no loss or retrieval is mandatory and auditable.

## Benchmark and evaluation reality check

**Public benchmark claims.** Benchmark docs claim 98.2% recall on article extraction with 94.9% compression, 52ms median proxy overhead in production, and 1.4B tokens saved across 249 instances. They also list compression results for JSON arrays, shell output, build logs, grep results, and Python source, noting that grep results and Python source showed 0% compression in that benchmark and that code passed through to preserve correctness. Source: benchmark docs, https://chopratejas.github.io/headroom/benchmarks/; wiki benchmark source page, https://github.com/headroomlabs-ai/headroom/blob/main/wiki/benchmarks.md.

**Eval infrastructure.** The repository has `benchmarks/`, `agent-evals/`, `headroom/evals/`, scripts such as `eval_output_shaper.py`, and `agent-evals/Makefile`. The `agent-evals/Makefile` separates unit tests from live/real-LLM tests and defines a push gate of lint + typecheck + unit tests. Sources: repository root, https://github.com/headroomlabs-ai/headroom; scripts tree, https://github.com/headroomlabs-ai/headroom/tree/main/scripts; `agent-evals/Makefile`, https://github.com/headroomlabs-ai/headroom/blob/main/agent-evals/Makefile.

**Reality check for Datacore.** The public benchmarks are useful for compression and latency orientation, but they do not yet establish Datacore-grade correctness for multi-file coding changes, failing-test diagnosis, exact stack traces, exact config values, exact line numbers, code-review evidence, task lifecycle handoff accuracy, or regression-proof evidence preservation. The presence of recent `agent-evals` work is promising, but Datacore should reproduce exact-detail coding tasks before borrowing compression into a workflow-critical path.

## Cache, privacy, and local-first behavior

**Filesystem contract.** Headroom documents a two-root model: `HEADROOM_CONFIG_DIR` defaults to `~/.headroom/config` for user/admin-authored configuration, and `HEADROOM_WORKSPACE_DIR` defaults to `~/.headroom` for runtime state written by proxy and CLI. Workspace resources include `proxy_savings.json`, `toin.json`, `subscription_state.json`, `memory.db`, `memories/`, `license_cache.json`, `session_stats.jsonl`, `sync_state.json`, `bridge_state.json`, `logs/`, `logs/debug_400/`, `bin/rtk[.exe]`, `deploy/`, and `.beacon_lock_<port>`. Sources: filesystem contract docs, https://chopratejas.github.io/headroom/filesystem-contract/; GitHub wiki source page, https://github.com/headroomlabs-ai/headroom/blob/main/wiki/filesystem-contract.md.

**Workspace scoping.** Public source summaries say memory routing has a `PROJECT` default mode intended to prevent memories bleeding across projects by using physically isolated SQLite database files, with project detection based on request headers or parsed working-directory environment blocks. Source: `headroom/memory/storage_router.py` source page excerpt, https://github.com/chopratejas/headroom/blob/main/headroom/memory/storage_router.py.

**Telemetry and logs.** Proxy docs say anonymous aggregate telemetry is off by default and can be enabled with `HEADROOM_TELEMETRY=on` or `headroom proxy --telemetry`; OTEL metrics and Langfuse tracing are separately configured. Proxy docs also support JSONL log files through `--log-file`. Source: proxy docs, https://chopratejas.github.io/headroom/proxy/.

**Privacy interpretation.** Local-first design reduces silent provider egress, but it creates obligations: users need visibility into what originals were cached, where they live, how long they remain, whether secrets are redacted, how deletion works, and which workspace/project can retrieve them. The public docs identify locations and some TTL behavior, but this report did not verify encryption-at-rest, secret detection, deletion commands for cached originals, or retrieval audit completeness.

## Proxy and wrapper risk analysis

**Supported proxy/provider surfaces.** Public docs and source summaries describe a FastAPI proxy that handles Anthropic, OpenAI-compatible routes, Gemini, Cloud Code/Vertex-like surfaces, LiteLLM/anyllm backends, and wrapper entrypoints for coding agents such as Claude Code, Codex, Cursor, Aider, Copilot, OpenClaw, and others. Sources: proxy docs, https://chopratejas.github.io/headroom/proxy/; proxy architecture summary, https://deepwiki.com/chopratejas/headroom/4-proxy-server; public website, https://headroomlabs.ai/.

**Provider caching interaction.** Headroom explicitly tries to stabilize prefixes for provider KV/prompt caching through CacheAligner and a proxy `cache` mode; the proxy configuration summary distinguishes `token` mode for maximum compression from `cache` mode for prefix-cache stability. Sources: public website, https://headroomlabs.ai/; proxy source summary, https://deepwiki.com/chopratejas/headroom/4-proxy-server.

**Headers and sticky behavior.** Troubleshooting docs say Headroom’s `SessionBetaTracker` may re-inject previously seen `anthropic-beta` tokens for a session to preserve prefix-cache stability; users can disable this with `HEADROOM_BETA_HEADER_STICKY=disabled`, and restarting the proxy clears in-memory tracker state. Source: troubleshooting docs, https://chopratejas.github.io/headroom/troubleshooting/; GitHub wiki troubleshooting page, https://github.com/headroomlabs-ai/headroom/blob/main/wiki/troubleshooting.md.

**Datacore risk.** If Datacore inserted compression before Gateway, it could hide provider egress details from the governance layer. If Datacore inserted compression inside Gateway, it must record original token count, compressed token count, compressor version, hash/retrieval handle, caller identity, policy decision, provider route, estimated/actual cost, retrieval events, streaming/retry outcomes, and whether exact evidence was preserved or made retrievable. Datacore should not use a transparent proxy to bypass Gateway.

## VS Code and front-door UX lessons

**Useful UX ideas.** Headroom’s visible `tokensBefore`, `tokensAfter`, `tokensSaved`, `compressionRatio`, and `transformsApplied` fields are good UI concepts for Datacore’s VS Code chat because they can make compression visible rather than magical. Source: Quickstart docs, https://headroom-docs.vercel.app/docs/quickstart.

**Retrievable original indicator.** Headroom’s hash-based `headroom_retrieve` model suggests a VS Code UI could show “original retained locally” indicators, retrieval handle status, TTL/scope, and whether the assistant used the original or only a compressed summary. Sources: MCP docs, https://chopratejas.github.io/headroom/mcp/; filesystem contract, https://chopratejas.github.io/headroom/filesystem-contract/.

**Selection handling.** For Datacore, selected text should be explicitly attached by the user, bounded by line/byte limits, and refused when oversized rather than silently truncated. Compression should not silently replace exact selected code for edit-critical tasks; the UI should show what will be sent, what will remain local, what is compressed, and whether retrieval is available.

**Dangerous UX patterns.** A VS Code UI should not show fabricated memory/search results, hide provider egress, show secrets or raw tokens in transcript, imply “same answers” without validation, or silently compress exact code evidence needed for a patch. Runtime feature availability should be shown honestly when a published Runtime contract does not exist.

## Lessons for a Datacore-like platform

### Borrow now

1. **Adapter separation around a shared core.** Headroom’s organization separates Python SDK, TS SDK, CLI, proxy, MCP, providers, compression, memory/cache, tests, and evals. This maps well to Datacore if Runtime/Gateway/Coordinator boundaries remain explicit. Sources: root tree, https://github.com/headroomlabs-ai/headroom; Python package tree, https://github.com/headroomlabs-ai/headroom/tree/main/headroom; SDK tree, https://github.com/headroomlabs-ai/headroom/tree/main/sdk/typescript.
2. **Visible token accounting.** Exposing before/after/saved token values and transforms helps users trust the workflow. Datacore should route these through Gateway cost governance rather than a standalone proxy ledger. Source: Quickstart docs, https://headroom-docs.vercel.app/docs/quickstart.
3. **Small MCP surface.** A minimal `compress`, `retrieve`, `stats` shape is easier to explain than a broad tool set. Datacore should add provenance, identity, scope, and audit fields. Source: MCP docs, https://chopratejas.github.io/headroom/mcp/.
4. **Filesystem contract.** Documenting config/runtime roots and override precedence is directly useful for local-first products. Datacore should go further with deletion, TTL, encryption, and audit requirements. Source: filesystem contract, https://chopratejas.github.io/headroom/filesystem-contract/.
5. **Eval gates as first-class assets.** `agent-evals/Makefile` is a good pattern because it separates local unit gates from provider-key live tests. Source: `agent-evals/Makefile`, https://github.com/headroomlabs-ai/headroom/blob/main/agent-evals/Makefile.

### Consider later

1. **AST-aware compression.** Consider after Datacore has exact-detail coding benchmarks; preserving signatures and imports is not enough for patch correctness. Source: Code Compression docs, https://headroom-docs.vercel.app/docs/code-compression.
2. **Proxy/wrapper adoption.** Convenient for onboarding, but Datacore should ensure Gateway remains the egress control point. Sources: proxy docs, https://chopratejas.github.io/headroom/proxy/; public website, https://headroomlabs.ai/.
3. **Reversible local cache.** Promising if Runtime owns scope, TTL, deletion, provenance, and retrieval audit. Sources: MCP docs, https://chopratejas.github.io/headroom/mcp/; CCR source summary, https://deepwiki.com/chopratejas/headroom/3.3-ccr:-compress-cache-retrieve-system.
4. **TypeScript SDK via local runtime.** This centralizes compression logic and reduces SDK duplication, but creates service startup/recovery obligations for VS Code users. Sources: TypeScript SDK tree, https://github.com/headroomlabs-ai/headroom/tree/main/sdk/typescript; Quickstart docs, https://headroom-docs.vercel.app/docs/quickstart.

### Avoid

1. **Avoid treating headline token claims as Datacore proof.** “60–95% fewer tokens” and “same answers” are hypotheses until reproduced on Datacore-style exact-detail coding tasks. Sources: README/PyPI claims, https://pypi.org/project/headroom-ai/; benchmark docs, https://chopratejas.github.io/headroom/benchmarks/.
2. **Avoid transparent proxy bypass around Gateway.** Gateway must own caller identity, policy, provider routing, cost, and governance evidence. Source: Datacore context in `<File>headroom-standalone-deep-research-instructions.md</File>`; proxy docs, https://chopratejas.github.io/headroom/proxy/.
3. **Avoid silent lossy compression of correctness-critical evidence.** Stack traces, failing tests, exact config keys, line numbers, and patch hunks need exact preservation or auditable retrieval. Source: Code Compression docs showing bodies/comments/docstrings can be compressed, https://headroom-docs.vercel.app/docs/code-compression.
4. **Avoid unscoped shared memory/cache.** Headroom has project-scoping work, but Datacore should require explicit operator-visible scope and deletion controls before sharing across agents or workspaces. Sources: filesystem contract, https://chopratejas.github.io/headroom/filesystem-contract/; storage-router source excerpt, https://github.com/chopratejas/headroom/blob/main/headroom/memory/storage_router.py.

## Recommended validation tasks

1. Local validation has now pinned the inspected commit to `90734b691a50669eaaae7c8739243e7bfc313326`; use `docs/product/vscode-client/research/headroom/headroom-local-validation-report.md` as the source-backed follow-up.
2. Inspect exact source files: `pyproject.toml`, `Makefile`, `headroom/cli/main.py`, `headroom/cli/proxy.py`, `headroom/cli/wrap.py`, `headroom/cli/mcp.py`, `headroom/cache/compression_store.py`, `headroom/ccr/*`, `headroom/proxy/*`, `headroom/memory/*`, `sdk/typescript/package.json`, and `sdk/typescript/src/*`.
3. Resolve the TTL discrepancy between MCP docs (1-hour local session TTL) and CCR source summary (30-minute default TTL).
4. Run exact-detail benchmarks: line-number retrieval, stack-trace preservation, failing-test diagnosis, config-key edits, multi-file patches, and code-review evidence.
5. Test proxy streaming/retry behavior against Anthropic, OpenAI-compatible, Gemini, and at least two coding-agent CLIs.
6. Verify local cache deletion, pruning, encryption, secret redaction, workspace scoping, and audit logs.
7. Design a Datacore Gateway record schema for every compressed provider call: original token count, compressed token count, compressor version, retrieval hash, policy decision, provider route, cost, retrieval usage, and failure status.

## Sources checked

- User-provided deep instruction file: `<File>headroom-standalone-deep-research-instructions.md</File>`.
- Repository root: https://github.com/headroomlabs-ai/headroom.
- Repository README/root snippets: https://github.com/headroomlabs-ai/headroom/blob/main/README.md.
- Python package tree: https://github.com/headroomlabs-ai/headroom/tree/main/headroom.
- CLI tree: https://github.com/headroomlabs-ai/headroom/tree/main/headroom/cli.
- TypeScript SDK tree: https://github.com/headroomlabs-ai/headroom/tree/main/sdk/typescript.
- Scripts tree: https://github.com/headroomlabs-ai/headroom/tree/main/scripts.
- Docs README: https://github.com/headroomlabs-ai/headroom/blob/main/docs/README.md.
- Quickstart docs: https://headroom-docs.vercel.app/docs/quickstart.
- Code Compression docs: https://headroom-docs.vercel.app/docs/code-compression.
- MCP docs mirror: https://chopratejas.github.io/headroom/mcp/.
- Proxy docs mirror: https://chopratejas.github.io/headroom/proxy/.
- Benchmark docs mirror: https://chopratejas.github.io/headroom/benchmarks/.
- Filesystem contract: https://chopratejas.github.io/headroom/filesystem-contract/.
- Persistent installs: https://chopratejas.github.io/headroom/persistent-installs/.
- Troubleshooting: https://chopratejas.github.io/headroom/troubleshooting/.
- Project website: https://headroomlabs.ai/.
- PyPI package page: https://pypi.org/project/headroom-ai/.
- Agent eval Makefile: https://github.com/headroomlabs-ai/headroom/blob/main/agent-evals/Makefile.
- DeepWiki source summaries used as secondary source where raw GitHub file content was not available in tool output: installation/dependencies, getting started, CCR, proxy, proxy configuration, CI/testing, memory architecture.

## Open questions

- Which exact Headroom eval runs, if any, have been completed at the pinned commit for SWE-bench Verified or Aider Polyglot?
- What exact CLI group definitions and package entrypoints appear in `pyproject.toml` and `headroom/cli/main.py` at the inspected commit?
- Is CCR TTL currently 30 minutes, 1 hour, configurable, or different between MCP and proxy stores?
- Are cached originals encrypted, secret-scanned, redacted, or only stored as local plaintext?
- What deletion/pruning commands exist for CCR originals specifically, not just memory DBs or logs?
- Do `agent-evals/` tests include exact line numbers, identifiers, stack traces, config values, failing tests, and patch-quality scoring?
- How does the proxy handle streaming, partial failures, retries, and provider error passthrough in every supported provider protocol?
- How should Datacore’s VS Code front-door expose compression without implying correctness guarantees?
