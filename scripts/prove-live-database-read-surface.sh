#!/bin/bash
set -euo pipefail

ROOT_DIR=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
exec bash "$ROOT_DIR/proofs/live-database-read-surface/run.sh" "$@"
