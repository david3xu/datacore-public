#!/bin/bash
set -euo pipefail

ROOT_DIR=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
PLATFORM_ROOT=$(CDPATH= cd -- "$ROOT_DIR/../.." && pwd)
COMPAT_FILE="$ROOT_DIR/compatibility/runtime-gateway.json"
ENV_FILE="$ROOT_DIR/deploy/compose/.env"
ENV_TEMPLATE="$ROOT_DIR/deploy/compose/.env.example"
COMPAT_ENV_HELPER="$ROOT_DIR/../../proofs/compatibility/env.ts"

if ! command -v bun >/dev/null 2>&1; then
  echo "Required command not found: bun" >&2
  exit 1
fi

if [ ! -f "$COMPAT_FILE" ]; then
  echo "Missing compatibility manifest: $COMPAT_FILE" >&2
  exit 1
fi

read_runtime_manifest_field() {
  local field="$1"
  bun "$COMPAT_ENV_HELPER" read-manifest-field \
    --manifest "$COMPAT_FILE" \
    --field "$field"
}

build_runtime_image() {
  local image="$1"
  local runtime_source_dir="$2"
  local monorepo_runtime_dir="$PLATFORM_ROOT/services/runtime"

  if [ "$runtime_source_dir" = "$monorepo_runtime_dir" ]; then
    docker build --no-cache -f "$monorepo_runtime_dir/Dockerfile" -t "$image" "$PLATFORM_ROOT"
    return
  fi

  docker build -t "$image" "$runtime_source_dir"
}

RUNTIME_IMAGE="${DATACORE_RUNTIME_COMPAT_IMAGE:-}"
RUNTIME_SOURCE_DIR="${DATACORE_RUNTIME_SOURCE_DIR:-}"

if [ -z "$RUNTIME_IMAGE" ]; then
  RUNTIME_IMAGE=$(read_runtime_manifest_field runtime_image || true)
fi

if [ -z "$RUNTIME_SOURCE_DIR" ] && [ -d "$ROOT_DIR/../runtime" ]; then
  RUNTIME_SOURCE_DIR="$ROOT_DIR/../runtime"
fi

if [ -n "$RUNTIME_SOURCE_DIR" ] && [ -d "$RUNTIME_SOURCE_DIR" ]; then
  RUNTIME_SOURCE_DIR=$(CDPATH= cd -- "$RUNTIME_SOURCE_DIR" && pwd)
fi

if [ -z "$RUNTIME_IMAGE" ] && [ -n "$RUNTIME_SOURCE_DIR" ]; then
  RUNTIME_IMAGE="datacore-runtime-compat:local"
  build_runtime_image "$RUNTIME_IMAGE" "$RUNTIME_SOURCE_DIR"
fi

if [ -z "$RUNTIME_IMAGE" ]; then
  echo "Set DATACORE_RUNTIME_COMPAT_IMAGE or DATACORE_RUNTIME_SOURCE_DIR, or provide runtime_image in $COMPAT_FILE." >&2
  exit 1
fi

cp "$ENV_TEMPLATE" "$ENV_FILE"
bun "$COMPAT_ENV_HELPER" update-full-platform-env \
  --env "$ENV_FILE" \
  --runtime-image "$RUNTIME_IMAGE"

cd "$ROOT_DIR"
bash "$ROOT_DIR/scripts/quickstart-proof.sh"
