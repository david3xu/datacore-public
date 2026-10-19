# Decision Records (Runtime)

Runtime ADRs **0001 through 0023** now live at the repo root under
[`docs/decisions/`](../../../../docs/decisions/README.md) as one contiguous
sequence. This directory keeps the Runtime ADR housekeeping text only.

## Purpose

An ADR captures a decision that shapes the codebase and explains the
context, the decision, and the consequences — so a future agent or
team member can understand not just *what* was chosen but *why*,
without having to reconstruct the thinking from commit history.

## When to add an ADR

Add a new ADR when:

- A locked name or interface changes (port, env prefix, endpoint,
  image reference)
- The repository shape changes (adding or removing a top-level
  directory, monorepo vs single-repo, package layering)
- A structural rule changes (dependency direction, append-only
  semantics, orthogonality rules)
- A v1-scope exclusion is revisited (see `DIRECTORY.md`
  "Deliberately excluded from v1")
- Any choice where a future agent would reasonably ask "why did we
  do it that way?"

Small bug fixes and obvious refactors do not need an ADR. If in
doubt, write one — the cost is low and the future-you benefit is high.

## When an ADR is required, not optional

The "When to add an ADR" list above describes cases where an ADR *should*
be written. The list below is stricter: the following changes **require**
an ADR — a proposed or accepted one — as part of the same change that
introduces them. A reviewer should block any PR in these categories that
does not include an ADR.

Required categories:

- A change to the **Core guardrails** list in `AGENTS.md`.
- A change to any **locked name** (default port, endpoint path, env
  variable prefix, published image reference, service identifier).
- Adding, removing, or changing the authority over a **published
  contract** (`contracts/http/`, `contracts/mcp/`,
  `contracts/event-schemas/`, or platform-shared contracts under
  `packages/platform-contracts/contracts/`) in a way that changes what customers
  integrate against.
- Adding a new **transport** (currently HTTP and MCP; adding gRPC,
  websocket, anything else).
- Any change whose behavior **contradicts an accepted ADR**. The contradicting
  change must ship with a superseding ADR that explicitly marks the prior
  one `Superseded by NNNN`.
- Introducing or removing a **storage or search adapter** under
  `src/adapters/`.

Two rules that follow from the above:

1. **Accepted ADRs are binding.** Work in an accepted ADR's scope must
   either comply with it or ship alongside a superseding ADR. Silently
   diverging from an accepted ADR is a review failure, not a stylistic
   preference.
2. **Proposed ADRs are not yet binding, but block certain shipping
   paths.** A slice whose acceptance criteria include "ADR NNNN moves
   from Proposed to Accepted" cannot close until the ADR is accepted.

## Format

Each ADR is a single markdown file named
`NNNN-kebab-case-title.md` where `NNNN` is a zero-padded sequence
number (`0001`, `0002`, …).

Use the following sections:

- **Status** — one of: Proposed, Accepted, Superseded, Deprecated
- **Date**
- **Supersedes / Superseded by** — cross-links when applicable
- **Context** — what was the situation forcing a choice
- **Decision** — what was chosen, stated tightly
- **Consequences** — positive, negative, and neutral downstream effects
- **Alternatives considered** — at least two alternatives with reasons
  for rejection
- **References** — related docs, external sources, Gold entity IDs
- **Review triggers** — what would make us revisit this

## Where to file new Runtime ADRs

Add the next sequence number under root `docs/decisions/` unless the
decision governs only Coordinator or Gateway — those stay in
`services/<service>/docs/decisions/`.
