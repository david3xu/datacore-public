# Datacore Platform AI Client Support Matrix

Last updated: 2026-10-05

## Purpose

This matrix distinguishes front doors from workers. Front doors are
human-facing AI tools; workers are execution roles that Coordinator wakes behind the front door.
They use different identities and have different permissions.

## Current operator setup

This machine uses Azure-hosted DataCore (`dcp2`). Local Edition is disabled
here. The Local Edition bundle remains a separate supported install path; its
default worker path also uses official CLIs with their native provider logins.

The hosted worker source of truth is
[`infra/hosted/dcp2-worker-fleet.json`](../infra/hosted/dcp2-worker-fleet.json).
Generated Coordinator and Runtime configuration is checked in beside it. The
official Codex CLI authenticates directly with its provider account. These
worker calls do not use custom Azure CLI wrappers, the hosted Gateway, or the
Local Edition LiteLLM and cost-middleware path.

| Surface | Role | Current status |
| --- | --- | --- |
| Claude Code, Claude Desktop, Datacore for VS Code | Human-facing Runtime clients | Supported front-door surfaces; see the Runtime and client guides for setup details |
| Codex CLI | Hosted task worker | Used by Coordinator through the host worker bridge; native Codex login |
| Antigravity CLI (`agy`) | Hosted task worker | Used by Coordinator through the host worker bridge; native AgY login |
| Local Edition | Separate single-machine topology | Off on this machine; its bundle and optional proxy remain available for other installs |
| Gateway | Hosted provider-governance service | Remains deployed; its provider configuration is independent of official CLI worker authentication |

## Hosted dcp2 worker roles

| Role | Agent identity | CLI/model | Phase |
| --- | --- | --- | --- |
| Implementation | `codex-worker@{gpt-6.1-sol,gpt-6-astra,gpt-6-sol,gpt-6-luna}` | Official `codex`; GPT-6 Luna is the default | implementation, rework |
| Review | `codex-review@{gpt-6.1-sol,gpt-6-astra,gpt-6-sol,gpt-6-luna}` | Official `codex`; GPT-6 Luna is the default | review |
| Implementation | `agy@{gemini-3.8-flash-high,gemini-3.7-flash-high,gemini-3.6-flash-high,gemini-3.1-pro-high,claude-sonnet-4-6,claude-opus-4-6-thinking,gpt-oss-120b-medium}` | Official `agy`; no default model | implementation, rework |
| Review | `agy-review@{gemini-3.8-flash-high,gemini-3.7-flash-high,gemini-3.6-flash-high,gemini-3.1-pro-high,claude-sonnet-4-6,claude-opus-4-6-thinking,gpt-oss-120b-medium}` | Official `agy`; no default model | review |

Implementation and review use separate identities and role-scoped MCP
bundles. The four listed GPT-6 aliases are the supported Codex family. Model
names, phases, and default flags are defined in the manifest, not this table.
The seven AgY aliases match the hosted registry. AgY is available only through
an explicit selected profile; the registry defines no AgY default. The bridge
sets reasoning effort per dispatch and uses high effort when task complexity is
omitted and the selected model supports it.

## Authentication and provider routing

- Official Codex worker processes use the operator's native Codex login and
  call the provider directly. Their model requests do not pass through the
  DataCore Gateway or LiteLLM, and are not costed by the Local Edition cost
  middleware.
- Official AgY worker processes use the operator's native AgY login and the
  registered model alias. They do not use a customized CLI or the Local Edition
  LiteLLM path.
- The hosted Gateway remains a separate governed egress surface. Its deployed
  upstream setting is unchanged by this refactor.
- Local Edition's LiteLLM proxy and cost middleware are optional and default
  off. They are for installs that explicitly configure those services; they
  are not part of this machine's hosted worker path.

## Platform responsibilities

- **Runtime** is the system of record for task lifecycle, memory, identity,
  and audit state.
- **Coordinator** reads Runtime state, claims runnable work, and routes it to
  an executor profile.
- **Host worker bridge** runs on the operator host and pulls hosted dispatch
  intents from Runtime; it does not receive inbound dispatch from Coordinator.
- **Gateway** applies policy and records usage for provider calls configured
  to use it. It is not a human-facing client or worker lifecycle manager.

For lifecycle details, read the
[component interaction model](architecture/component-interaction-model.md)
and the [hosted infrastructure guide](../infra/README.md). For Local Edition
installation and workers, use the
[Local Edition user guide](operations/local-edition-user-guide.md).
