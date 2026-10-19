# Datacore Install-To-Usage Guide

Last updated: 2026-05-02

## Purpose

This guide answers the practical question:

**How does someone go from zero to actually using Datacore?**

It covers:

- operator install
- connecting a front-door AI tool
- what happens after the user asks for work
- the role of Runtime, Coordinator, Gateway, and workers
- what is real now versus what is still target-state

## Read this first

Datacore is not the chat UI.

The user talks to a front-door AI tool such as:

- Claude Desktop
- Claude Code

Datacore sits behind that front door and provides:

- shared memory
- lifecycle tasks and phases
- search and warm-start context
- worker routing
- audit history
- governed model egress when needed

The user should not experience Runtime, Coordinator, and Gateway as
three separate products.

## Role model

Before install steps, keep the boundaries straight:

- **front door**: Claude Desktop or Claude Code
- **Runtime**: system of record for lifecycle, memory, and audit
- **Coordinator**: wakes and routes worker CLIs behind Runtime
- **workers**: execution roles such as Codex/Copilot CLI model IDs
- **Gateway**: governance plane for provider/model usage

If you need the full lifecycle sequence, read
[docs/architecture/use-case-lifecycle-operations-flow.md](../architecture/use-case-lifecycle-operations-flow.md).

## Current support note

Use this guide with the current reality in mind:

- `datacore-platform` is the live MCP-facing system; the legacy
  AI-team office at `~/Developer/datacore` is retired (formal cutover
  exit criteria are a separate, still-open item — see "Not fully
  closed yet" below)
- the cleanest currently documented staging-shell proof is the
  Claude Code front door
- Claude Desktop remains an intended front door and Local Edition
  surface, but the most explicit root proof today is still Claude Code

This guide describes the current staging-shell operator path.

For the packaged local product direction, see:

- [Private record excluded](../public-source-scope.md) (archived packaging target; operator path: `local-edition-quickstart.md`)
- [docs/operations/local-edition-user-guide.md](local-edition-user-guide.md)

## Part 1: Operator install

### What the operator needs

- a Datacore checkout or release bundle
- Docker and Docker Compose
- a host where Datacore can run
- network reachability from the chosen front-door client

### Install steps

1. Prepare the environment file:

```bash
cp .env.example .env
```

2. Fill in the required values in `.env`.

3. Bootstrap the stack:

```bash
bash scripts/bootstrap-platform.sh
```

That script generates required secrets, writes component env files, and
starts the Runtime, Coordinator, and Gateway stack.

4. Verify the services:

```bash
docker compose --profile coordinator --profile gateway ps
```

5. Run the front-door proof:

```bash
bash scripts/front-door-proof.sh
```

That proof validates the current documented path from the front door
through Runtime and into Coordinator-backed execution, including
explicit lifecycle actions through `request_task_action` and team-state
readback through `get_task_team_state`.

### Optional memory helper proof

The first supported memory-helper path is adapter-side and optional.
Operators can prove it end to end with:

```bash
bun run proof:memory
```

That proof covers helper capture/compression units plus the DB-backed
Runtime path for memory readback, memory-scoped search, warm-start
injection, and the non-blocking helper-failure case.

## Part 2: Choose the front door

Datacore should normally be entered through one AI tool at a time.

### Option A: Claude Code

This is the cleanest currently documented staging-shell path.

Add the MCP server:

```bash
claude mcp add --transport http datacore http://YOUR-HOST:PORT/mcp \
  --header "Authorization: Bearer YOUR_AGENT_TOKEN"
```

Then start Claude Code:

```bash
claude
```

Inside Claude Code:

```text
/mcp
```

You should see the `datacore` MCP entry connected successfully.

### Option B: Claude Desktop

Claude Desktop is the intended simple front door.

For the current repo-backed `LE0` path, use the basic-local-entry helper:

```bash
bash scripts/basic-local-entry/setup.sh
```

That helper:

- bootstraps the root stack if needed
- mints repo-backed front-door tokens for Claude Desktop and Claude Code
- writes `.tmp/basic-local-entry/claude_desktop_config.json`

Validate the generated config:

```bash
bash scripts/claude-desktop-config/verify.sh
```

To merge the `datacore` entry into the live Claude Desktop config on
macOS:

```bash
bash scripts/claude-desktop-config/write.sh --apply
```

Then restart Claude Desktop.

For repo-backed daily operations on this path:

Status/readiness:

```bash
bash scripts/basic-local-entry/status.sh
```

Reconnect the advanced Claude Code surfaces to the current root Runtime
endpoint:

```bash
bash scripts/connect-claude-code.sh
```

Use `--dry-run` first if you want to inspect the config changes before
applying them. The optional Claude Code audit in the doctor below will
stay blocked until those live configs point at the current Runtime MCP
endpoint.

Diagnostics/support bundle:

```bash
bash scripts/basic-local-entry/doctor.sh
```

Proof rerun for the intended repo-backed daily path:

```bash
bash scripts/prove-basic-local-entry.sh
```

If you want the packaged Local Edition path instead of the repo-backed
path, use:

- [docs/operations/local-edition-user-guide.md](local-edition-user-guide.md)

In product terms, Claude Desktop is the simple front door and Claude
Code is the advanced front door against the same Datacore instance.

## Part 3: First real user action

Once the front door is connected, the user should be able to say
something simple such as:

> Continue the billing refactor from yesterday.

What should happen:

1. The front door sends the request to Datacore Runtime.
2. Runtime returns shared context:
   - current task state
   - lifecycle phase
   - previous notes
   - related facts and history
   - known worker visibility
3. The front door interprets the request against that shared state.
4. If work should be delegated, Coordinator claims the task and wakes
   the matched worker.
5. The worker writes evidence back to Runtime.
6. If provider calls are governed, Gateway records and enforces that
   traffic.
7. The front door reports the updated state back to the user.

## Part 4: What each service is doing

### Runtime

Runtime is the system of record.

It owns:

- memory
- lifecycle tasks
- phase transitions
- questions and facts
- audit history
- worker discovery surfaces

### Coordinator

Coordinator is the workflow plane.

It owns:

- finding runnable work
- claiming tasks
- choosing the worker profile
- waking, resuming, or retrying the worker
- writing coordination evidence back to Runtime

### Gateway

Gateway is the governance plane.

It owns:

- provider/model policy checks
- governed outbound usage
- identity resolution for governed calls
- governance and usage event recording back to Runtime

### Workers

Workers are execution roles behind Datacore.

They should do the concrete work they were routed to do, then write
their progress or result evidence back to Runtime.

The user should not need to talk to them directly.

## Part 5: Smooth daily usage

The intended daily model is:

1. the operator keeps Datacore running
2. the user opens Claude Desktop or Claude Code
3. the user works normally through the `datacore` connection
4. Datacore keeps continuity, lifecycle state, and audit behind the
   scenes

The user should not have to:

- manually paste yesterday's context back into the prompt
- remember which worker last touched a task
- move task state between tools by hand

## Part 6: Supported now versus next

### Real now

- Runtime as the lifecycle, memory, and audit anchor
- Coordinator as a real workflow plane behind Runtime
- Gateway as a real governance layer behind Runtime
- Claude Code as the cleanest documented staging-shell front door
- packaged Local Edition docs for the source-free local product path

### Not fully closed yet

- full natural-language front-door control over worker wake and route
  behavior without operator convention
- broader front-door proofs beyond the current leading paths
- final cutover from live `~/Developer/datacore` to the new product root

## Part 7: Troubleshooting checklist

If the user cannot use Datacore smoothly, check these first:

1. Is the Datacore stack running?
2. Is the MCP endpoint reachable from the front-door client?
3. Is the MCP server registered under the expected label `datacore`?
4. Is Runtime healthy?
5. If delegated work is expected, is Coordinator healthy?
6. If governed model traffic is expected, is Gateway healthy and
   configured?

## One-screen summary

Operator:

```bash
cp .env.example .env
bash scripts/bootstrap-platform.sh
bash scripts/front-door-proof.sh
```

Front door:

```bash
claude mcp add --transport http datacore http://YOUR-HOST:PORT/mcp \
  --header "Authorization: Bearer YOUR_AGENT_TOKEN"
claude
```

Then inside Claude Code:

```text
/mcp
Continue the billing refactor from yesterday.
```
