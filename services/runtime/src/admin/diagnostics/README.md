# `src/admin/diagnostics/`

Operator diagnostics helpers live here.

Current shipped surface:

- `datacore diagnose` — writes a redacted support bundle tarball
  containing runtime identity, `/health` and `/ready` snapshots,
  masked env values, a redacted recent-event sample, and a redacted log
  tail.

The CLI transport under `src/transport/cli/` owns argument parsing and
dispatch. This folder owns the diagnostic bundle shape and redaction
rules so the same logic can be reused by future operator surfaces.
