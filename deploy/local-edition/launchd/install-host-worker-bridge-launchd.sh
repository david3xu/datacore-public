#!/bin/bash
# Install the Local Edition host-worker-bridge LaunchAgent.
# Requires DATACORE_LAUNCHD_BUNDLE_DIR and DATACORE_WORKER_BRIDGE_PORT in the
# bundle env; optional Bun and log paths use the same derivations as its peer.
# Run with: DATACORE_LAUNCHD_BUNDLE_DIR=<bundle> deploy/local-edition/launchd/install-host-worker-bridge-launchd.sh
# Health check: http://127.0.0.1:$DATACORE_WORKER_BRIDGE_PORT/health

set -eu
SCRIPT_DIR="$(CDPATH= cd -- "$(dirname "$0")" && pwd)"
source "$SCRIPT_DIR/launchd-common.sh"

BUNDLE_DIR="${DATACORE_LAUNCHD_BUNDLE_DIR:-}"
LABEL="com.datacore.host-worker-bridge"
PLIST_DEST="$HOME/Library/LaunchAgents/$LABEL.plist"
TEMPLATE="$SCRIPT_DIR/$LABEL.plist.template"
PROCESS_PATTERN='host-worker-bridge/src/bridge\.[jt]s'

launchd_prepare_install "$BUNDLE_DIR" "support/host-worker-bridge/src/bridge.js"
BRIDGE_PORT="$(grep -E '^DATACORE_WORKER_BRIDGE_PORT=' "$BUNDLE_DIR/.env" 2>/dev/null | tail -1 | cut -d= -f2 || true)"
if [ -z "$BRIDGE_PORT" ]; then
  BRIDGE_PORT="$(grep -hE '^DATACORE_WORKER_BRIDGE_PORT=' "$BUNDLE_DIR"/generated/*.env 2>/dev/null | tail -1 | cut -d= -f2 || true)"
fi
if [ -z "$BRIDGE_PORT" ]; then
  echo "Error: DATACORE_WORKER_BRIDGE_PORT not found in $BUNDLE_DIR/.env or generated/*.env." >&2
  echo "       The bridge requires an explicit port; no hardcoded default." >&2
  exit 1
fi

launchd_unload_existing "$LABEL" "$PLIST_DEST"
launchd_stop_processes "$PROCESS_PATTERN" "bridge" "true" "orphaned"
launchd_render_plist "$TEMPLATE" "$PLIST_DEST"
echo "[install-launchd] loading $LABEL..."
launchctl load -w "$PLIST_DEST"

echo "[install-launchd] waiting for /health on port $BRIDGE_PORT..."
launchd_wait_for_health \
  "http://127.0.0.1:$BRIDGE_PORT/health" \
  "host-worker-bridge" \
  "$LOG_DIR/host-worker-bridge.err.log"
echo "[install-launchd] ✓ host-worker-bridge healthy on port $BRIDGE_PORT"
echo "[install-launchd] ✓ plist at $PLIST_DEST"
echo "[install-launchd] ✓ logs at $LOG_DIR/host-worker-bridge.{out,err}.log"
echo
echo "Verify with: launchctl list | grep datacore.host-worker-bridge"
echo "Tail logs:   tail -f $LOG_DIR/host-worker-bridge.out.log"
echo
echo "Note: if you configured DATACORE_AUTO_HANDOFF_JSONL_PATH and the"
echo "      orchestrator envs in your bundle .env, the auto-handoff"
echo "      orchestrator (P0-1) is now running inside this bridge."
