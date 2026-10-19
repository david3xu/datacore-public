# Claude Code Single-Entry Bootstrap

Within `datacore-platform/`, use the root front-door proof and root
operator docs for the supported staging-shell path. This file is the
Runtime-local bootstrap note inside the imported service tree.

This is the practical **one human, one front-door agent** bootstrap for
Datacore Runtime.

The operating model is:

```text
Human -> Claude Code -> Datacore Runtime -> shared memory / search / warm-start / tasks
```

This guide makes that path executable.

## What this bootstrap does

`bun run claude-code-bootstrap` does four things:

1. verifies that the local Runtime is healthy
2. creates real Runtime per-agent tokens for:
   - `claude-code`
   - `review-agent`
3. registers a **local-scope** Claude Code MCP server named
   `datacore-runtime`
4. writes a temporary strict MCP config file and a bootstrap-output JSON
   file under `.tmp/`

Important:

- it does **not** overwrite the existing shared project-scoped
  `datacore` server
- it uses a distinct local server name, `datacore-runtime`
- that avoids stomping on legacy launcher setups while the office is
  still in mixed cutover state

## Prerequisites

From the imported Runtime service tree:

```bash
cd "$(git rev-parse --show-toplevel)/services/runtime"
bun run init
```

That starts the local Runtime stack on `http://127.0.0.1:43123`.

You also need:

- the `claude` CLI installed and authenticated on this machine

## Bootstrap

Run:

```bash
cd "$(git rev-parse --show-toplevel)/services/runtime"
bun run claude-code-bootstrap
```

If you need to replace previously-created `claude-code` /
`review-agent` Runtime tokens, rerun with:

```bash
bun run claude-code-bootstrap -- --replace-existing
```

Expected output is JSON describing:

- the Runtime MCP URL
- the local Claude Code server name
- the generated artifact directory
- the path to the strict MCP config file
- the created `claude-code` and `review-agent` identities

The bootstrap writes:

- `.tmp/claude-code-bootstrap.json`
- one temporary MCP config file in the system temp directory

## Human-facing startup flow

After bootstrap, the human flow is:

1. open a terminal in `datacore-platform/services/runtime`
2. start Claude Code in that directory:

```bash
claude
```

3. ask Claude Code to use Datacore Runtime for shared work

Example:

```text
Use Datacore Runtime for this task.
First search prior notes about checkout retries, then create a task for follow-up.
```

## Quick health check

Confirm Claude Code sees the registered Runtime server:

```bash
claude mcp get datacore-runtime
```

Expected shape:

- scope = local
- transport = HTTP
- URL = `http://127.0.0.1:43123/mcp`
- status = connected

Why this is load-bearing:

- Claude Code checks Runtime MCP as a **Streamable HTTP** server, not a
  POST-only JSON-RPC endpoint
- a healthy Runtime therefore needs both:
  - `POST /mcp` for `initialize`, `tools/list`, and `tools/call`
  - authenticated `GET /mcp` for the SSE session channel

## Executable proof

Run:

```bash
cd "$(git rev-parse --show-toplevel)/services/runtime"
bun run claude-code-bootstrap-proof
```

Use the current working-tree Runtime or a release image built from a
Runtime that already includes per-agent auth plus the Streamable HTTP
`GET /mcp` channel. Older local images can fail this proof even when
the working tree is correct.

The proof script:

1. starts the current working-tree Runtime on `127.0.0.1:43124`
   against the compose Postgres
2. bootstraps Claude Code again with `--replace-existing`
3. drives Claude Code through four Runtime actions:
   - append memory
   - search that memory back
   - request warm-start
   - create a task
4. verifies the written event and created task through the Runtime HTTP
   surface

Artifacts:

- `.tmp/claude-code-bootstrap.json`
- `.tmp/claude-code-bootstrap-proof-output.txt`

## Current limitation

If Claude Code itself is rate-limited, the proof script returns a
`blocked` result and leaves the bootstrap artifacts on disk.

That is a **Claude quota condition**, not a Runtime connectivity
failure. In that case:

1. keep the generated bootstrap artifacts
2. rerun `bun run claude-code-bootstrap-proof` after the quota window
   resets
