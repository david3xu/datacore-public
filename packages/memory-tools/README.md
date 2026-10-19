# @datacore/memory-tools

Last updated: 2026-05-10

This package owns stable Datacore memory tooling and related bounded
extractor helpers.

Graph extractor source attribution in this package follows
`docs/operations/worker-graph-emission-contract.md`.

Current public areas:

- capture helpers
- compression helpers
- memory-compression worker support
- graph extractor and writeback helpers

## B4.1 TypeScript graph extractor

The first graph-growth extractor slice lives here as a bounded helper,
not as a new subsystem.

Current source attribution:

- `extractor:typescript-imports`

Current outputs:

- deterministic `code_node` drafts for TypeScript files
- deterministic `code_edge` drafts for relative import relationships

Current limits:

- no symbol-level graph extraction yet
- no snapshot/replay support yet
- no dashboard integration yet

The extractor is intentionally deterministic so repeated runs over the
same input produce the same node and edge identities.

## B4.2 Markdown graph extractor

The second graph-growth extractor slice adds a bounded Markdown/doc
extractor with source attribution:

- `extractor:markdown-docs`

Current outputs:

- deterministic `doc_node` drafts for Markdown files
- deterministic `doc_edge` drafts for Markdown links between known docs

Current limits:

- no prose/semantic doc link inference beyond explicit Markdown links
- no snapshot/replay support yet
- no dashboard integration yet

Like the TypeScript extractor, the Markdown extractor is deterministic
so repeated runs over the same input produce the same node and edge
identities.

## B4.3 Bridge-edge derivation

The third graph-growth extractor slice derives deterministic doc-to-code
bridge edges from explicit Markdown references to known TypeScript code
files.

Current source attribution:

- `extractor:markdown-docs`

This intentionally matches the worker graph-emission contract's
`extractor:*` guidance. The current bridge pass does not mint a second
bridge-specific extractor source because the relationship is still
mechanically derived from Markdown/doc references.

Current outputs:

- deterministic `bridge_edge` drafts with:
  - `from_node_kind = doc`
  - `relation = references_code`
  - `to_node_kind = code`

Current limits:

- no symbol-level doc-to-code inference yet
- no prose mention extraction yet
- no snapshot/replay support yet
- no dashboard integration yet

The bridge extractor is intentionally deterministic so repeated runs over
the same input drafts produce the same bridge-edge identities.

## B4.4 Runtime graph writeback helper

The first Runtime writeback slice adds bounded orchestration helpers that
can send extracted graph drafts through a Runtime-side idempotent graph
append path.

Current public helpers:

- `collectExtractedGraphDrafts`
- `createRuntimeGraphWriter`
- `registerProjectGraphWithRuntime`
- `appendGraphEventWithRuntime`
- `appendGraphEventIdempotentlyWithRuntime`
- `writeGraphEventDraftsToRuntime`
- `writeExtractedGraphToRuntime`

Current behavior:

- keeps graph draft order deterministic
- expects a writer with `appendGraphEventIdempotently(...)`
- ships a Runtime MCP writer adapter that uses the supported graph write
  tools instead of private Runtime internals
- preserves extractor-owned source attribution on every emitted graph
  draft so Runtime history/snapshot/gap/neighborhood reads can later be
  filtered by exact human / worker / extractor source strings
- reports inserted versus skipped counts per graph event family
- makes repeated extractor runs safe when Runtime provides deterministic
  idempotent graph append semantics

## Runnable extractor entrypoints

Stable package/CLI entrypoints now exposed by this package:

- `@datacore/memory-tools/graph-typescript-extractor`
- `@datacore/memory-tools/graph-markdown-extractor`
- `@datacore/memory-tools/graph-bridge-extractor`

Supported usage pattern:

```bash
# scan TypeScript code and print graph drafts
bun packages/memory-tools/graph-typescript-extractor.ts \
  --project datacore-platform \
  --project-root "$PWD" \
  --root "$PWD/src"

# scan Markdown docs and write idempotently to Runtime via MCP
bun packages/memory-tools/graph-markdown-extractor.ts \
  --project datacore-platform \
  --project-root "$PWD" \
  --root "$PWD/docs" \
  --write-runtime \
  --runtime-url http://127.0.0.1:43123/mcp \
  --token "$CLAUDE_DESKTOP_TOKEN"

# derive doc-to-code bridge edges from docs + code roots
bun packages/memory-tools/graph-bridge-extractor.ts \
  --project datacore-platform \
  --project-root "$PWD" \
  --markdown-root "$PWD/docs" \
  --code-root "$PWD/src"
```

Output contract:

- default mode prints JSON with `{ extractor, extraction }`
- `--write-runtime` prints `{ extractor, extraction, writeback }`
- writeback uses the supported Runtime MCP graph write tools and is safe
  to rerun because graph appends are idempotent per deterministic draft
  identity
