# Datacore Local Edition User Guide

Last updated: 2026-10-05

Bundle procedure last checked against Local Edition 0.1.75+.

> This is the packaged Local Edition guide. The current operator machine uses
> Azure-hosted DataCore and keeps Local Edition off; use [the hosted
> infrastructure guide](../../infra/README.md) for that setup. These steps are
> for operators who choose to install the Local Edition bundle.

> **First-time installer?** Start with [`QUICKSTART.md`](./local-edition-quickstart.md). It's a focused one-page runbook covering install, what success looks like, what failure looks like, and how to recover. This document is the comprehensive reference.

## Purpose

This is the end-user guide for the packaged **Datacore Local Edition**
artifact.

Use this guide when you have received the Local Edition bundle and want
to:

- install Datacore without source code
- keep Datacore state on your own machine
- connect Claude Desktop or Claude Code
- back up, restore, stop, or uninstall the local product

This guide is for the packaged Local Edition artifact, not for the
source repo.

## 5-minute quick start

Before you start, make sure **Docker is running** and both the official
**Claude Code** (`claude`) and **Codex** (`codex`) CLIs are installed and
authenticated.

From the folder that contains the bundle archive:

```bash
tar -xzf datacore-local-edition-__DATACORE_RUNTIME_VERSION__.tar.gz
cd datacore-local-edition-__DATACORE_RUNTIME_VERSION__
cp .env.example .env
# Set DATACORE_WORKER_PROJECT_WORKSPACES to a JSON project→checkout map.
./install-datacore-local.sh
./doctor.sh
./status-datacore-local.sh
```

You are successful when install exits `0`, its doctor gate reports zero
failures, and `status-datacore-local.sh` shows Runtime, Coordinator, Gateway,
and the host worker bridge ready.

Then connect your client.

For Claude Desktop:

```bash
./write-claude-desktop-config.sh
cat generated/claude-desktop.mcp.json
```

Copy the `mcpServers.datacore` entry from
`generated/claude-desktop.mcp.json` into your Claude Desktop config, then
restart Claude Desktop.

For Claude Code:

```bash
./connect-claude-code.sh
claude
```

First prompts to try:

```text
Which Datacore workers are registered?
```

```text
Which Datacore workers are live right now?
```

```text
Create a task called local-edition-smoke-test and show me the current task state.
```

Daily commands:

```bash
./status-datacore-local.sh
./datacore-status.sh --project <operator-selected-project>
./datacore-status.sh --project <operator-selected-project> --watch
./stop-datacore-local.sh
./start-datacore-local.sh
./backup-datacore-local.sh
```

Follow the host worker bridge and optional cost-middleware sidecar logs
together with:

```bash
./tail-datacore-local.sh
```

It follows whichever sidecar log files exist under
`$DATACORE_HOME/logs/`; start the relevant sidecars first.

`./start-datacore-local.sh` also starts a read-only observability
dashboard, served at <http://127.0.0.1:5173> by default. Open it in any
browser; it polls the same data as `datacore-status.sh --json` and shows
live worker liveness, lifecycle blockers, ledger summaries, and bridge /
runtime health. The dashboard never writes — copy the suggested CLI
affordances or act in Claude Desktop.

The dashboard also includes a read-only graph panel for the Runtime-owned
project graph reads. The current graph surface is replay-first and shows:

- graph snapshot summary
- graph replay/history feed
- graph coverage gaps
- selectable node neighborhood inspection
- lightweight neighborhood visualization

The graph panel is still downstream of Runtime reads. It does not own a
graph store. The current Local Edition dashboard now also consumes a
read-only live Runtime graph stream for follow-on updates, but that
stream still remains Runtime-owned and filtered by the same graph replay
query controls rather than introducing a dashboard-owned event bus.

If you only need the happy path, you can stop here. The rest of this guide
explains what was installed and how to operate it.

## What you get

The Local Edition bundle is a binary-only product artifact. It includes:

- prebuilt Runtime, Coordinator, and Gateway images
- a local Docker Compose layout
- an installer
- a macOS login-agent installer
- start/stop/backup/restore/uninstall scripts
- connection helpers for Claude Desktop and Claude Code
- `EULA.md`

It does **not** require:

- the source repo
- `docker compose` knowledge
- service-by-service setup

It does require one operator-owned `.env` value:
`DATACORE_WORKER_PROJECT_WORKSPACES`, because dispatch must never guess which
host checkout a project is allowed to modify. Other values have supported
defaults or are generated during install.

## What stays local

Datacore Local Edition stores its own working state on your machine.

By default the installer creates:

```text
~/.datacore-local/
```

That directory holds:

- Runtime data
- Postgres data
- host worker bridge state and raw worker run logs

This guide does **not** claim that model inference is local. If you use
Claude Desktop or Claude Code, those clients still use Anthropic on the
model side.

## Install

1. Extract the bundle:

```bash
tar -xzf datacore-local-edition-__DATACORE_RUNTIME_VERSION__.tar.gz
cd datacore-local-edition-__DATACORE_RUNTIME_VERSION__
```

2. Create `.env` and map each Runtime project to its host checkout:

```bash
cp .env.example .env
# Example value to place in .env:
DATACORE_WORKER_PROJECT_WORKSPACES='{"my-project":"/Users/me/Developer/my-repo"}'
```

`DATACORE_HOME` defaults to `~/.datacore-local`. Change it and the ports when
running multiple isolated instances.

3. Run the installer:

```bash
chmod +x install-datacore-local.sh
./install-datacore-local.sh
```

The installer:

- runs static preflight before touching Docker
- loads the bundled images into Docker
- generates local secrets
- creates local Datacore data directories
- starts Runtime, Coordinator, and Gateway
- creates client tokens for Claude Desktop and Claude Code
- pins the authenticated `claude` and `codex` executable paths
- enables the pull-dispatch poller and mints its matching bridge identity token
- seeds the supported Claude Code and Codex worker/reviewer identities
- writes generated service config under `generated/`
- runs the live doctor gate; any failure makes install exit non-zero

Azure OpenAI credentials are not required for the default worker fleet. To
enable the optional LiteLLM/Azure profile, set
`DATACORE_LOCAL_ENABLE_LITELLM=1`; install then requires the corresponding
Azure credentials.

4. Verify status if needed:

```bash
./status-datacore-local.sh
```

## Connect Claude Desktop

Claude Desktop is the primary simple path for Local Edition.

Write the Datacore MCP config file:

```bash
./write-claude-desktop-config.sh
```

This creates:

```text
generated/claude-desktop.mcp.json
```

That generated payload uses a Claude Desktop compatible command-based
bridge script that ships inside the Local Edition bundle.

Open `generated/claude-desktop.mcp.json`, copy the
`mcpServers.datacore` entry into Claude Desktop's config, then restart
Claude Desktop.

After restart, `./status-datacore-local.sh` should include:

```text
Datacore MCP launcher probe: ok
```

That probe exercises the same command Claude Desktop launches. If the
probe is green but Claude Desktop still shows only older Datacore tools,
Claude Desktop is using a cached MCP tool surface for the current chat:
restart Claude Desktop again or start a fresh Claude Desktop conversation.

If your Claude Desktop config is empty, the generated file can be used as
the whole config. If your config already has other MCP servers, merge only
the `datacore` server entry into the existing `mcpServers` object.

## Connect Claude Code

Claude Code is the advanced path for the same local Datacore instance.

Register the local Datacore server:

```bash
./connect-claude-code.sh
```

Then start Claude Code normally:

```bash
claude
```

## Supported worker families

The default fleet uses the operator's native provider subscriptions:

- `claude-worker@{opus,sonnet,haiku}` for implementation and rework
- `claude-review@{opus,sonnet,haiku}` for review
- `codex-worker@{gpt-6.1-sol,gpt-6-astra,gpt-6-sol,gpt-6-luna}` for implementation and rework
- `codex-review@{gpt-6.1-sol,gpt-6-astra,gpt-6-sol,gpt-6-luna}` for review; GPT-6 Luna is the default for both roles

The bridge always passes the model explicitly and uses the worker/reviewer split
to keep Runtime tool grants phase-specific. These direct-provider calls bypass
Gateway and LiteLLM, so provider subscription cost is not metered by Datacore.

Worker discovery is now shipped:

- Claude Desktop and other Datacore clients can ask Datacore for the
  worker registry through MCP `get_workers`
- Datacore distinguishes `registered` workers from `live` workers
- the current `live` signal is intentionally best-effort launcher
  presence, not a durable heartbeat guarantee

Typical prompts now include:

> Which Datacore workers are registered?

> Which Datacore workers are live right now?

## Worker project workspaces

Coordinator dispatch includes the Runtime project name. The host worker
bridge maps that project to a host checkout before launching Claude Code or
Codex, so workers inspect the user's project instead of the Local Edition
packaged bundle directory. Configure the mapping in `.env` as JSON:

```bash
DATACORE_WORKER_PROJECT_WORKSPACES='{"Project-A":"/Users/example/Developer/project-a","Project-B":"/Users/example/Developer/project-b"}'
```

The keys are arbitrary Runtime project names; Datacore does not ship with
project-specific names built in. If a project key is not present, dispatch
fails closed instead of launching in a guessed directory.

Front doors such as Claude Desktop can point a single task at a workspace by
setting either `context.workspace` or `context.metadata.workspace` on the
Runtime task. Coordinator forwards that value to the host worker bridge as the
dispatch `workspace`, and it takes precedence over the env mapping. Restart
the host worker bridge after changing the env mapping. The selected workspace
is returned by the bridge dispatch response for auditability.

## Optional Memory Capture

Local Edition includes a default-off memory capture hook for packaged
front-door flows. It is off unless you explicitly enable this visible
setting in `.env`:

```bash
DATACORE_MEMORY_CAPTURE_ENABLED=1
```

Manual safe observation capture is also available:

```bash
DATACORE_MEMORY_CAPTURE_ENABLED=1 \
  ./support/datacore-local-memory-capture.sh \
  --source local-edition \
  --content "Captured a redacted note about the current task." \
  --memory-kind observation \
  --origin-client local-edition \
  --redaction-state no_sensitive_content
```

Do not put raw prompts, completions, transcripts, tool payloads, model
payloads, secrets, or unredacted customer data in memory observations.
Use concise redacted notes, task IDs, artifact paths, and decisions.

Packaged automation sets `redaction_state=no_sensitive_content` for its
session-boundary observations. Use `redacted` for summarized material that
was filtered before capture. The packaged proof also verifies that captured
observations can be compressed into Runtime `session_briefing` memory and
injected into `warm_start`. Local Edition generated tokens, worker
registries, runtime data, raw memory helper outputs, transcripts, and
opaque model/tool payload artifacts are excluded from Datacore support
bundles.

## First real use

After connection, a normal first prompt is:

> Continue my task from yesterday.

Datacore provides the shared task state, history, and memory from the
local machine.

## Daily operations

Start:

```bash
./start-datacore-local.sh
```

Stop:

```bash
./stop-datacore-local.sh
```

Status:

```bash
./status-datacore-local.sh
```

## Auto-start on macOS login

Install the bundled macOS login agent:

```bash
./install-macos-login-agent.sh
```

This writes a LaunchAgent under:

```text
~/Library/LaunchAgents/com.datacore.local-edition.plist
```

The login agent starts Docker through Colima if needed, then starts the
installed Local Edition stack from the product directory.

## Backup and restore

Create a backup:

```bash
./backup-datacore-local.sh
```

Restore from a backup:

```bash
./restore-datacore-local.sh /path/to/backup.tar.gz
```

The restore flow stops the local stack first, then restores the local
Datacore data directory.

## Uninstall

Remove containers but keep data:

```bash
./uninstall-datacore-local.sh
```

Remove containers and delete local Datacore data:

```bash
./uninstall-datacore-local.sh --purge-data
```

## Files created by the installer

The installer creates these local files in the extracted bundle:

- `.env`
- `generated/coordinator.env`
- `generated/gateway.env`
- `generated/client-tokens.env`
- `generated/azure-cli.env`
- `generated/azure-worker-registry.json`
- `generated/claude-desktop.mcp.json`
- `support/claude-desktop-datacore-mcp.sh`
- `support/datacore-local-memory-capture.sh`
- `support/capture-memory-observation.ts`
- `support/compress-memory-observations.ts`
- `support/memory-compression-worker.ts`

Keep the generated files private.

## Update to a newer Local Edition bundle

When a newer Local Edition bundle is available:

1. extract the new bundle
2. run its update helper and point it at the previous extracted bundle

Example:

```bash
tar -xzf datacore-local-edition-NEW_VERSION.tar.gz
cd datacore-local-edition-NEW_VERSION
./update-datacore-local.sh /path/to/old/datacore-local-edition-OLD_VERSION
```

That update flow preserves your local Datacore home and reuses the
existing local connection tokens when possible.

## Repo-side bundle proof

If you are validating a freshly built Local Edition artifact from the
source repo, use:

```bash
bash scripts/verify-local-edition-bundle.sh
bash scripts/prove-local-edition-bundle.sh
```

The first command validates bundle structure and script syntax. The
second command runs a real extracted-bundle install/start/stop/backup
and uninstall proof against the Docker daemon.
