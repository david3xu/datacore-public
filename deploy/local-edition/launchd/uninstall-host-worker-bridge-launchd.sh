#!/bin/bash
# Uninstall the Local Edition host-worker-bridge LaunchAgent.
# Idempotent. Run with: deploy/local-edition/launchd/uninstall-host-worker-bridge-launchd.sh

set -eu
SCRIPT_DIR="$(CDPATH= cd -- "$(dirname "$0")" && pwd)"
source "$SCRIPT_DIR/launchd-common.sh"

LABEL="com.datacore.host-worker-bridge"
launchd_uninstall_agent \
  "$LABEL" \
  "$HOME/Library/LaunchAgents/$LABEL.plist" \
  'host-worker-bridge/src/bridge\.[jt]s' \
  "bridge" \
  "true" \
  "(auto-handoff orchestrator also stopped — it lives inside the bridge)"
