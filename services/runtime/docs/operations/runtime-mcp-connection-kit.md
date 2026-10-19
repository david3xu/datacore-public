# Runtime MCP Connection Kit

Within `datacore-platform/`, the staging authority for supported
platform workflows remains the root docs and root proof scripts. This
kit is the imported Runtime-local connection reference.

This guide is the operator connection kit for AI clients that can
realistically connect to **Datacore Runtime** today.

It is intentionally narrower than "every AI tool on hand."

Two distinctions matter:

- **model launcher setup** is not the same thing as **Datacore Runtime
  connectivity**
- a client may be **MCP-capable** but still be **legacy-primary** until
  its MCP entry is cut over to Runtime

## Runtime conventions

Every direct HTTP MCP connection to Runtime uses the same core values:

- MCP endpoint: `http://localhost:43123/mcp`
- transport: `streamable-http`
- auth header: `Authorization: Bearer <agent-token>`

Streamable HTTP here means the Runtime serves both sides of the MCP
transport:

- `POST /mcp` for JSON-RPC requests
- authenticated `GET /mcp` for the SSE session channel some clients use
  for health and session management

### Codex on a hosted Azure Runtime

Codex can use a global stdio launcher that proxies MCP requests to a
hosted Runtime over Streamable HTTP. In this setup the launcher runs on
the client machine; it does not start a local Runtime or Local Edition.
The launcher must set `DATACORE_RUNTIME_URL`, fetch
`DATACORE_RUNTIME_BEARER_TOKEN` from Azure Key Vault at startup, fail if
the token is empty, and execute the hosted MCP bridge with the
`front_door` tool bundle. Do not put the token in `~/.codex/config.toml`.

The cutover audit accepts this Codex transport only after checking the
shell interpreter, launcher sequence and executable paths, Key Vault
credential flow, bridge data flow, and approved stdio-to-HTTP proxy
implementation. It also matches the Runtime `/mcp` URL to the requested
expected endpoint. A deliberate proxy implementation change requires a
reviewed fingerprint update in the audit. Keep this entry in the global
Codex config; project-local overrides are separate client configurations
and must be audited independently if they are part of a cutover.

Create a per-agent token from the running Runtime:

```bash
docker compose exec datacore /app/datacore agent-create \
  --agent-id gemini-agent \
  --scopes events:read,events:write,tasks:read,tasks:write
```

For write calls, the MCP payload `source` must match the issuing
agent ID.

## Example clients shipped in this kit

This kit currently publishes concrete examples and setup guidance for:

- Codex CLI on the hosted Azure Runtime, using the global stdio launcher
- Gemini CLI
- Cursor
- Claude Code bootstrap flow

Codex uses its global TOML config and the verified hosted bridge described
above. Gemini CLI and Cursor use the direct HTTP JSON examples below.

This kit does **not** currently publish a concrete connection snippet
for:

- Copilot CLI
- VS Code

Those clients remain covered by the platform support matrix, but not by
this Runtime-side connection kit yet.

The Claude Code single-entry path is documented separately because it is
not just a static JSON snippet. It includes Runtime token minting plus
`claude mcp add --transport http ...` registration:
[claude-code-single-entry-bootstrap.md](claude-code-single-entry-bootstrap.md)

## Gemini CLI example

Example file:
[gemini-runtime-mcp.json](examples/gemini-runtime-mcp.json)

Shape:

```json
{
  "mcpServers": {
    "datacore": {
      "type": "streamable-http",
      "url": "http://localhost:43123/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_GEMINI_AGENT_TOKEN"
      }
    }
  }
}
```

What to do:

1. create a Gemini-specific Runtime token
2. replace the placeholder bearer token
3. merge the `datacore` server entry into the Gemini CLI MCP settings
4. remove or supersede the old legacy `agentcore` entry when you are
   ready to go Runtime-primary

## Cursor example

Example file:
[cursor-runtime-mcp.json](examples/cursor-runtime-mcp.json)

Shape:

```json
{
  "mcpServers": {
    "datacore": {
      "type": "streamable-http",
      "url": "http://localhost:43123/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_CURSOR_AGENT_TOKEN"
      }
    }
  }
}
```

What to do:

1. create a Cursor-specific Runtime token
2. replace the placeholder bearer token
3. merge the `datacore` server entry into Cursor's MCP settings
4. remove or supersede the old legacy `agentcore` entry when you are
   ready to go Runtime-primary

## Executable readiness proof

The shipped example configs are also valid inputs to Runtime's cutover
audit.

Required tool list:
[runtime-public-tools.json](examples/runtime-public-tools.json)

Example proof:

```bash
cd "$(git rev-parse --show-toplevel)/services/runtime"
bun run cutover:readiness -- \
  --config docs/operations/examples/gemini-runtime-mcp.json \
  --required-tools docs/operations/examples/runtime-public-tools.json \
  --expected-url http://localhost:43123/mcp
```

Success means:

- `mcpServers.datacore` exists
- `type` is `streamable-http`
- `url` matches the Runtime MCP endpoint
- `headers.Authorization` exists
- the required tool set is on Runtime's public MCP surface

## Batch audit for the real local client set

To audit the current machine's known client configs in one pass:

```bash
cd "$(git rev-parse --show-toplevel)/services/runtime"
bun run cutover:audit-set -- \
  --workspace-root /path/to/workspace-root \
  --claude-project-path /path/to/workspace-root \
  --expected-url http://127.0.0.1:43123/mcp \
  --output .tmp/cutover-audit-set.json
```

The batch audit normalizes:

- Claude Code project-scoped `.mcp.json`
- Claude native project state in `~/.claude.json`
- Codex `~/.codex/config.toml`
- Codex project-local `.codex/config.toml`
- Copilot `~/.copilot/mcp-config.json`
- Gemini `~/.gemini/settings.json`
- Cursor `~/.cursor/mcp.json`
- VS Code workspace `.vscode/mcp.json`

It reports which clients are already Runtime-primary, which are still
legacy-primary or wrapper-based, and which have no usable Datacore
entry at all.

To repoint that same local client set in one operator action:

```bash
cd "$(git rev-parse --show-toplevel)"
DATACORE_MCP_BEARER_TOKEN=... \
bash scripts/repoint-runtime-mcp-clients.sh --apply
```

## Current non-goals

This guide does not claim:

- that every AI client in the workspace is already Runtime-primary
- that Datacore Gateway is the natural entry point for these clients
- that model-launcher wrappers such as `gemini-azure` are the same
  thing as Datacore Platform connectivity

For the broader cross-client status, use the platform matrix:
[ai-client-support-matrix.md](../../../../docs/ai-client-support-matrix.md)
