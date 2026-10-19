# Datacore Idea-To-Product Lifecycle Target

Last updated: 2026-05-02

## Purpose

This is the high-level north-star target for Datacore.

It answers one question:

**What should Datacore ultimately help a human do?**

The answer is:

**Datacore should help a human move from an idea to a real, reviewed,
packaged, operable product by coordinating AI-assisted work through
explicit lifecycle stages and evidence gates.**

This file is intentionally high level. It does not replace:

- `plan.md` for current sequencing and compatibility status
- `docs/software-development-lifecycle-target.md` for the software-team
  lifecycle model
- `docs/product/local-edition-packaging-plan.md` for Local Edition
  packaging
- `docs/operations/product-health-and-release-readiness.md` for the
  current product-health and release-readiness gate

## One-Sentence Vision

Datacore is a lifecycle operating layer for AI-assisted product work:
it lets a human drive from idea to shipped product by turning prompts,
research, decisions, tasks, reviews, proofs, releases, operations, and
lessons into durable, coordinated, auditable workflow.

## Long-Term Target

The long-term target is not merely that Datacore stores memory or routes
tasks.

The long-term target is that a human can bring a product idea to a
supported AI front door, and Datacore can coordinate the structured work
needed to turn that idea into a product artifact that is understandable,
installable, testable, supportable, upgradeable, recoverable, documented,
and proven.

Target lifecycle:

```text
idea
  -> problem definition
  -> research
  -> discussion
  -> design
  -> decision
  -> plan
  -> implementation
  -> review
  -> rework loop
  -> packaging
  -> product-health proof
  -> release
  -> install
  -> operate
  -> upgrade
  -> support
  -> lesson capture
```

In that target state, Datacore should be able to:

- capture a raw idea and turn it into a structured problem statement
- coordinate research tasks and preserve findings as durable memory
- support discussion and explicit decisions before implementation starts
- block implementation when required decisions or designs are missing
- route implementation work to suitable AI worker roles
- create review tasks and capture review verdicts
- send work back through rework when review fails
- require completion evidence before work can close
- build and verify the actual product artifact, not only source code
- prove product readiness through product-health checks
- package the product for real users
- support install, upgrade, recovery, and debugging workflows
- capture lessons so the next product cycle starts with better context

## What This Means Practically

Datacore should eventually behave less like a chat-history helper and
more like an operating system for AI-assisted product creation.

The human remains the product owner and decision maker. Datacore should
not hide uncertainty or pretend that product creation is magic. Instead,
it should make the work explicit:

- what is known
- what is undecided
- what is blocked
- who or which worker owns the next step
- what evidence exists
- what has been reviewed
- what artifact was produced
- whether the product is actually ready to use

The goal is not autonomous chaos. The goal is coordinated autonomy with
human direction, explicit gates, and reviewable evidence.

## Short-Term Target

The short-term target is narrower and more concrete.

Datacore should first become a reliable substrate for lifecycle-managed
AI-assisted execution:

```text
human front door
  -> Runtime memory and task truth
  -> Coordinator wake / route / dispatch
  -> worker implementation or review
  -> Runtime evidence and audit
  -> front-door blocker / readiness answer
```

Short-term success means the platform can reliably answer:

- what task is being worked on?
- what phase is it in?
- who or which worker is eligible to act next?
- why did or did not a worker wake up?
- what evidence is required before closure?
- what review verdict exists?
- what rework is active?
- what proof shows the current product artifact is usable?

The short-term target is not full idea-to-product automation. It is the
minimum honest foundation for it.

## Current Reality

Datacore already has important pieces of the target:

- shared memory
- task state
- append-only audit history
- warm-start context
- Runtime-owned lifecycle state
- Coordinator claim / route / dispatch behavior
- lifecycle phases
- evidence gates
- decision-readiness gating before implementation can become runnable
- explicit review verdicts plus rework / approval / escalation
  follow-through
- front-door lifecycle control and blocker/readiness reads
- Gateway passive lifecycle attribution and governance direction
- product-health and release-readiness authority with executable lanes
- product doctor / support-bundle collection
- Local Edition packaging work
- proof scripts for important paths

But it should not yet be described as a complete idea-to-product factory.

Current gaps include:

- product idea intake as a first-class object
- product requirement / specification object
- release readiness as a first-class lifecycle state
- broader product-plane object model for backlog / roadmap / release
  work
- stronger worker continuity across the general worker fleet
- automatic creation of real follow-up tasks from failed proofs
- complete install / operate / upgrade loop for non-builder users
- final live cutover and post-cutover product-root closure

## Product-Health Gate

A real product is not finished when code exists.

A real product is finished only when it is:

- understandable
- installable
- testable
- supportable
- upgradeable
- recoverable
- documented
- proven by artifacts, not promises

For that reason, Datacore now has a first-class product-health gate,
but it is still maturing toward the fuller idea-to-product target.

The current product-health gate already composes checks across:

- documentation truth
- source typechecks and tests
- contract generation and drift
- Docker images and in-image smoke tests
- generated-state and secret hygiene
- Local Edition bundle verification
- install and first-use proof
- release proof lanes
- support bundle generation

Further expansion can still add stronger upgrade / rollback proof,
broader product-plane lifecycle linkage, and tighter automatic
follow-up-task creation.

The intended executable shape is a root command such as:

```bash
bash scripts/product-health.sh
```

That command should produce one clear answer:

```text
ready | blocked | warning
```

## Product Creation Does Not Mean Magic

The long-term ambition can be summarized as:

**Datacore helps auto-create a product from an idea, with human direction
and evidence gates.**

That does not mean the human disappears. It means Datacore makes the
work durable, coordinated, and reviewable so AI workers can help across
the whole product lifecycle instead of only answering isolated prompts.

Human responsibilities remain:

- setting intent
- clarifying product value
- approving important decisions
- reviewing tradeoffs
- accepting release risk
- deciding what should ship

Datacore responsibilities become:

- remembering context
- structuring work
- routing tasks
- enforcing gates
- preserving evidence
- surfacing blockers
- proving artifacts
- capturing lessons

## Near-Term Implementation Direction

The next product-shaping moves should be:

1. close current cutover and release blockers
2. strengthen the existing product-health / product-doctor follow-up
   path from task drafts into real workflow
3. add product idea / requirement / decision objects to the lifecycle
   model only after the current execution and product-health foundations
   are stable
4. add clearer roadmap / backlog / release objects above the current
   task substrate
5. broaden worker continuity and product-facing lifecycle coverage only
   after the product-root and cutover foundations are stable

This sequencing matters. Datacore should not claim idea-to-product
creation until it can first prove that the product artifacts it already
builds are healthy.

## Honest Positioning

Use this wording for today:

**Datacore is building the execution and lifecycle substrate for
AI-assisted product creation.**

Use this wording for the long-term target:

**Datacore becomes the operating layer that coordinates an AI-assisted
team from idea to product release and ongoing operation.**
