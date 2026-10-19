#!/bin/sh
set -eu

need_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "Missing required command: $1" >&2
    exit 1
  fi
}

need_cmd docker
need_cmd openssl

COMPOSE_IMAGE="docker/compose-bin@sha256:6d7c88928df9682427c7d5d0107be041e499c0f5a46760b2330274d1173faa48"

compose() {
  if docker compose version >/dev/null 2>&1; then
    docker compose "$@"
    return
  fi

  if command -v docker-compose >/dev/null 2>&1; then
    docker-compose "$@"
    return
  fi

  docker run --rm \
    --entrypoint /docker-compose \
    -v /var/run/docker.sock:/var/run/docker.sock \
    -v "$PWD":/workspace \
    -w /workspace \
    "$COMPOSE_IMAGE" "$@"
}

if [ -f .env ]; then
  echo ".env already exists. Refusing to overwrite it." >&2
  exit 1
fi

runtime_version="$(
  grep -m 1 '"version"' package.json | sed -E 's/.*"version":[[:space:]]*"([^"]+)".*/\1/'
)"
if [ -z "$runtime_version" ]; then
  echo "Failed to read runtime version from package.json." >&2
  exit 1
fi

api_key="$(openssl rand -hex 32)"
enc_key="$(openssl rand -hex 32)"
pg_password="$(openssl rand -hex 32)"

image_repository="${DATACORE_IMAGE_REPOSITORY:-datacore}"

cat > .env <<EOF
DATACORE_HTTP_PORT=43123
DATACORE_IMAGE=${image_repository}:${runtime_version}
DATACORE_HTTP_API_KEY=${api_key}
DATACORE_ENCRYPTION_KEY=${enc_key}
POSTGRES_PASSWORD=${pg_password}
DATACORE_DATABASE_URL=postgres://datacore:${pg_password}@postgres:5432/datacore
DATACORE_STORAGE_BACKEND=postgres
DATACORE_SEARCH_BACKEND=postgres
DATACORE_DATA_DIR=/var/lib/datacore
DATACORE_LOG_FILE=/var/lib/datacore/datacore.log
ANTHROPIC_API_KEY=
OPENAI_API_KEY=
AZURE_OPENAI_ENDPOINT=
AZURE_OPENAI_KEY=
AZURE_OPENAI_API_VERSION=2024-02-01
EOF

if [ ! -f docker-compose.yml ]; then
  cp deploy/compose/docker-compose.example.yml docker-compose.yml
fi

echo "Starting Datacore..."
compose up -d

echo
echo "Datacore is starting."
echo "Health check:"
echo "  curl http://localhost:43123/health"
echo
echo "Optional model-provider credentials can be added to .env later."
