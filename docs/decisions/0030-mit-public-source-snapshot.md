# ADR 0030 — MIT public source snapshot

- **Status**: Accepted
- **Date**: 2026-10-19
- **Supersedes**: ADR 0005 and ADR 0007 for this source snapshot and artifacts built from it; ADR 0006 only insofar as it requires private distribution.

## Decision

The owner selected MIT for a separately prepared public source snapshot.
The root LICENSE governs the Datacore-owned source and documentation in
this snapshot. The Runtime license, workspace metadata and image labels
use MIT. Dependencies retain their own licenses and notices.

This snapshot starts fresh Git history. It does not include private
application material, live configuration, databases or private operational
records. Source sanitation does not revoke previously exposed credentials;
their owners must rotate them or verify prior revocation before publication.

The old EULA.md filename is retained solely for packaging compatibility
and contains the MIT terms. No additional commercial restriction applies
to this snapshot. Compiled packaging remains an engineering choice.

Previously distributed tags, artifacts and agreements retain their original
terms; this decision does not rewrite those artifacts. No registry,
deployment, repository visibility or external publication changes are
performed by preparing this local source snapshot.
