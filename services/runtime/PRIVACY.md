# Privacy and Data Handling

Datacore is MIT-licensed customer-run software. Your events, tasks, derived facts,
and search index all live in infrastructure you control. This file is
the customer-facing contract on what that means in practice.

## One-sentence version

Datacore runs in your environment, reads and writes your storage, and
in the default v1 deployment sends no runtime traffic to vendor
endpoints.

## Where your data lives

Every byte Datacore writes goes to storage you configure:

| Data | Location |
| --- | --- |
| Events (the primary log) | Your Postgres, or your chosen storage adapter |
| Derived facts, decisions, lessons, tasks | Same storage, separate tables |
| Search index | Your Postgres FTS, or your chosen search adapter |
| Logs and metrics | Your Docker log driver, or your observability stack |
| Secrets | Your `.env` file on your host, never transmitted outbound |

Datacore processes all of the above in-memory inside its own container
and writes results back to your storage. No copy is retained in vendor
systems.

## What the vendor NEVER receives

- Your event content
- Your memory, context, or search queries
- Your agent prompts or responses
- Your configuration values (`.env` contents)
- Your logs
- Your derived facts or task state

This is an architectural property of the runtime, not a policy. In the
default v1 deployment, the Datacore process makes no vendor-directed
network calls at all.

## What leaves your infrastructure by default

Nothing from the running Datacore process goes to the vendor by
default.

- No license activation ping
- No phone-home telemetry
- No version check
- No hosted control plane
- No vendor-managed search, memory, or task service

The default runtime talks only to the storage and search backends you
configure. In v1, the default quick start is the bundled Postgres
container over the local Docker network.

## What can leave your infrastructure if you opt in

### 1. Container image pulls

When you choose to pull the runtime image configured in `DATACORE_IMAGE`, your Docker
engine talks to the registry you asked it to use. This is part of
installation or upgrade, not a runtime phone-home path.

If you build locally from the repo, even that registry pull can be
avoided once the base images are cached.

### 2. Optional model-provider calls

If you configure an optional model provider (Anthropic, OpenAI, Azure
OpenAI) for warm-start context generation:

- Datacore calls the provider endpoint **you** configure with **your**
  credentials.
- The data sent is scoped to the warm-start request you initiated.
- No copy of that request or response is sent to the Datacore vendor.

## Model provider data flow

If you configure an optional model provider (Anthropic, OpenAI, Azure
OpenAI) for warm-start context generation:

- Datacore calls the provider endpoint **you** specify with **your**
  credentials.
- The data sent is scoped to the warm-start request (the events
  selected for context assembly).
- No copy of the request or response reaches the vendor.

You control this by setting — or declining to set — the provider
credentials in `.env`. With no provider configured, warm-start context
assembly is purely local.

## Default-custody proof in this repo

The repository carries an executable release-bar proof for the default
customer deployment:

- `scripts/release-bar.ts` boots the copied compose stack and verifies
  that the runtime stays on the isolated compose network.
- The same proof checks that no suspicious outbound-host references
  appear in runtime logs during the default run.
- `.env.example` leaves all optional model-provider credentials blank,
  so the shipped quick start does not configure external model egress.

This is not the only evidence, but it keeps the customer-facing claim
tied to a runnable check instead of prose alone.

## Retention and deletion

- Events are append-only by design. Datacore does not offer event
  deletion as a product feature.
- To purge data, truncate the storage tables directly. Datacore will
  re-index cleanly on next startup.
- There is no vendor-side retention. The vendor never holds customer
  data, so there is nothing to retain or expire on the vendor side.

## Sub-processors

**None.** The vendor has no working data to sub-process.

Your chosen model provider, your chosen cloud, and your chosen Postgres
host are sub-processors of **your** data, governed by **your** contracts
with them. Datacore is not in that chain.

## Compliance posture

Datacore's privacy-first, customer-hosted design is compatible with
customer deployments under GDPR, HIPAA, SOC 2, and similar regimes
because:

- Data never leaves the customer-controlled environment
- The customer operates the storage, the logs, and the secrets
- The vendor has no access path to customer data

Formal certifications are the operator's responsibility as the party
running the deployment. The vendor provides the architectural
guarantees above; customer operational controls complete the
requirement set.

## Contact

- Privacy questions: **maintainer@example.org**
- Suspected vendor-side leak or incident: see `SECURITY.md`
