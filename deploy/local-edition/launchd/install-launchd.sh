#!/bin/bash
# Install the optional Local Edition cost-middleware LaunchAgent.
# Requires DATACORE_LAUNCHD_BUNDLE_DIR; optional DATACORE_LAUNCHD_BUN_BIN and
# DATACORE_LAUNCHD_LOG_DIR default to the Bun on PATH and ~/.datacore-local/logs.
# Run with: DATACORE_LAUNCHD_BUNDLE_DIR=<bundle> deploy/local-edition/launchd/install-launchd.sh
# Health check: http://127.0.0.1:44100/healthz

set -eu
SCRIPT_DIR="$(CDPATH= cd -- "$(dirname "$0")" && pwd)"
source "$SCRIPT_DIR/launchd-common.sh"

BUNDLE_DIR="${DATACORE_LAUNCHD_BUNDLE_DIR:-}"
LABEL="com.datacore.cost-middleware"
PLIST_DEST="$HOME/Library/LaunchAgents/$LABEL.plist"
TEMPLATE="$SCRIPT_DIR/$LABEL.plist.template"
PROCESS_PATTERN="support/litellm-cost-middleware"

launchd_prepare_install "$BUNDLE_DIR" "support/start-cost-middleware.js"
launchd_unload_existing "$LABEL" "$PLIST_DEST"
launchd_stop_processes "$PROCESS_PATTERN" "middleware" "false" "orphaned"
launchd_render_plist "$TEMPLATE" "$PLIST_DEST"
echo "[install-launchd] loading $LABEL..."
launchctl load -w "$PLIST_DEST"

echo "[install-launchd] waiting for /healthz..."
launchd_wait_for_health \
  "http://127.0.0.1:44100/healthz" \
  "cost middleware" \
  "$LOG_DIR/cost-middleware.err.log"
echo "[install-launchd] ✓ cost middleware healthy on port 44100"
echo "[install-launchd] ✓ plist at $PLIST_DEST"
echo "[install-launchd] ✓ logs at $LOG_DIR/cost-middleware.{out,err}.log"
echo
echo "Verify with: launchctl list | grep datacore"
echo "Tail logs:   tail -f $LOG_DIR/cost-middleware.out.log"
