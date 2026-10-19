#!/bin/bash
# Shared Local Edition LaunchAgent setup and cleanup mechanics. Install helpers
# use the caller's BUNDLE_DIR and set BUN_BIN, BUN_BIN_DIR, and LOG_DIR.

launchd_prepare_install() {
  local bundle_dir="$1"
  local required_path="$2"
  if [ -z "$bundle_dir" ]; then
    echo "Error: DATACORE_LAUNCHD_BUNDLE_DIR is required (absolute path to install)." >&2
    echo "       No hardcoded default per SSOT rule." >&2
    echo "       Example: export DATACORE_LAUNCHD_BUNDLE_DIR=\$HOME/Applications/datacore-local/current" >&2
    return 1
  fi
  if [ ! -d "$bundle_dir" ]; then
    echo "Error: bundle directory does not exist: $bundle_dir" >&2
    return 1
  fi
  if [ ! -f "$bundle_dir/$required_path" ]; then
    echo "Error: $bundle_dir/$required_path not found." >&2
    echo "       Is DATACORE_LAUNCHD_BUNDLE_DIR pointing at a current Local Edition install?" >&2
    return 1
  fi

  BUN_BIN="${DATACORE_LAUNCHD_BUN_BIN:-$(command -v bun || true)}"
  if [ -z "$BUN_BIN" ] || [ ! -x "$BUN_BIN" ]; then
    echo "Error: bun not found. Set DATACORE_LAUNCHD_BUN_BIN to an absolute path or install bun." >&2
    return 1
  fi
  BUN_BIN_DIR="$(dirname "$BUN_BIN")"
  LOG_DIR="${DATACORE_LAUNCHD_LOG_DIR:-$HOME/.datacore-local/logs}"
  mkdir -p "$LOG_DIR"
}

launchd_render_plist() {
  local template="$1"
  local plist_dest="$2"
  if [ ! -f "$template" ]; then
    echo "Error: plist template not found at $template" >&2
    return 1
  fi
  mkdir -p "$(dirname "$plist_dest")"
  sed \
    -e "s|{{BUNDLE_DIR}}|$BUNDLE_DIR|g" \
    -e "s|{{BUN_BIN}}|$BUN_BIN|g" \
    -e "s|{{BUN_BIN_DIR}}|$BUN_BIN_DIR|g" \
    -e "s|{{HOME_DIR}}|$HOME|g" \
    -e "s|{{LOG_DIR}}|$LOG_DIR|g" \
    "$template" > "$plist_dest"

  if grep -q "{{" "$plist_dest"; then
    echo "Error: unresolved placeholders in $plist_dest:" >&2
    grep "{{" "$plist_dest" >&2
    return 1
  fi
}

launchd_wait_for_health() {
  local url="$1"
  local service_name="$2"
  local error_log="$3"
  for i in $(seq 1 30); do
    if curl -sf "$url" >/dev/null 2>&1; then return 0; fi
    sleep 1
  done

  echo "Error: $service_name did not become healthy within 30s." >&2
  echo "       Inspect $error_log for details." >&2
  return 1
}

launchd_unload_existing() {
  local label="$1"
  local plist_dest="$2"
  echo "[launchd] checking for prior load of $label..."
  if launchctl list 2>/dev/null | grep -Fq "$label"; then
    echo "[launchd] unloading prior instance..."
    launchctl unload "$plist_dest" 2>/dev/null || true
  fi
}

launchd_stop_processes() {
  local pattern="$1"
  local process_name="$2"
  local force_kill="$3"
  local action="$4"
  local processes
  processes="$(pgrep -f "$pattern" 2>/dev/null || true)"
  if [ -z "$processes" ]; then return 0; fi

  echo "[launchd] terminating $action $process_name processes: $processes"
  printf '%s\n' "$processes" | xargs -r kill -TERM 2>/dev/null || true
  sleep 2
  if [ "$force_kill" = "true" ]; then
    processes="$(pgrep -f "$pattern" 2>/dev/null || true)"
    if [ -n "$processes" ]; then
      echo "[launchd] force-killing stragglers: $processes"
      printf '%s\n' "$processes" | xargs -r kill -9 2>/dev/null || true
    fi
  fi
}

launchd_uninstall_agent() {
  local label="$1"
  local plist_dest="$2"
  local process_pattern="$3"
  local process_name="$4"
  local force_kill="$5"
  local completion_note="$6"

  launchd_unload_existing "$label" "$plist_dest"
  launchd_stop_processes "$process_pattern" "$process_name" "$force_kill" "remaining"
  if [ -f "$plist_dest" ]; then
    echo "[uninstall-launchd] removing plist at $plist_dest..."
    rm -f "$plist_dest"
  fi

  if launchctl list 2>/dev/null | grep -Fq "$label"; then
    echo "Error: $label still listed by launchctl after unload." >&2
    return 1
  fi
  if pgrep -f "$process_pattern" >/dev/null 2>&1; then
    echo "Warning: $process_name process still running. May need manual cleanup." >&2
  fi

  echo "[uninstall-launchd] ✓ $label uninstalled"
  if [ -n "$completion_note" ]; then printf '%s\n' "$completion_note"; fi
}
