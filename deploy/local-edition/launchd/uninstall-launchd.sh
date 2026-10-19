#!/bin/bash
# Uninstall the optional Local Edition cost-middleware LaunchAgent.
# Idempotent. Run with: deploy/local-edition/launchd/uninstall-launchd.sh

set -eu
SCRIPT_DIR="$(CDPATH= cd -- "$(dirname "$0")" && pwd)"
source "$SCRIPT_DIR/launchd-common.sh"

LABEL="com.datacore.cost-middleware"
launchd_uninstall_agent \
  "$LABEL" \
  "$HOME/Library/LaunchAgents/$LABEL.plist" \
  "support/litellm-cost-middleware" \
  "middleware" \
  "false" \
  ""
