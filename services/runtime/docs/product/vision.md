# Vision

## The problem

Agents have fragmented memory. A team running Claude Code, Cursor,
LangGraph, and a custom copilot keeps four disconnected contexts.
Every session loses what the last one learned. Handoffs require
copy-paste. Audit trails live in four places. Privacy and data-custody
policies do not even apply uniformly across the four tools.

The shared substrate below the agent framework layer is the thing
nobody ships cleanly today. Datacore ships it.

## What Datacore is

Datacore is **shared memory, coordination, and auditability for
agents** — a substrate that sits below the agent framework layer. It
does not replace your agents or your frameworks. It gives them one
place to read, write, and hand off.

Three properties define the product:

1. **Substrate, not framework.** Datacore exposes events, context,
   and tasks via MCP. It does not orchestrate agent steps, does not
   own the prompt stack, and does not introduce new framework concepts.
2. **Customer-hosted, privacy-first.** Datacore runs where you run it.
   Working data never reaches the vendor.
3. **MIT-licensed self-hosted software.** Operators control deployment and data.

4. **Open protocol.** MCP-first. Any MCP-compatible client integrates
   the same way.

## What Datacore is not

- Not a framework. It does not replace LangGraph, CrewAI, or custom
  agent runtimes.
- Not a SaaS. There is no vendor-hosted memory tier.
- Not a model. Datacore does not ship an LLM.
- Not a general-purpose database. It is an opinionated substrate for
  one specific shape of multi-agent working memory.
- Not a plugin marketplace.

## The three v1 capabilities

| Capability           | What it does                                              |
| -------------------- | --------------------------------------------------------- |
| Shared memory        | Any agent writes events; any other agent reads them back  |
| Warm-start context   | A fresh agent session gets a useful prior-work bundle     |
| Task coordination    | Agents open, update, hand off, and close shared tasks     |

Search and audit are properties of the shared-memory capability — they
read the same event log — not a separate module.

## Why customer-hosted

The working memory of a team's AI system contains the team's strategy,
its active decisions, and its operational state. That data does not
belong in a vendor database. Customer-hosting is not a pricing tier
for Datacore — it is the only tier.

## Why MCP-first

Model Context Protocol is the stable, standard tool contract agents
already speak. Building on MCP means every compatible client
integrates without custom adapters. HTTP is the supporting surface for
clients that do not speak MCP yet.

## The bet

Teams will spend the next two years figuring out multi-agent systems.
The thing they will need — and the thing nobody ships cleanly today —
is a shared substrate below the framework layer that respects the
privacy boundary of the running business. Datacore is that substrate.
