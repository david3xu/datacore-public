# AGENTS.md — Datacore Platform Services

This file applies to service trees under `services/` unless a deeper
`AGENTS.md` overrides it.

- Treat `services/runtime`, `services/coordinator`, `services/gateway`,
  and `services/shared` as one imported product workspace.
- Do not introduce sibling-repo-only dependencies in supported service
  code, Dockerfiles, proof scripts, or CI.
- Cross-service Runtime client paths and wire contracts belong in
  `packages/runtime-client`, `packages/runtime-contracts`, or
  `packages/lifecycle-vocabulary`; do not reintroduce service code under
  `services/shared/src`.
- Generated concrete env files, bearer tokens, provider keys, proof
  outputs, and local port assignments are local state, not source.
- When changing service packaging, prove the built image can load the
  modules it will run, not just that `docker build` succeeds.
