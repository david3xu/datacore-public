#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
exec bun "$ROOT_DIR/deploy/local-edition/bundle/verify.ts" "$@"
