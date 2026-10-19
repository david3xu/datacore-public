export interface MissingReportOptions {
  readonly summaryPath: string;
  readonly expectedUrl: string;
  readonly requiredToolsPath: string;
  readonly rawReportPath: string;
  readonly auditStdoutPath: string;
  readonly auditStderrPath: string;
  readonly auditExitCode: number;
}

export interface AuditSummaryOptions {
  readonly rawReportPath: string;
  readonly summaryPath: string;
  readonly expectedUrl: string;
  readonly requiredToolsPath: string;
  readonly auditStdoutPath: string;
  readonly auditStderrPath: string;
  readonly requestedClients: readonly string[];
}
