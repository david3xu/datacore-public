#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT_DIR"

if [[ -z "${DATACORE_TEST_DATABASE_URL:-}" ]]; then
  echo "DATACORE_TEST_DATABASE_URL is required for memory proof coverage." >&2
  exit 1
fi

echo "proof: helper, worker, and support-bundle privacy tests"
bun test \
  packages/memory-tools/tests/capture-memory-observation.test.ts \
  packages/memory-tools/tests/compress-memory-observations.test.ts \
  packages/memory-tools/tests/memory-compression-worker.test.ts
bun test packages/operator-diagnostics/tests
bun test deploy/local-edition/support/update-worker-presence.test.ts

echo "proof: runtime-client memory policy surface"
bun test packages/runtime-client/tests/client.test.ts

echo "proof: runtime candidate, projection fallback, retrieval, and warm-start"
(
  cd services/runtime
  bun test \
    tests/platform/memory-search.test.ts \
    tests/e2e/search.e2e.test.ts \
    tests/e2e/memory-compression.e2e.test.ts
)

echo "proof: coordinator scheduler and worker-routed compression task"
(
  cd services/coordinator
  bun test \
    tests/integration/memory-compression-scheduler.integration.test.ts \
    tests/integration/cli-executor.integration.test.ts \
    tests/integration/coordinator-e2e.integration.test.ts
)
