# Local Edition provider key rotation (P3-3)

Last updated: 2026-09-26

## Scope

Bounded-blip rotation for Local Edition **model egress credentials**:

| Credential | Files updated | Consumers |
| --- | --- | --- |
| `DATACORE_LITELLM_MASTER_KEY` | `.env` | LiteLLM docker service (`LITELLM_MASTER_KEY`) |
| `DATACORE_LITELLM_API_KEY` | `generated/azure-cli.env` | Local Edition cost middleware and explicitly configured local proxy clients (auto-synced from master) |
| `DATACORE_AZURE_OPENAI_API_KEY` | `.env` + `generated/azure-cli.env` | Optional Local Edition LiteLLM → Azure upstream |
| `DATACORE_AZURE_OPENAI_GPT55_API_KEY` | `.env` + `generated/azure-cli.env` | GPT-5.5 deployment path when configured |

Runtime HTTP credentials (`DATACORE_HTTP_API_KEY`, agent tokens) use the separate Runtime runbook:
`services/runtime/docs/operations/credential-rotation.md`.

## Downtime bound

Local Edition does **not** hot-reload env vars into long-lived processes. Rotation uses a
**controlled restart** of the provider path only:

1. Rewrite env files (with timestamped `.bak-*` backups)
2. `docker compose up -d litellm`
3. `stop-cost-middleware` → `start-cost-middleware`
4. Probe `litellm /health/liveliness` and `cost-middleware /healthz`

On a healthy laptop install, provider traffic should recover within **30 seconds** of step 2
(LiteLLM `start_period` 15s + middleware probe). In-flight model calls may see a single 502
during the litellm container recycle — plan rotations during low traffic.

## Prerequisites

1. Provision the **new** key in Azure Portal (use key1/key2 overlap) or generate a new LiteLLM master secret.
2. From the install directory (bundle root containing `.env`):

```bash
./backup-datacore-local.sh   # optional but recommended
```

## Automated rotation

Dry-run (shows JSON plan only):

```bash
./rotate-provider-keys.sh --dry-run --set DATACORE_AZURE_OPENAI_API_KEY=<new-azure-key>
```

Apply + restart provider stack:

```bash
./rotate-provider-keys.sh \
  --set DATACORE_AZURE_OPENAI_API_KEY=<new-azure-key> \
  --restart
```

Rotate LiteLLM master (generates a new secret and syncs `DATACORE_LITELLM_API_KEY`):

```bash
./rotate-provider-keys.sh --generate-litellm-master-key --restart
```

Implementation: `deploy/local-edition/support/rotate-provider-keys.ts`.

## Manual verification

```bash
curl -fsS "http://127.0.0.1:${DATACORE_LITELLM_PORT}/health/liveliness"
curl -fsS "http://127.0.0.1:${DATACORE_COST_MIDDLEWARE_PORT}/healthz"
```

Then issue one request from a client explicitly configured to use the Local
Edition LiteLLM/cost-middleware path. Official CLI workers use native provider
logins and bypass this path.

## Azure dual-key window (recommended)

For **zero provider outage** when Azure allows two active keys:

1. Add/regenerate **key2** in Azure AI Foundry / OpenAI resource.
2. Run rotation script with the new key while **key1 remains valid**.
3. Confirm health + one successful model call.
4. Disable/delete the old Azure key.

## Rollback

Env backups are written next to the source file:

```text
.env.bak-<UTC-timestamp>
generated/azure-cli.env.bak-<UTC-timestamp>
```

Restore by copying the backup over the live file, then `--restart` again.

## Tests

```bash
bun test deploy/local-edition/support/rotate-provider-keys.test.ts
```
