# Auto-Workflow Demo Fixture

This fixture is the reversible target for the A6 auto-workflow live
demonstration. The proof harness under `proofs/auto-workflow/` may populate
`src/` and `tests/` during a run, then must remove every generated file and
leave only this README plus the committed `.gitkeep` placeholders.

Do not import from this fixture in product code, packages, services, or deploy
assets. It exists only as a visible, disposable target for lifecycle proof work.
