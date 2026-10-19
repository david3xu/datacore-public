# Script Boundary Guards Package

Repository-internal static guards for operator automation boundaries. Run
them through the root `scripts/` commands; this private package has no supported
package-specifier API.

Ownership:

- root `scripts/` inventory classification
- script boundary inventory rendering
- package-backed boundary checks for operator diagnostics and memory tools
- executable guard entrypoints used by `scripts/check-script-boundaries.sh` and `scripts/check-package-boundaries.sh`

Internal layout:

- `src/script-inventory/` owns root script classification, inventory rendering,
  output writing, and the script-boundary CLI entrypoint.
- `src/package-boundaries/` owns package-backed boundary rules, wrapper surface
  constants, lifecycle reporting, and the package-boundary CLI entrypoint.
- `src/shared/` owns package-local primitives shared by both guard families.

Does not own:

- doc authority and doc-command policy under `@datacore/operator-diagnostics/doc-guards`
- product-health lane orchestration
- command-family implementation modules under `scripts/<command-family>/`
- service-local static invariants
