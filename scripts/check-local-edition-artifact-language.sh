#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$ROOT_DIR"
exec bun "$ROOT_DIR/deploy/local-edition/bundle/artifact-language.ts" --root "${1:-dist/local-edition}"
