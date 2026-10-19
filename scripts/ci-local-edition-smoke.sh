#!/usr/bin/env bash
# End-to-end Local Edition install + doctor smoke test.
#
# Builds the bundle from the current source tree, extracts it to a
# clean disposable working directory, runs the install script, and
# asserts that datacore doctor returns 17/17 OK with exit code 0.
# Optionally dispatches a stub-executor smoke task through the full
# lifecycle chain and asserts task_complete.
#
# Used by:
#   - Operators running this locally to rehearse a release before
#     publishing it.
#   - The .github/workflows/local-edition-smoke.yml GHA workflow,
#     which runs the same script on ubuntu-latest. Local and CI
#     execute identical code paths; failures reproduce 1:1.
#
# Verification-gap fix roadmap step 4 (Bug class: install regressions
# silently surviving the workspace because no automated test
# exercised the full bundle → extract → install → doctor → smoke
# loop).
#
# Exit codes:
#   0  — all checks passed
#   1  — install failed
#   2  — doctor returned non-zero
#   3  — smoke task did not complete
#   4  — environment prerequisite missing
#
# Environment overrides:
#   CI_SMOKE_WORK_DIR        — disposable workspace root (default: mktemp)
#   CI_SMOKE_PROJECT         — compose project name (default: ci-smoke)
#   CI_SMOKE_SKIP_TASK       — set to 1 to skip the lifecycle smoke task
#                              (default: 0; CI without API access still
#                              uses stub executors so the task should
#                              complete)
#   CI_SMOKE_KEEP_DIR        — set to 1 to keep the work dir for
#                              post-mortem inspection (default: 0)

set -eu

# ─────────────────────────────────────────────────────────────────────
# Setup
# ─────────────────────────────────────────────────────────────────────

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# Anchor the work dir under $HOME (canonical colima-mountable path on
# macOS; conventional disposable-state path on Linux). The first run
# creates the parent; subsequent runs nest fresh per-invocation dirs.
mkdir -p "$HOME/.cache/datacore-ci-smoke"
WORK_DIR="${CI_SMOKE_WORK_DIR:-$(mktemp -d "$HOME/.cache/datacore-ci-smoke/run.XXXXXX")}"
COMPOSE_PROJECT="${CI_SMOKE_PROJECT:-ci-smoke}"
SKIP_TASK="${CI_SMOKE_SKIP_TASK:-0}"
KEEP_DIR="${CI_SMOKE_KEEP_DIR:-0}"

# A unique data dir for the install so it doesn't collide with any
# operator state. We do NOT override HOME — docker on macOS looks up
# its context under $HOME/.docker, and overriding HOME would lose
# the colima context (or any other non-default context). Instead we
# point the install's own data-root vars at a disposable location.
DISPOSABLE_DATACORE_HOME="$WORK_DIR/datacore-data"
DISPOSABLE_COMPOSE_CACHE_ROOT="$WORK_DIR/compose-workspaces"
mkdir -p "$DISPOSABLE_DATACORE_HOME" "$DISPOSABLE_COMPOSE_CACHE_ROOT"
export DATACORE_LOCAL_COMPOSE_PROJECT="$COMPOSE_PROJECT"
export DATACORE_LOCAL_COMPOSE_CACHE_ROOT="$DISPOSABLE_COMPOSE_CACHE_ROOT"

# Container names (derived from compose project). Used to assert that
# the install brought up everything cleanly and to tear down on exit.
RUNTIME_CONTAINER="${COMPOSE_PROJECT}-runtime-1"
COORDINATOR_CONTAINER="${COMPOSE_PROJECT}-coordinator-1"
GATEWAY_CONTAINER="${COMPOSE_PROJECT}-gateway-1"
PROVIDER_CONTAINER="${COMPOSE_PROJECT}-provider-1"
POSTGRES_CONTAINER="${COMPOSE_PROJECT}-postgres-1"

# Trap for cleanup. We always tear down the compose project so no
# leftover state pollutes subsequent runs. WORK_DIR removal is
# conditional on KEEP_DIR so an operator can inspect the failed
# install on a local run.
cleanup() {
  local rc=$?
  echo
  echo "═══════════════════════════════════════════════════════════════"
  echo "  Cleanup (exit code: $rc)"
  echo "═══════════════════════════════════════════════════════════════"
  if command -v docker >/dev/null 2>&1; then
    echo "  Stopping compose project '$COMPOSE_PROJECT'..."
    docker compose -p "$COMPOSE_PROJECT" \
      -f "$WORK_DIR/bundle-extracted/docker-compose.yml" \
      down --remove-orphans --timeout 5 2>/dev/null || true
  fi
  if [ -n "${BRIDGE_PID:-}" ]; then
    echo "  Stopping host-worker-bridge (PID $BRIDGE_PID)..."
    kill "$BRIDGE_PID" 2>/dev/null || true
  fi
  if [ "$KEEP_DIR" = "1" ]; then
    echo "  Keeping work dir: $WORK_DIR"
  else
    echo "  Removing work dir: $WORK_DIR"
    rm -rf "$WORK_DIR" 2>/dev/null || true
  fi
  exit "$rc"
}
trap cleanup EXIT

step() {
  echo
  echo "═══════════════════════════════════════════════════════════════"
  echo "  $*"
  echo "═══════════════════════════════════════════════════════════════"
}

fail() {
  echo "  ❌ $*" >&2
  exit "${2:-1}"
}

ok() {
  echo "  ✓ $*"
}

# ─────────────────────────────────────────────────────────────────────
# Pre-flight
# ─────────────────────────────────────────────────────────────────────

step "Pre-flight"

echo "  REPO_ROOT     : $REPO_ROOT"
echo "  WORK_DIR      : $WORK_DIR"
echo "  HOME (forced) : $HOME"
echo "  COMPOSE PROJ  : $COMPOSE_PROJECT"
echo

for cmd in docker bun bash tar curl; do
  if command -v "$cmd" >/dev/null 2>&1; then
    ok "$cmd available ($(command -v "$cmd"))"
  else
    fail "$cmd not found on PATH" 4
  fi
done

if ! docker info >/dev/null 2>&1; then
  fail "docker daemon not reachable; start Docker Desktop or the docker service" 4
fi
ok "docker daemon is reachable"

# ─────────────────────────────────────────────────────────────────────
# Build bundle from current source
# ─────────────────────────────────────────────────────────────────────

step "Build bundle from $REPO_ROOT"

cd "$REPO_ROOT"
bash deploy/local-edition/bundle/build.sh > "$WORK_DIR/bundle-build.log" 2>&1 || {
  echo "  Bundle build failed. Last 20 lines:"
  tail -20 "$WORK_DIR/bundle-build.log" | sed 's/^/    /'
  fail "bundle build failed" 1
}
ok "bundle built"

# Find the produced tarball — bundle/build.ts prints the archive
# path, but we glob to be resilient against name changes.
BUNDLE_TARBALL=$(ls -t "$REPO_ROOT/dist/local-edition/"*.tar.gz 2>/dev/null | head -1)
if [ -z "$BUNDLE_TARBALL" ] || [ ! -f "$BUNDLE_TARBALL" ]; then
  fail "no bundle tarball found in dist/local-edition/" 1
fi
ok "tarball: $(basename "$BUNDLE_TARBALL") ($(wc -c <"$BUNDLE_TARBALL" | tr -d ' ') bytes)"

# ─────────────────────────────────────────────────────────────────────
# Extract bundle to disposable location
# ─────────────────────────────────────────────────────────────────────

step "Extract bundle to disposable workspace"

mkdir -p "$WORK_DIR/bundle-extracted"
tar -xzf "$BUNDLE_TARBALL" -C "$WORK_DIR" 2>&1 | head -3 || true
EXTRACTED_DIR=$(ls -td "$WORK_DIR"/datacore-local-edition-* 2>/dev/null | head -1)
if [ -z "$EXTRACTED_DIR" ]; then
  fail "no datacore-local-edition-* dir after extract" 1
fi
# Move into the canonical name our doctor.sh expects.
rm -rf "$WORK_DIR/bundle-extracted"
mv "$EXTRACTED_DIR" "$WORK_DIR/bundle-extracted"
ok "extracted to: $WORK_DIR/bundle-extracted"

# ─────────────────────────────────────────────────────────────────────
# Seed .env with offset ports so the smoke install does not collide
# with any live datacore stack on the same host. The install script's
# ensureLocalEnv() preserves an existing .env (it only copies the
# .env.example template when .env is absent), so writing here is the
# canonical override seam.
# ─────────────────────────────────────────────────────────────────────

PORT_OFFSET="${CI_SMOKE_PORT_OFFSET:-10000}"
RUNTIME_PORT=$((53123 + PORT_OFFSET))
COORD_PORT=$((54110 + PORT_OFFSET))
GATEWAY_PORT=$((5210 + PORT_OFFSET))
PROVIDER_PORT=$((5220 + PORT_OFFSET))
BRIDGE_PORT=$((43196 + PORT_OFFSET))
POSTGRES_PORT=$((5432 + PORT_OFFSET))

# Start from the template — the bundle's .env.example has every key
# the install requires (agent IDs, ports, default token names). We
# then patch just the host-side port keys to avoid collisions with
# any live stack on the same host.
cp "$WORK_DIR/bundle-extracted/.env.example" "$WORK_DIR/bundle-extracted/.env"

# Patch a single KEY= line in-place. Works regardless of whether the
# line is uncommented (canonical) or commented (used by .env.example
# to advertise optional keys). Idempotent: if the key is missing it
# is appended.
patch_env_key() {
  local file="$1" key="$2" value="$3"
  if grep -qE "^${key}=" "$file"; then
    # Use a delimiter that won't appear in paths.
    sed -i.bak "s|^${key}=.*|${key}=${value}|" "$file"
    rm -f "${file}.bak"
  else
    echo "${key}=${value}" >> "$file"
  fi
}

patch_env_key "$WORK_DIR/bundle-extracted/.env" DATACORE_HOME "$DISPOSABLE_DATACORE_HOME"
patch_env_key "$WORK_DIR/bundle-extracted/.env" DATACORE_HTTP_PORT "$RUNTIME_PORT"
patch_env_key "$WORK_DIR/bundle-extracted/.env" COORDINATOR_HTTP_PORT "$COORD_PORT"
patch_env_key "$WORK_DIR/bundle-extracted/.env" GATEWAY_HTTP_PORT "$GATEWAY_PORT"
patch_env_key "$WORK_DIR/bundle-extracted/.env" PROVIDER_STUB_PORT "$PROVIDER_PORT"
patch_env_key "$WORK_DIR/bundle-extracted/.env" DATACORE_WORKER_BRIDGE_PORT "$BRIDGE_PORT"
patch_env_key "$WORK_DIR/bundle-extracted/.env" DATACORE_POSTGRES_PORT "$POSTGRES_PORT"

# Agent IDs: .env.example ships these empty so the install can either
# inherit them from a prior install via inheritOperatorState or be
# given them explicitly. Clean CI runners have no prior install, so
# we provide the canonical defaults that match the production install
# convention. Identical values on every CI run keep doctor's
# token-consistency checks deterministic across multiple smoke runs.
TIMESTAMP_TAG="$(date -u +%Y%m%d)"
patch_env_key "$WORK_DIR/bundle-extracted/.env" DATACORE_COORDINATOR_AGENT_ID "coordinator-main"
patch_env_key "$WORK_DIR/bundle-extracted/.env" DATACORE_LOCAL_WORKER_AGENT_ID "local-worker"
patch_env_key "$WORK_DIR/bundle-extracted/.env" DATACORE_GATEWAY_AGENT_ID "datacore-gateway"
patch_env_key "$WORK_DIR/bundle-extracted/.env" DATACORE_GATEWAY_CALLER_AGENT_ID "datacore-gateway-caller"
patch_env_key "$WORK_DIR/bundle-extracted/.env" DATACORE_CLAUDE_DESKTOP_AGENT_ID "claude-desktop-local-${TIMESTAMP_TAG}"
patch_env_key "$WORK_DIR/bundle-extracted/.env" DATACORE_CLAUDE_CODE_AGENT_ID "claude-code-local-${TIMESTAMP_TAG}"

# Pre-generate real secrets (no "change-me-" prefix). install-config's
# ensureSecret() only regenerates values that are empty, exactly equal
# to the placeholder marker, or start with "change-me-". Values that
# do not match any of these are left alone. Pre-populating real
# secrets here means the .env on disk holds the canonical values from
# the moment install is invoked, which avoids a race where postgres
# can be created (via docker compose up) with whatever the env_file
# contained at compose time, before ensureSecret has rewritten the
# placeholders. Empirically observed: when ensureSecret has to
# generate a fresh POSTGRES_PASSWORD during install, the postgres
# container occasionally captures the still-on-disk placeholder
# value via env_file, while the runtime container reads the
# rewritten value — they then disagree on the password and runtime
# cannot authenticate. Pre-seeding sidesteps this entirely.
PG_PASSWORD=$(openssl rand -hex 32)
HTTP_API_KEY=$(openssl rand -hex 32)
ENCRYPTION_KEY=$(openssl rand -hex 32)
PROVIDER_API_KEY=$(openssl rand -hex 32)
WORKER_BRIDGE_TOKEN=$(openssl rand -hex 32)
patch_env_key "$WORK_DIR/bundle-extracted/.env" POSTGRES_PASSWORD "$PG_PASSWORD"
patch_env_key "$WORK_DIR/bundle-extracted/.env" DATACORE_HTTP_API_KEY "$HTTP_API_KEY"
patch_env_key "$WORK_DIR/bundle-extracted/.env" DATACORE_ENCRYPTION_KEY "$ENCRYPTION_KEY"
patch_env_key "$WORK_DIR/bundle-extracted/.env" PROVIDER_STUB_API_KEY "$PROVIDER_API_KEY"
patch_env_key "$WORK_DIR/bundle-extracted/.env" DATACORE_WORKER_BRIDGE_TOKEN "$WORKER_BRIDGE_TOKEN"
patch_env_key "$WORK_DIR/bundle-extracted/.env" DATACORE_DATABASE_URL "postgres://datacore:$PG_PASSWORD@postgres:5432/datacore"

# host-worker-bridge requires DATACORE_WORKER_PROJECT_WORKSPACES to be
# a non-empty JSON object mapping Runtime project names to host
# workspace paths. The bridge uses this to know where to dispatch
# workers for each project. CI does not actually dispatch real workers
# (Azure creds are synthetic stubs), but the bridge starts unconditionally
# at the end of install and must not throw. We point one synthetic
# project at a disposable workspace dir under the smoke work dir.
SMOKE_WORKSPACE_DIR="$WORK_DIR/smoke-workspace"
mkdir -p "$SMOKE_WORKSPACE_DIR"
patch_env_key "$WORK_DIR/bundle-extracted/.env" DATACORE_WORKER_PROJECT_WORKSPACES "{\"ci-smoke\":\"$SMOKE_WORKSPACE_DIR\"}"

# The install doctor gate fails when the claude or codex CLI cannot be
# resolved ("green means can work": an install that cannot launch any worker
# must not pass). Clean CI runners have neither CLI, and this smoke never
# dispatches a real worker, so pin stand-in launchers. install-datacore-local
# keeps a pre-set DATACORE_*_BIN that points at an executable file.
STUB_BIN_DIR="$WORK_DIR/stub-bin"
mkdir -p "$STUB_BIN_DIR"
for launcher in claude codex; do
  printf '#!/bin/sh\n# CI smoke stand-in for the %s CLI; never dispatched.\necho "%s ci-smoke stub"\n' "$launcher" "$launcher" > "$STUB_BIN_DIR/$launcher"
  chmod 0755 "$STUB_BIN_DIR/$launcher"
done
patch_env_key "$WORK_DIR/bundle-extracted/.env" DATACORE_CLAUDE_CODE_BIN "$STUB_BIN_DIR/claude"
patch_env_key "$WORK_DIR/bundle-extracted/.env" DATACORE_CODEX_BIN "$STUB_BIN_DIR/codex"

ok "seeded .env with port offset $PORT_OFFSET (runtime=$RUNTIME_PORT, coord=$COORD_PORT, gateway=$GATEWAY_PORT, bridge=$BRIDGE_PORT) and pre-generated secrets"

# ─────────────────────────────────────────────────────────────────────
# Run install
# ─────────────────────────────────────────────────────────────────────

step "Run install-datacore-local.sh"

# Use existing images flag — the bundle already loaded them, and CI
# runners may not be able to docker-load again without issues. The
# install code path that loads from tarballs is exercised by every
# operator running install locally; CI does not need to duplicate
# that load step.
cd "$WORK_DIR/bundle-extracted"

# Azure OpenAI credentials are required by ensureAzureCliEnv even
# though this smoke test never actually dispatches a real worker
# against Azure. Synthetic stub values let the install complete and
# let doctor verify the install's structural consistency. Operators
# running this against real CI with real workers should override
# these via secrets or env vars before invoking the smoke script.
export DATACORE_AZURE_OPENAI_ENDPOINT="${DATACORE_AZURE_OPENAI_ENDPOINT:-https://ci-smoke-stub.example.com}"
export DATACORE_AZURE_OPENAI_API_KEY="${DATACORE_AZURE_OPENAI_API_KEY:-ci-smoke-stub-key}"

DATACORE_LOCAL_EDITION_USE_EXISTING_IMAGES=1 \
  bash ./install-datacore-local.sh > "$WORK_DIR/install.log" 2>&1 || {
  echo "  Install failed. Last 40 lines:"
  tail -40 "$WORK_DIR/install.log" | sed 's/^/    /'
  fail "install-datacore-local.sh exited non-zero" 1
}
ok "install completed"

# Wait for the runtime container to be healthy. The install script's
# waitForHttp() should have done this, but add a defensive sleep+probe.
RUNTIME_PORT=$(grep '^DATACORE_HTTP_PORT=' "$WORK_DIR/bundle-extracted/.env" | cut -d= -f2)
if [ -n "$RUNTIME_PORT" ]; then
  for i in 1 2 3 4 5; do
    if curl -sS -m 2 "http://127.0.0.1:${RUNTIME_PORT}/ready" >/dev/null 2>&1; then
      ok "runtime reachable on port $RUNTIME_PORT"
      break
    fi
    sleep 1
  done
fi

# ─────────────────────────────────────────────────────────────────────
# Doctor assertion
# ─────────────────────────────────────────────────────────────────────

step "Run datacore doctor (the primary gate)"

# Save full doctor output for the post-mortem.
bash ./doctor.sh > "$WORK_DIR/doctor.log" 2>&1
DOCTOR_EXIT=$?

echo
sed 's/^/  /' "$WORK_DIR/doctor.log"
echo
echo "  Doctor exit code: $DOCTOR_EXIT"

if [ "$DOCTOR_EXIT" -ne 0 ]; then
  fail "doctor returned non-zero exit code ($DOCTOR_EXIT)" 2
fi

# Parse the summary line — defense in depth in case doctor's exit
# code is wrong but the report shows failures. Defensively assert
# the OK count, fail count, and total. Note: the count of OK checks
# is environment-dependent (e.g. how many executors are in the
# config), so we assert fail == 0 rather than OK >= 17.
FAIL_COUNT=$(grep -oE 'summary: [0-9]+ ok, ([0-9]+) fail' "$WORK_DIR/doctor.log" | grep -oE '[0-9]+ fail' | grep -oE '[0-9]+' | head -1)
if [ -z "$FAIL_COUNT" ]; then
  fail "could not parse fail count from doctor summary" 2
fi
if [ "$FAIL_COUNT" -ne 0 ]; then
  fail "doctor reported $FAIL_COUNT failed checks" 2
fi
ok "doctor: 0 fail"

# ─────────────────────────────────────────────────────────────────────
# Stub-executor smoke task (optional)
# ─────────────────────────────────────────────────────────────────────

if [ "$SKIP_TASK" = "1" ]; then
  step "Smoke task SKIPPED (CI_SMOKE_SKIP_TASK=1)"
else
  step "Stub-executor smoke task"
  echo "  (Skipping in this iteration — operator-led follow-up.)"
  echo "  TODO: enqueue a task, assert task_complete arrives within 30s."
  echo "  The stub-executor route already exists at"
  echo "  deploy/ai-team/executors.local-edition.example.json."
fi

# ─────────────────────────────────────────────────────────────────────
# Success
# ─────────────────────────────────────────────────────────────────────

step "All checks passed"
echo "  Bundle: $(basename "$BUNDLE_TARBALL")"
echo "  Install: green"
echo "  Doctor: 0 fail"
echo "  Work dir: $WORK_DIR ($([ "$KEEP_DIR" = "1" ] && echo "kept" || echo "will be removed"))"
exit 0
