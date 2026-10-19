#!/usr/bin/env bash

set -euo pipefail

repo_root="$(git rev-parse --show-toplevel 2>/dev/null || true)"
if [[ -z "${repo_root}" ]]; then
  echo "Not inside a git repo." >&2
  exit 1
fi

cd "${repo_root}"
repo_parent="$(cd "${repo_root}/.." && pwd)"

if [[ ! -f "docs/archive/operations/runtime-import-runbook.md" ]]; then
  echo "Missing docs/archive/operations/runtime-import-runbook.md" >&2
  exit 1
fi

placeholder_path="services/runtime/README.md"
runtime_local_default="${RUNTIME_LOCAL_PATH:-$repo_parent/datacore-runtime}"
runtime_remote_default="${RUNTIME_REMOTE_URL:maintainer@example.org:david3xu/datacore-runtime.git}"
runtime_imported=0

if [[ -f "services/runtime/package.json" && -d "services/runtime/src" ]]; then
  runtime_imported=1
fi

echo "Datacore Runtime import dry-run (historical)"
echo
echo "Repo root: ${repo_root}"

if [[ -n "$(git status --porcelain)" ]]; then
  echo "WARN: working tree is not clean. Import should start from a clean tree."
else
  echo "OK: working tree is clean."
fi

if [[ "${runtime_imported}" -eq 1 ]]; then
  echo "INFO: Runtime already appears imported under services/runtime."
elif [[ -f "${placeholder_path}" ]]; then
  echo "OK: runtime placeholder exists at ${placeholder_path}."
else
  echo "WARN: runtime placeholder README not found at ${placeholder_path}."
fi

if [[ "${runtime_imported}" -eq 1 ]]; then
  echo "INFO: services/runtime contains imported Runtime code."
elif [[ -d "services/runtime/src" || -d "services/runtime/contracts" ]]; then
  echo "WARN: services/runtime already looks populated. Re-check before importing."
else
  echo "OK: services/runtime does not contain imported Runtime code."
fi

if [[ -d "${runtime_local_default}/.git" ]]; then
  echo "OK: local Runtime repo found at ${runtime_local_default}."
else
  echo "WARN: local Runtime repo not found at ${runtime_local_default}."
fi

echo
echo "This helper is retained as an ops-owned historical migration aid."

if [[ "${runtime_imported}" -eq 1 ]]; then
  echo "Runtime import prep is no longer the next step for this repo."
  echo "Use the archived runbook only for audit or replay of the original import flow."
else
  echo "Recommended import source remote:"
  echo "  ${runtime_remote_default}"
  echo
  echo "Recommended sequence:"
  cat <<'EOF'
  git checkout -b runtime-import/<ref-name>
  git remote add runtime-src maintainer@example.org:david3xu/datacore-runtime.git
  git fetch runtime-src --tags
  git log --oneline --decorate runtime-src/main -n 10
  git rm -r services/runtime
  git commit -m "Remove runtime placeholder before subtree import"
  git subtree add --prefix services/runtime runtime-src main
  git log --oneline -- services/runtime | head -n 20
EOF

  echo
  echo "Reminder: do not move contracts, import Gateway/Coordinator, rename the repo, or promote support rows in the same change."
fi
