import { join } from "node:path";

export const DEFAULT_DESKTOP_AGENT_ID = "claude-desktop-root";
export const DEFAULT_CODE_AGENT_ID = "claude-code-root";
export const FRONT_DOOR_AGENT_SCOPES = "events:read,events:write,tasks:read,tasks:write,facts:read";
export const DEFAULT_SERVER_NAME = "datacore";
export const RUNTIME_SERVICE_NAME = "runtime";
export const RUNTIME_CLI_PATH = "/app/datacore";

const ARTIFACT_ROOT_DIRNAME = ".tmp";
const BASIC_LOCAL_ENTRY_DIRNAME = "basic-local-entry";
const PRODUCT_DOCTOR_DIRNAME = "product-doctor";
const CLAUDE_CODE_AUDIT_DIRNAME = "claude-code-audit";
const BACKUPS_DIRNAME = "backups";

export const TOKEN_ENV_FILENAME = "client-tokens.env";
export const WORKSPACE_GENERATED_DIRNAME = "generated";
export const GENERATED_CLAUDE_DESKTOP_CONFIG_FILENAME = "claude_desktop_config.json";
const STATUS_SUMMARY_FILENAME = "status.json";
const PROOF_SUMMARY_FILENAME = "proof-summary.json";
const CLAUDE_CODE_REPOINT_REPORT_FILENAME = "claude-code-repoint-report.json";
const SCRIPT_SHELL = "bash";
const SCRIPTS_DIRNAME = "scripts";
const CLAUDE_DESKTOP_CONFIG_DIRNAME = "claude-desktop-config";
const BOOTSTRAP_PLATFORM_SCRIPT_BASENAME = "bootstrap-platform.sh";
const CONNECT_CLAUDE_CODE_SCRIPT_BASENAME = "connect-claude-code.sh";
const FRONT_DOOR_PROOF_SCRIPT_BASENAME = "front-door-proof.sh";
const PRODUCT_DOCTOR_SCRIPT_BASENAME = "product-doctor.sh";
const CUTOVER_AUDIT_BUNDLE_SCRIPT_BASENAME = "cutover-audit-bundle.sh";
const STATUS_SCRIPT_BASENAME = "status.sh";
const WRITE_SCRIPT_BASENAME = "write.sh";
const VERIFY_SCRIPT_BASENAME = "verify.sh";

export const PRODUCT_DOCTOR_MODE = "full-platform";
export const PRODUCT_DOCTOR_BASE_FLAGS = ["--skip-client-audit", "--skip-cutover-report"] as const;
const CLAUDE_CODE_CUTOVER_CLIENTS = ["claude_code", "claude_project"] as const;

export function claudeCodeCutoverClientArguments(): string[] {
  const args: string[] = [];
  for (const client of CLAUDE_CODE_CUTOVER_CLIENTS) args.push("--client", client);
  return args;
}

function formatDisplayArgument(value: string): string {
  if (value.startsWith("/")) return JSON.stringify(value);
  return /^[A-Za-z0-9_./:=+-]+$/u.test(value) ? value : JSON.stringify(value);
}

function scriptPath(rootDir: string, ...segments: string[]): string {
  return join(rootDir, SCRIPTS_DIRNAME, ...segments);
}

function scriptDisplayPath(...segments: string[]): string {
  return [SCRIPTS_DIRNAME, ...segments].join("/");
}

export function defaultBasicLocalEntryArtifactDir(rootDir: string): string {
  return join(rootDir, ARTIFACT_ROOT_DIRNAME, BASIC_LOCAL_ENTRY_DIRNAME);
}

export function defaultTokenEnvPath(artifactDir: string): string {
  return join(artifactDir, TOKEN_ENV_FILENAME);
}

export function defaultGeneratedClaudeDesktopConfigPath(artifactDir: string): string {
  return join(artifactDir, GENERATED_CLAUDE_DESKTOP_CONFIG_FILENAME);
}

export function defaultStatusSummaryPath(artifactDir: string): string {
  return join(artifactDir, STATUS_SUMMARY_FILENAME);
}

export function defaultProofSummaryPath(artifactDir: string): string {
  return join(artifactDir, PROOF_SUMMARY_FILENAME);
}

export function defaultProductDoctorDir(artifactDir: string): string {
  return join(artifactDir, PRODUCT_DOCTOR_DIRNAME);
}

export function defaultClaudeCodeAuditDir(artifactDir: string): string {
  return join(artifactDir, CLAUDE_CODE_AUDIT_DIRNAME);
}

export function defaultClaudeCodeRepointReportPath(artifactDir: string): string {
  return join(artifactDir, CLAUDE_CODE_REPOINT_REPORT_FILENAME);
}

export function defaultBackupsDir(artifactDir: string): string {
  return join(artifactDir, BACKUPS_DIRNAME);
}

export function defaultClaudeDesktopConfigPath(homeDir: string | undefined): string {
  const home = homeDir && homeDir.length > 0 ? homeDir : "~";
  return join(home, "Library", "Application Support", "Claude", GENERATED_CLAUDE_DESKTOP_CONFIG_FILENAME);
}

export function bootstrapPlatformScriptPath(rootDir: string): string {
  return scriptPath(rootDir, BOOTSTRAP_PLATFORM_SCRIPT_BASENAME);
}

export function basicLocalEntryStatusScriptPath(rootDir: string): string {
  return scriptPath(rootDir, BASIC_LOCAL_ENTRY_DIRNAME, STATUS_SCRIPT_BASENAME);
}

export function claudeDesktopConfigWriteScriptPath(rootDir: string): string {
  return scriptPath(rootDir, CLAUDE_DESKTOP_CONFIG_DIRNAME, WRITE_SCRIPT_BASENAME);
}

export function claudeDesktopConfigVerifyScriptPath(rootDir: string): string {
  return scriptPath(rootDir, CLAUDE_DESKTOP_CONFIG_DIRNAME, VERIFY_SCRIPT_BASENAME);
}

export function productDoctorScriptPath(rootDir: string): string {
  return scriptPath(rootDir, PRODUCT_DOCTOR_SCRIPT_BASENAME);
}

export function cutoverAuditBundleScriptPath(rootDir: string): string {
  return scriptPath(rootDir, CUTOVER_AUDIT_BUNDLE_SCRIPT_BASENAME);
}

export function connectClaudeCodeScriptDisplayPath(): string {
  return scriptDisplayPath(CONNECT_CLAUDE_CODE_SCRIPT_BASENAME);
}

export function frontDoorProofScriptDisplayPath(): string {
  return scriptDisplayPath(FRONT_DOOR_PROOF_SCRIPT_BASENAME);
}

export function basicLocalEntryStatusScriptDisplayPath(): string {
  return scriptDisplayPath(BASIC_LOCAL_ENTRY_DIRNAME, STATUS_SCRIPT_BASENAME);
}

export function claudeDesktopConfigWriteScriptDisplayPath(): string {
  return scriptDisplayPath(CLAUDE_DESKTOP_CONFIG_DIRNAME, WRITE_SCRIPT_BASENAME);
}

export function claudeDesktopConfigVerifyScriptDisplayPath(): string {
  return scriptDisplayPath(CLAUDE_DESKTOP_CONFIG_DIRNAME, VERIFY_SCRIPT_BASENAME);
}

export function formatShellScriptCommand(scriptDisplayPath: string, args: readonly string[] = []): string {
  return [SCRIPT_SHELL, scriptDisplayPath, ...args.map(formatDisplayArgument)].join(" ");
}
