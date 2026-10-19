export const PRODUCT_HEALTH_ROOT_WRAPPER_PATH = "scripts/product-health.sh";
export const PRODUCT_HEALTH_ROOT_WRAPPER_REQUIRED_TEXT = "PRODUCT_HEALTH_PACKAGE";

export const PRODUCT_DOCTOR_ROOT_WRAPPER_PATH = "scripts/product-doctor.sh";
export const PRODUCT_DOCTOR_ROOT_WRAPPER_REQUIRED_TEXT = "PRODUCT_DOCTOR_PACKAGE";

export const MEMORY_CAPTURE_ROOT_WRAPPER_PATH = "scripts/capture-memory-observation.sh";
export const MEMORY_CAPTURE_ROOT_WRAPPER_REQUIRED_TEXT = "MEMORY_CAPTURE_PACKAGE";

export const MEMORY_COMPRESSION_ROOT_WRAPPER_PATH = "scripts/compress-memory-observations.sh";
export const MEMORY_COMPRESSION_ROOT_WRAPPER_REQUIRED_TEXT = "MEMORY_COMPRESSION_PACKAGE";

export const LOCAL_EDITION_MEMORY_HELPER_PATHS = [
  "deploy/local-edition/support/capture-memory-observation.ts",
  "deploy/local-edition/support/compress-memory-observations.ts",
  "deploy/local-edition/support/memory-compression-worker.ts",
] as const;

export const READY1_DISABLE_LIVE_PREFLIGHT_ROOT_WRAPPER_PATH = "scripts/ready1-disable-live-preflight.sh";
export const READY1_DISABLE_LIVE_PREFLIGHT_ROOT_WRAPPER_REQUIRED_TEXT = "READY1_DISABLE_LIVE_PREFLIGHT_PACKAGE";

export const READY1_LIVE_SNAPSHOT_ROOT_WRAPPER_PATH = "scripts/ready1-live-snapshot.sh";
export const READY1_LIVE_SNAPSHOT_ROOT_WRAPPER_REQUIRED_TEXT = "READY1_LIVE_SNAPSHOT_PACKAGE";

export const READY1_OBSERVATION_ROOT_WRAPPER_PATH = "scripts/ready1-observation.sh";
export const READY1_OBSERVATION_ROOT_WRAPPER_REQUIRED_TEXT = "READY1_OBSERVATION_PACKAGE";

export const COORDINATOR_CUTOVER_REPORT_ROOT_WRAPPER_PATH = "scripts/coordinator-cutover-report.sh";
export const COORDINATOR_CUTOVER_REPORT_ROOT_WRAPPER_REQUIRED_TEXT = "COORDINATOR_CUTOVER_REPORT_PACKAGE";

export const CUTOVER_AUDIT_BUNDLE_ROOT_WRAPPER_PATH = "scripts/cutover-audit-bundle.sh";
export const CUTOVER_AUDIT_BUNDLE_ROOT_WRAPPER_REQUIRED_TEXT = "CUTOVER_AUDIT_BUNDLE_PACKAGE";

export const LEGACY_FALLBACK_LOG_ROOT_WRAPPER_PATH = "scripts/log-legacy-fallback.sh";
export const LEGACY_FALLBACK_LOG_ROOT_WRAPPER_REQUIRED_TEXT = "LEGACY_FALLBACK_LOG_PACKAGE";

export const CLAUDE_DESKTOP_CONFIG_WRITE_WRAPPER_PATH = "scripts/claude-desktop-config/write.sh";
export const CLAUDE_DESKTOP_CONFIG_VERIFY_WRAPPER_PATH = "scripts/claude-desktop-config/verify.sh";
export const CLAUDE_DESKTOP_CONFIG_ROOT_BRIDGE_WRAPPER_PATH = "scripts/claude-desktop-datacore-mcp.sh";
export const CLAUDE_DESKTOP_CONFIG_WRAPPER_REQUIRED_TEXT = "CLAUDE_DESKTOP_CONFIG_PACKAGE";

export const BASIC_LOCAL_ENTRY_ROOT_CONNECT_CLAUDE_CODE_WRAPPER_PATH = "scripts/connect-claude-code.sh";
export const BASIC_LOCAL_ENTRY_SETUP_WRAPPER_PATH = "scripts/basic-local-entry/setup.sh";
export const BASIC_LOCAL_ENTRY_STATUS_WRAPPER_PATH = "scripts/basic-local-entry/status.sh";
export const BASIC_LOCAL_ENTRY_DOCTOR_WRAPPER_PATH = "scripts/basic-local-entry/doctor.sh";
export const BASIC_LOCAL_ENTRY_CONNECT_CLAUDE_CODE_WRAPPER_PATH = "scripts/basic-local-entry/connect-claude-code.sh";
export const BASIC_LOCAL_ENTRY_WRAPPER_REQUIRED_TEXT = "BASIC_LOCAL_ENTRY_PACKAGE";

export const BOOTSTRAP_PLATFORM_ROOT_WRAPPER_PATH = "scripts/bootstrap-platform.sh";
export const BOOTSTRAP_PLATFORM_RUN_WRAPPER_PATH = "scripts/bootstrap-platform/run.sh";
export const BOOTSTRAP_PLATFORM_WRAPPER_REQUIRED_TEXT = "BOOTSTRAP_PLATFORM_PACKAGE";

export const WORKSPACE_INSTALL_ROOT_WRAPPER_PATH = "scripts/sync-workspace-install.sh";
export const WORKSPACE_INSTALL_WRAPPER_REQUIRED_TEXT = "WORKSPACE_INSTALL_MODULE";

export const WORKSPACE_PACKAGE_TESTS_ROOT_WRAPPER_PATH = "scripts/test-workspace-packages.sh";
export const WORKSPACE_PACKAGE_TESTS_WRAPPER_REQUIRED_TEXT = "WORKSPACE_PACKAGE_TESTS_MODULE";

export const LOCAL_EDITION_BUNDLE_BUILD_ROOT_WRAPPER_PATH = "scripts/build-local-edition-bundle.sh";
export const LOCAL_EDITION_BUNDLE_BUILD_REQUIRED_TEXT = "deploy/local-edition/bundle/build.ts";

export const LOCAL_EDITION_BUNDLE_VERIFY_ROOT_WRAPPER_PATH = "scripts/verify-local-edition-bundle.sh";
export const LOCAL_EDITION_BUNDLE_VERIFY_REQUIRED_TEXT = "deploy/local-edition/bundle/verify.ts";

export const LOCAL_EDITION_ARTIFACT_LANGUAGE_ROOT_WRAPPER_PATH = "scripts/check-local-edition-artifact-language.sh";
export const LOCAL_EDITION_ARTIFACT_LANGUAGE_REQUIRED_TEXT = "deploy/local-edition/bundle/artifact-language.ts";

export const HOST_WORKER_BRIDGE_START_ROOT_WRAPPER_PATH = "scripts/start-host-worker-bridge.sh";
export const HOST_WORKER_BRIDGE_START_REQUIRED_TEXT = "deploy/host-worker-bridge/src/start.ts";
