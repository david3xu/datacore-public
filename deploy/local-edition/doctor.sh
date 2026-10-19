#!/bin/sh
# datacore doctor — verify install consistency end-to-end.
# Exit 0 = all checks pass. Exit 1 = at least one check failed.
# See docs/working-notes/2026-06-02-verification-gap-fix-roadmap.md.
set -eu
SCRIPT_DIR=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
DATACORE_DOCTOR_BUNDLE_DIR="$SCRIPT_DIR"
export DATACORE_DOCTOR_BUNDLE_DIR
exec bun "$SCRIPT_DIR/support/doctor-cli.js" "$@"
