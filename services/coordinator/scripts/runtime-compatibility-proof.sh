#!/bin/sh
set -eu

ROOT_DIR=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
COMPAT_FILE="$ROOT_DIR/compatibility/runtime-coordinator.json"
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

build_runtime_image() {
  image="$1"
  runtime_source_dir="$2"

  if [ "${runtime_source_dir#/}" = "$runtime_source_dir" ]; then
    runtime_source_dir="$ROOT_DIR/../../$runtime_source_dir"
  fi

  if [ ! -d "$runtime_source_dir" ]; then
    echo "Runtime source directory not found: $runtime_source_dir" >&2
    exit 1
  fi

  docker build -f "$runtime_source_dir/Dockerfile" -t "$image" "$ROOT_DIR/../.."
}

RUNTIME_IMAGE="${DATACORE_RUNTIME_COMPAT_IMAGE:-}"
RUNTIME_SOURCE_DIR="${DATACORE_RUNTIME_SOURCE_DIR:-}"
PROOF_PROJECT="${DATACORE_PROOF_PROJECT:-}"
if [ -z "$PROOF_PROJECT" ]; then
  echo "DATACORE_PROOF_PROJECT is required; choose an explicit compatibility proof project." >&2
  exit 1
fi
if [ -n "$RUNTIME_SOURCE_DIR" ]; then
  RUNTIME_IMAGE="${RUNTIME_IMAGE:-datacore-runtime-coordinator-compat:local}"
  build_runtime_image "$RUNTIME_IMAGE" "$RUNTIME_SOURCE_DIR"
elif [ -z "$RUNTIME_IMAGE" ]; then
  # Prefer runtime_image from manifest (released tuple); fall back to building
  # from in-tree services/runtime when manifest declares runtime_ref (monorepo-local).
  if MANIFEST_IMAGE=$(bun "$COMPAT_ENV_HELPER" read-manifest-field \
    --manifest "$COMPAT_FILE" --field runtime_image 2>/dev/null); then
    RUNTIME_IMAGE="$MANIFEST_IMAGE"
  else
    RUNTIME_IMAGE="datacore-runtime-coordinator-compat:local"
    build_runtime_image "$RUNTIME_IMAGE" "services/runtime"
  fi
fi

cp "$ENV_TEMPLATE" "$ENV_FILE"
bun "$COMPAT_ENV_HELPER" update-full-platform-env \
  --env "$ENV_FILE" \
  --runtime-image "$RUNTIME_IMAGE" \
  --coordinator-build-context "." \
  --gateway-build-context "."
if grep -q '^DATACORE_COORDINATOR_PROJECT_SCOPE=' "$ENV_FILE"; then
  sed -i.bak "s|^DATACORE_COORDINATOR_PROJECT_SCOPE=.*|DATACORE_COORDINATOR_PROJECT_SCOPE=$PROOF_PROJECT|" "$ENV_FILE"
  rm -f "$ENV_FILE.bak"
else
  printf 'DATACORE_COORDINATOR_PROJECT_SCOPE=%s\n' "$PROOF_PROJECT" >>"$ENV_FILE"
fi

cd "$ROOT_DIR"
# The image under test is chosen above and already written into $ENV_FILE as
# DATACORE_RUNTIME_IMAGE. Hand off without DATACORE_RUNTIME_SOURCE_DIR: with it
# still exported, bootstrap-coordinator.sh would try to rebuild from source and
# stop at "DATACORE_RUNTIME_SOURCE_IMAGE is required when
# DATACORE_RUNTIME_SOURCE_DIR is set", instead of proving the chosen image.
env -u DATACORE_RUNTIME_SOURCE_DIR DATACORE_PROOF_PROJECT="$PROOF_PROJECT" bash "$ROOT_DIR/scripts/quickstart-proof.sh"
