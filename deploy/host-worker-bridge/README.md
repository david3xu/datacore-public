# Host Worker Bridge

The host worker bridge is a deploy-mode adapter for Coordinator's
`CliExecutor`. It is not a Datacore service plane.

Use this adapter when Coordinator cannot launch the target worker CLI inside
its own runtime environment and must wake a host-local official CLI with the
host's credentials, local config, and user session state.
The hosted dcp2 profile uses the official Codex CLI on the operator host and
the bridge pulls dispatch intents from Runtime (ADR 0027). Local Edition is a
separate install topology and is disabled on the current operator machine.

## Shape

- Product logic: `src/bridge.ts` using Bun/TypeScript
- Lifecycle wrapper: `bin/start.sh` execs the TypeScript starter in `src/start.ts`
- Contracts: `contracts/*.json`
- Tests: `tests/*.test.ts`

## Endpoints

- `GET /health` returns `{ "ok": true, "service": "host-worker-bridge" }`.
- `POST /dispatch` accepts a Coordinator dispatch payload and returns
  `202 Accepted` after a worker launch is accepted for push-mode profiles.
- Hosted dcp2 profiles use pull dispatch: the bridge polls Runtime and does
  not receive inbound dispatch from Coordinator. Before spawning, the bridge
  re-reads task state and requires both a runnable status and the same active
  Runtime lease carried by the intent; stale or unreadable state fails closed.


## Project workspaces

Configure `DATACORE_WORKER_PROJECT_WORKSPACES` as a JSON object mapping
Runtime project names to host workspace paths:

```bash
DATACORE_WORKER_PROJECT_WORKSPACES='{"Project-A":"/path/to/project-a","Project-B":"/path/to/project-b"}'
```

The exact project name from the dispatch payload is used as the lookup key.
No project names are built into the bridge. If a trusted dispatch payload
includes an absolute `workspace`, that path takes precedence. Relative paths
resolve against the project's mapping: `.` selects the mapped root and
`child-repo` selects a directory under it. Relative paths require a mapping.
The workspace need not itself be a Git repository; Codex workers and reviewers
support parent directories containing multiple repositories. Coordinator
populates that field from task `context.workspace` or
`context.metadata.workspace`. Otherwise, the project name must have an exact
mapping. Missing project mappings fail closed; the bridge does not silently
fall back to another checkout or the packaged bundle directory. The selected
workspace is returned in the `POST /dispatch` response for auditability.

The current hosted dcp2 roster is generated from
`infra/hosted/dcp2-worker-fleet.json`: GPT-6.1 Sol, GPT-6 Astra, GPT-6 Sol, and
GPT-6 Luna are the supported Codex aliases; Luna is the implementation and
review default. The official `codex` CLI uses native provider authentication;
the retired custom Azure CLI wrappers and `gpt-5.6-sol` worker identity are
not supported. Use a Codex CLI version that recognizes the configured model.
`DATACORE_CODEX_MODEL_OVERRIDE` can select another alias from that same family
without changing the bridge's authenticated Runtime identity.

Codex dispatches require the Datacore MCP server to initialize before task
work begins; a failed handshake stops the CLI instead of running without
task/evidence tools. The hosted MCP delegate forwards the dispatched identity
with its role bundle. Its bridge credential needs `forward_identity`, plus
the read/write scopes required by those tools; it must not carry `admin`.
Credential minting or replacement is an explicitly approved operator action.

An operator can set a model-specific effort without changing other workers:

```bash
DATACORE_CODEX_REASONING_EFFORT_BY_MODEL='{"gpt-6-luna":"max"}'
```

Unlisted models keep their task-complexity effort. Invalid model aliases or
effort values fail dispatch. The launch response reports the same selected
effort passed to Codex; the installed CLI/provider must support that value.

AGY's global Datacore MCP entry can use `src/agy-mcp-entry.ts`, with the
existing operator launcher as its first argument. In dispatched sessions it
uses `DATACORE_AGENT_ID` to select the catalogued implementation/review bundle
and requires the inherited Runtime credentials. Outside dispatch it delegates
to the existing operator launcher. It never substitutes operator credentials
when a worker's credentials are missing. Verify the CLI's actual tool access
and Runtime evidence after updating this machine-local MCP entry.

The source-checkout starter (`scripts/start-host-worker-bridge.sh`) also
requires `DATACORE_WORKER_PROJECT_WORKSPACES`. It does not invent a local
development project or fall back to the source checkout. Configure the exact
Runtime project before starting the bridge.

## Launcher presence

The bridge advertises idle launcher capacity into Runtime's worker presence
file so front-door tools can distinguish registered workers from launchers that
are actually available on the host. It reads `DATACORE_WORKER_REGISTRY_PATH`,
keeps fresh heartbeat entries in `DATACORE_WORKER_PRESENCE_PATH`, and only
advertises registered workers whose configured official CLI executable
resolves.

Local Edition config sets those paths to `${DATACORE_HOME}/runtime`. The
source-checkout starter uses `DATACORE_HOME` when present, otherwise prefers an
existing `~/.datacore-local/runtime` directory before falling back to
`deploy/compose/runtime-data`.

## Boundary

The bridge validates dispatch input and launches host worker processes.
Runtime remains the lifecycle system of record, and Coordinator remains
the workflow plane. The bridge does not claim tasks, own task truth, or
become a front door.

See `docs/decisions/0015-host-worker-bridge-deploy-adapter.md`.
