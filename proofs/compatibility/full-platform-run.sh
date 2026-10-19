#!/bin/bash
set -euo pipefail

ROOT_DIR=$(CDPATH= cd -- "$(dirname "$0")/../.." && pwd)
COMPAT_FILE="$ROOT_DIR/compatibility/full-platform.json"
ENV_FILE="$ROOT_DIR/.env"
ENV_TEMPLATE="$ROOT_DIR/.env.example"

if ! command -v bun >/dev/null 2>&1; then
  echo "Required command not found: bun" >&2
  exit 1
fi

if [ ! -f "$COMPAT_FILE" ]; then
  echo "Missing compatibility manifest: $COMPAT_FILE" >&2
  exit 1
fi

read_manifest_field() {
  local field="$1"
  bun "$ROOT_DIR/proofs/compatibility/env.ts" read-manifest-field \
    --manifest "$COMPAT_FILE" \
    --field "$field"
}

build_runtime_image() {
  local image="$1"
  local runtime_source_dir="$2"
  if [ "$runtime_source_dir" = "$ROOT_DIR/services/runtime" ]; then
    docker build -f "$ROOT_DIR/services/runtime/Dockerfile" -t "$image" "$ROOT_DIR"
    return
  fi

  docker build -t "$image" "$runtime_source_dir"
}

RUNTIME_IMAGE="${DATACORE_RUNTIME_COMPAT_IMAGE:-}"
RUNTIME_SOURCE_DIR="${DATACORE_RUNTIME_SOURCE_DIR:-}"
if [ -n "$RUNTIME_SOURCE_DIR" ] && [ "${RUNTIME_SOURCE_DIR#/}" = "$RUNTIME_SOURCE_DIR" ] && [ -d "$ROOT_DIR/$RUNTIME_SOURCE_DIR" ]; then
  RUNTIME_SOURCE_DIR="$ROOT_DIR/$RUNTIME_SOURCE_DIR"
fi

if [ -z "$RUNTIME_IMAGE" ] && [ -n "$RUNTIME_SOURCE_DIR" ]; then
  if [ ! -d "$RUNTIME_SOURCE_DIR" ]; then
    echo "Runtime source directory not found: $RUNTIME_SOURCE_DIR" >&2
    exit 1
  fi
  RUNTIME_IMAGE="${DATACORE_RUNTIME_SOURCE_IMAGE:?DATACORE_RUNTIME_SOURCE_IMAGE is required when DATACORE_RUNTIME_SOURCE_DIR is set.}"
  build_runtime_image "$RUNTIME_IMAGE" "$RUNTIME_SOURCE_DIR"
fi

if [ -z "$RUNTIME_IMAGE" ]; then
  RUNTIME_IMAGE=$(read_manifest_field runtime_image || true)
fi

if [ -z "$RUNTIME_IMAGE" ]; then
  echo "Set DATACORE_RUNTIME_COMPAT_IMAGE or DATACORE_RUNTIME_SOURCE_DIR, or provide runtime_image in $COMPAT_FILE." >&2
  exit 1
fi

cp "$ENV_TEMPLATE" "$ENV_FILE"
bun "$ROOT_DIR/proofs/compatibility/env.ts" update-full-platform-env \
  --env "$ENV_FILE" \
  --runtime-image "$RUNTIME_IMAGE" \
  --coordinator-build-context "${DATACORE_COORDINATOR_BUILD_CONTEXT:?DATACORE_COORDINATOR_BUILD_CONTEXT is required.}" \
  --gateway-build-context "${DATACORE_GATEWAY_BUILD_CONTEXT:?DATACORE_GATEWAY_BUILD_CONTEXT is required.}"

cd "$ROOT_DIR"
# Compatibility testing runs a candidate runtime image through the same
# local docker-compose topology full-platform validates locally -- there is
# no hosted variant of "does this image work in the stack".
bash "$ROOT_DIR/proofs/full-platform/run.sh" --target local
