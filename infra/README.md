# infra/

## Deployment templates

These are reusable Azure-hosted deployment templates. All credentials,
resource names and deployment parameters must be supplied by the operator.
The source snapshot includes no running environment or deployment approval.
Local Edition is a separate install option. Review the templates and the
accepted topology ADRs before provisioning resources.

## Layout

- `modules/existing-resources.bicep` -- reference-only module for the
  already-provisioned Postgres server and Key Vault. Declares them
  `existing`, never creates or deletes them. Both additionally carry a
  `CanNotDelete` resource lock outside of Bicep (`az lock create`); this
  module is a second, independent guarantee that no deployment can recreate
  or destroy them, not the only one.
- `modules/key-vault-role-assignment.bicep` -- grants one principal Key Vault
  Secrets User on one existing vault. Split out because a resource cannot
  declare a scope in a different resource group than the file it's deployed
  in; callers needing cross-resource-group access invoke this as a module
  with an explicit `scope:` instead.
- `hosted/main.bicep` -- the hosted profile's foundation: Log Analytics
  workspace, Container Apps environment, Container Registry. Takes an
  optional `infrastructureSubnetId`; passing the subnet from `network.bicep`
  makes the environment VNet-integrated, required to reach the private-access
  Postgres server from `postgres.bicep`. VNet integration is a create-time-only
  property on this resource type -- there is no update path from a
  public environment to a VNet-integrated one, only delete and recreate.
  Does **not** include the VPN Gateway, still later work.
- `hosted/network.bicep` -- the VNet and two delegated subnets Phase 2's
  private-access design needs: one delegated to
  `Microsoft.DBforPostgreSQL/flexibleServers` for `postgres.bicep`, one
  delegated to `Microsoft.App/environments` for `main.bicep`'s
  `infrastructureSubnetId`. The two delegations are mutually exclusive per
  subnet. Also provisions the private DNS zone Postgres private access
  requires for name resolution inside the VNet.
- `hosted/postgres.bicep` -- a second, VNet-integrated Postgres Flexible
  Server, private access only (no public endpoint). Distinct resource from
  the existing `example-postgres` in `example-existing-resources`, which stays
  exactly as it is, `existing`-referenced and `CanNotDelete`-locked.
  Postgres Flexible Server's network mode (public vs. private) is also
  create-time-only, which is why this is a new server rather than a
  modification of the existing one.
- `hosted/runtime.bicep` -- Runtime as a real, persistent
  `Microsoft.App/containerApps` resource (not a Job). Uses a pre-created
  user-assigned identity, permissioned before deploy, rather than
  `SystemAssigned` -- a Container App pulls its image and resolves secrets
  immediately at creation with no separate "start" step, so a freshly
  minted `SystemAssigned` identity would race its own RBAC propagation.
  Container Apps Jobs with a managed identity fail to schedule in a
  VNet-integrated environment (a genuine `Microsoft.App` control-plane bug,
  confirmed against
  [microsoft/azure-container-apps#1804](https://github.com/microsoft/azure-container-apps/issues/1804),
  filed independently the same week this was found here); regular Container
  Apps with the identical identity work correctly, which is the other
  reason this is a `containerApps` resource and not a `jobs` one.
  Optionally mounts a worker-registry and/or worker-presence JSON file (Key
  Vault secrets) -- Local Edition populates its install-specific files through
  its installer, while the hosted registry is generated from the dcp2 worker
  manifest; dispatch preflight blocks on either source being absent regardless
  of Coordinator's push/pull mode.
- `hosted/gateway.bicep` -- Gateway as a real, persistent
  `Microsoft.App/containerApps` resource. Same identity pattern as
  `runtime.bicep`. Unlike Coordinator, Gateway has no local-process or
  shared-filesystem coupling at all, so it needed no design work to host,
  only the same deploy mechanics as Runtime. `providerAdapter` defaults to
  `mock` (proves the topology with no real model cost); pass
  `openai-compatible` plus `providerBaseUrl` pointed at `hosted/litellm.bicep`'s
  internal FQDN to call the real Foundry account. Two things learned getting
  a real call to succeed: the base URL must have no port suffix (Container
  Apps ingress always terminates on the standard port and proxies internally
  to the container's real `targetPort`, the same reason `runtime.bicep`'s
  FQDN needs no `:43123`), and Gateway's own audit write to Runtime requires
  a `project` on the request body -- omitting it produces a generic
  `runtime_audit_unavailable` with no indication `project` was the cause.
- `hosted/litellm.bicep` -- LiteLLM as a real, persistent
  `Microsoft.App/containerApps` resource, internal-ingress-only (the only
  caller is Gateway, itself inside the same environment). Reuses the exact
  config `packages/observability/src/generate-litellm-config.ts` already
  generates from the AI worker catalog for local installs -- Gateway's
  openai-compatible adapter speaks generic Bearer-auth chat/completions;
  Azure's native deployment API needs api-key header + deployment-in-path +
  api-version query param instead, and LiteLLM is the existing, tested
  translation layer for that, not something to reimplement in Gateway's
  adapter. Two Container Apps quirks hit standing this up: `command` in the
  container spec overrides the image's ENTRYPOINT, not its CMD -- setting it
  to `['--config', ...]` replaced `docker/prod_entrypoint.sh` outright and
  tried to exec `'--config'` as a binary (`args` is the CMD override and is
  what should carry the proxy's own flags); and the image needs more than
  the 0.5 CPU / 1Gi every other hosted service here runs on to pass its
  startup probe before Container Apps SIGKILLs it (bumped to 1.0 CPU / 2Gi,
  not tuned further).
- `hosted/coordinator.bicep` -- Coordinator as a real, persistent
  `Microsoft.App/containerApps` resource. Same identity pattern. Two real
  local couplings existed before this could host, both resolved in product
  code, not by this template: ADR 0026 (the executor-capability projection
  is Runtime table state, not a shared-mount file) and ADR 0027 (executor
  profiles opt into `dispatchMode: "pull"` to record a
  `coordination_dispatch_requested` event instead of spawning a local
  process, selected per profile so direct-spawn profiles are unaffected).
  The executor config JSON has no first-class env-var input, so it is
  delivered the same way as `runtime.bicep`'s worker-state files: a Key
  Vault secret mounted as a file via a Secret-type volume.
- `hosted/latency-probe.bicep` -- a single throwaway Container Apps Job that
  answers the hosted profile's real open question (co-located append
  latency) cheaply, before the full topology exists. See below. Being a
  Job with a managed identity, it is one of the resources affected by the
  bug above -- rerunning it needs either the plain-env-var/ACR-admin
  workaround used for the one-off data migration, or Microsoft's fix.

Deploy target resource groups are two, deliberately kept apart:

| Resource group | Holds |
| --- | --- |
| `example-existing-resources` | The original public Postgres server, Key Vault, Foundry (pre-existing) |
| `example-hosted-resources` | Container Apps, Log Analytics, ACR, the VNet, the private-access Postgres server, Runtime, later Coordinator/Gateway/VPN Gateway |

Container Apps, Coordinator, Gateway, and a future VPN Gateway never share a
group with the original database, the vault, or Foundry. The private-access
Postgres server (`postgres.bicep`) is the one exception to "Postgres lives in
`example-existing-resources`" -- it is a new, second server that exists specifically to
be VNet-integrated alongside the Container Apps environment it serves, not a
move of the original one.

### Known issue: `example-existing-resources` is not this product's group

The database and vault live in `example-existing-resources`, a group named for and
originally created to hold the Foundry account, shared with a different
product's resources in the same subscription. That placement predates this
Bicep and predates the `CanNotDelete` locks now on both resources inside it --
moving them would mean deleting and recreating a locked, live Postgres server
holding real migrated data, which is a materially different and much larger
operation than the empty-resource-group rename this session did for the
hosted-profile group. Recorded here as seen and deliberately not fixed, not
missed. If it is ever worth fixing, it is its own piece of work with its own
data-migration plan, not a rename.

## Hosted worker configuration

`hosted/dcp2-worker-fleet.json` is the version-controlled source for the dcp2
hosted worker roster. It generates the Coordinator executor profiles, the
non-secret Runtime worker registry, and the host-bridge environment template.
After changing the manifest, regenerate and verify the checked-in artifacts:

```bash
bun run hosted:config:write
bun run hosted:config:check
```

The generated files are `hosted/coordinator-executors.dcp2.json`,
`hosted/runtime-worker-registry.dcp2.json`, and
`hosted/host-worker-bridge.dcp2.env.example`. The generator never writes
credentials, Key Vault values, or machine workspace paths into the repository.
Those remain explicit operator inputs; the manifest and generated registry
contain worker identities and routing metadata only.

For an operator host that needs the hosted bridge, initialize its private
configuration after installing workspace dependencies:

```bash
bun run infra/hosted/config/bootstrap.ts init
```

This creates `~/.config/datacore/dcp2-host-worker-bridge` with mode `0700` and
creates its env, registry, and presence files with mode `0600`. Fill `bridge.env`
with the Runtime URL, the bridge's scoped Runtime and bridge credentials, and
the exact Runtime project-to-workspace mapping. The
`DATACORE_WORKER_BRIDGE_AGENT_ID` must match the identity for the Runtime token.
The hosted worker MCP delegate also requires `forward_identity` on that
credential, alongside the scopes needed by the role's tools (including
`events:read` for worker warm-start and review evidence). Do not grant `admin`
to the bridge. See [bridge configuration](../deploy/host-worker-bridge/README.md)
for mandatory MCP startup and optional per-model reasoning effort.
Then explicitly start the host bridge with:

```bash
bun run infra/hosted/config/bootstrap.ts start
```

The hosted bridge binds to loopback and polls the hosted Runtime for pull
dispatches. This bootstrap does not start Local Edition, create or update Azure
resources, or publish secrets. Runtime fleet presence is generated by bridge
heartbeats. The Runtime registry and Coordinator executor JSON artifacts are
the source files for the corresponding Key Vault secrets consumed by
`hosted/runtime.bicep` and `hosted/coordinator.bicep`; applying secret updates
and comparing live Key Vault payloads remains an operator-controlled release
step.

## Deploy order

1. `az bicep build --file modules/existing-resources.bicep` and
   `az deployment group validate` against `example-existing-resources`, to prove the
   `existing` references resolve, before trusting anything downstream of them.
2. `hosted/network.bicep` against `example-hosted-resources`, to get the
   VNet and both delegated subnets before anything that needs them.
3. `hosted/postgres.bicep` against `example-hosted-resources`, passing (2)'s
   subnet and private DNS zone outputs. Then restore data into it -- as of
   this writing that is a one-off migration run, not yet its own script.
4. `hosted/main.bicep` against `example-hosted-resources`, passing (2)'s
   Container Apps subnet as `infrastructureSubnetId` for a VNet-integrated
   environment. If an environment already exists without VNet integration,
   this step requires deleting it first (create-time-only property) --
   confirm nothing depends on the existing one before doing that.
5. `hosted/latency-probe.bicep` against `example-hosted-resources`, once
   (4) exists and a probe image has been built and pushed to the ACR (4)
   created. Answers the co-located latency question. Tear the job down
   afterward -- it is not meant to persist. Being a Job with a managed
   identity, this step is affected by the bug noted above; use the
   plain-env-var/ACR-admin workaround if it recurs.
6. `hosted/runtime.bicep` against `example-hosted-resources`, once a
   Runtime image has been built (`az acr build --platform linux/amd64`) and
   a user-assigned identity has been created and granted `AcrPull` on the
   registry plus `Key Vault Secrets User` on the vault -- in that order,
   with time for RBAC to propagate before the deploy, since a Container App
   pulls its image and resolves secrets immediately at creation.
7. `hosted/gateway.bicep` against `example-hosted-resources`, same
   image/identity/RBAC sequencing as (6). No product-code prerequisite.
8. `hosted/coordinator.bicep` against `example-hosted-resources`, same
   sequencing as (6)-(7), plus an executor config JSON (Key Vault secret,
   mounted as a file) with at least one profile carrying
   `"dispatch_mode": "pull"` for any target that goes through the
   host-worker-bridge. A task assigned to that target also needs a
   worker-registry entry and current worker-presence data on Runtime (6),
   or dispatch preflight blocks it before the push/pull branch is ever
   reached -- neither is Coordinator-specific, both are checked for any
   assigned worker regardless of dispatch mode.
9. The VPN Gateway is later work -- Runtime, Gateway, and Coordinator all
   currently use external ingress as a provisional stand-in, real per
   Phase 2's own framing but not the target design.

Step 5 is the point of building the probe before the full topology: it
answers the hosted profile's real latency question for a few dollars and a
few minutes, instead of waiting until Runtime, Coordinator, and Gateway are
all built and deployed to find out.

## The probe image's contract

`latency-probe.bicep` provisions the job resource and wires
`DATACORE_DATABASE_URL` in from Key Vault via the job's managed identity (role
`Key Vault Secrets User`, scoped to just that vault) -- no plaintext
connection string in the template, in an env var, or in a commit. It does
**not** build or publish the container image; `probeImage` names one that
must already exist in the registry.

That image's entrypoint needs to do, in order, everything this session did by
hand from a laptop for the Phase 1 measurement
(`docs/archive/architecture/azure-hybrid-deployment-plan.md`), run instead from
inside `australiaeast`:

1. Create a throwaway scratch database on the shared server (`CREATE DATABASE`
   against `DATACORE_DATABASE_URL`'s server, a fresh name, dropped at the end).
   Never point Runtime at the real `datacore` database for this -- G7 only
   needs to write and read `/ready`, it does not need pre-existing data, and a
   fresh empty database is simpler and safer than restoring a copy for a pure
   latency measurement. A clean startup against this fresh database is
   expected and is not evidence about the migrated `datacore` database --
   `init()` runs `schema.sql` against whatever it's pointed at either way.
2. Generate throwaway `DATACORE_ENCRYPTION_KEY` and `DATACORE_HTTP_API_KEY`
   values. The probe never needs to decrypt anything that predates it.
3. Start `services/runtime` against the scratch database, on a local port.
4. Mint one agent token through Runtime's own bootstrap path and wait for
   `/ready`.
5. Run `./scripts/prove-append-latency.sh` with `DATACORE_RUNTIME_URL` pointed
   at the local Runtime, `DATACORE_TOKEN` and `DATACORE_PROOF_SOURCE` from
   step 4, thresholds left at their co-located defaults (50ms pass / 150ms
   no-go -- this run is exactly the topology they were written for, unlike
   Phase 1's).
6. Print the result, drop the scratch database, exit. The job's
   `replicaRetryLimit: 0` means a failure surfaces as a failed job run, not a
   silent retry loop against real infrastructure.

Building and pushing that image is separate, later work -- this template
makes deploying it a one-command action once it exists.
