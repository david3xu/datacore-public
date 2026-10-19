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

if [ ! -f .env ]; then
  cp .env.example .env
fi

replace_placeholder() {
  key="$1"
  placeholder="$2"
  value="$3"
  tmp_file=".env.tmp.$$"
  sed "s#^${key}=${placeholder}\$#${key}=${value}#g" .env > "$tmp_file"
  mv "$tmp_file" .env
}

api_key="$(openssl rand -hex 32)"
enc_key="$(openssl rand -hex 32)"
pg_password="$(openssl rand -hex 32)"

replace_placeholder "DATACORE_HTTP_API_KEY" "change-me-generate-a-secret" "$api_key"
replace_placeholder "DATACORE_ENCRYPTION_KEY" "change-me-generate-a-secret" "$enc_key"
replace_placeholder "POSTGRES_PASSWORD" "change-me-generate-a-password" "$pg_password"

tmp_file=".env.tmp.$$"
sed "s#change-me-generate-a-password@postgres:5432/datacore#${pg_password}@postgres:5432/datacore#g" .env > "$tmp_file"
mv "$tmp_file" .env

echo "Starting Datacore..."
compose up -d

echo
echo "Datacore is starting."
echo "Health check:"
echo "  curl http://localhost:43123/health"
echo
echo "Your generated credentials are stored in .env."
echo "Keep that file private."
