#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROOT_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
export DOC_GUARDS_PACKAGE="@datacore/operator-diagnostics/doc-guards"

cd "$ROOT_DIR"
exec bun -e 'const mod = await import(process.env.DOC_GUARDS_PACKAGE); process.exit(mod.languagePolicyMain(process.argv.slice(1)));' -- "$ROOT_DIR" "$@"
