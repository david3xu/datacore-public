#!/bin/sh
set -eu

if [ $# -lt 1 ]; then
  echo "Usage: log-legacy-fallback.sh <detail> [source] [path]" >&2
  exit 1
fi

ROOT_DIR=$(CDPATH= cd -- "$(dirname "$0")/../../.." && pwd)
DETAIL=$1
SOURCE=${2:-operator}
TARGET_PATH=${3:-${DATACORE_CUTOVER_FALLBACK_LOG:-}}

if [ -z "$TARGET_PATH" ]; then
  echo "Path is required either as the third argument or DATACORE_CUTOVER_FALLBACK_LOG." >&2
  exit 1
fi

TARGET_DIR=$(dirname "$TARGET_PATH")
mkdir -p "$TARGET_DIR"

OCCURRED_AT=$(date -u +"%Y-%m-%dT%H:%M:%SZ")

export DETAIL SOURCE TARGET_PATH OCCURRED_AT
cd "$ROOT_DIR"
bun -e 'const mod = await import("@datacore/operator-diagnostics/legacy-fallback-log"); mod.appendFallbackRecord({ detail: process.env.DETAIL ?? "", fallbackLog: process.env.TARGET_PATH ?? "", occurredAt: process.env.OCCURRED_AT ?? "", source: process.env.SOURCE ?? "" });'

printf 'Logged fallback incident to %s at %s\n' "$TARGET_PATH" "$OCCURRED_AT"
