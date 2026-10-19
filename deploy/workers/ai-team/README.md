# AI-Team Worker Assets

Last updated: 2026-05-10

This directory is the explicit B1 home for AI-team worker fleet assets.

Current assets re-homed here:

- `dispatch-to-ai-agent.sh` — generic legacy-launch wrapper
- `codex-resume-worker.sh` — Codex resume-capable worker wrapper
- `dispatch-via-host-bridge.sh` — host-bridge dispatch wrapper used by
  Coordinator executor profiles

`codex-resume-worker.sh` and `dispatch-via-host-bridge.sh` both use the
same defensive Bun discovery order used across `deploy/workers/*`
(`BUN_BIN`/`BUN`, PATH lookup, HOME/user-home fallbacks, common absolute
paths, then Bun parent process detection).

Coordinator still owns executor selection and dispatch semantics. These
files are deploy assets, not a fourth service plane.
