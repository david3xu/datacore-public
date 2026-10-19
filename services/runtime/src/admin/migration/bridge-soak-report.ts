interface BridgeParityDriftEntry {
  readonly count?: number;
  readonly digest?: string;
}

export interface BridgeParitySnapshotReport {
  readonly legacyOnly?: readonly BridgeParityDriftEntry[];
  readonly legacyQuarantineCount?: number;
  readonly legacyTranslatedCount?: number;
  readonly matchedDigests?: number;
  readonly runtimeOnly?: readonly BridgeParityDriftEntry[];
  readonly runtimeReadCount?: number;
  readonly status?: string;
}

export interface BridgeSoakReportInput {
  readonly file: string;
  readonly report: BridgeParitySnapshotReport;
}

interface DriftSummary {
  readonly file: string;
  readonly legacyOnlyCount: number;
  readonly runtimeOnlyCount: number;
}

interface SoakSummaryReport {
  readonly driftCount: number;
  readonly driftFiles: readonly DriftSummary[];
  readonly okCount: number;
  readonly reportCount: number;
  readonly status: "drift" | "ok";
  readonly totals: {
    readonly legacyOnlyEvents: number;
    readonly legacyQuarantineCount: number;
    readonly legacyTranslatedCount: number;
    readonly matchedDigests: number;
    readonly runtimeOnlyEvents: number;
    readonly runtimeReadCount: number;
  };
}

function countEntries(
  entries: readonly BridgeParityDriftEntry[] | undefined,
): number {
  if (!entries) {
    return 0;
  }

  return entries.reduce((sum, entry) => sum + (entry.count ?? 1), 0);
}

export function summarizeBridgeSoakReports(
  inputs: readonly BridgeSoakReportInput[],
): SoakSummaryReport {
  const driftFiles: DriftSummary[] = [];

  let okCount = 0;
  let driftCount = 0;
  let legacyOnlyEvents = 0;
  let legacyQuarantineCount = 0;
  let legacyTranslatedCount = 0;
  let matchedDigests = 0;
  let runtimeOnlyEvents = 0;
  let runtimeReadCount = 0;

  for (const input of inputs) {
    const legacyOnlyCount = countEntries(input.report.legacyOnly);
    const runtimeOnlyCount = countEntries(input.report.runtimeOnly);
    const status =
      input.report.status === "drift" || legacyOnlyCount > 0 || runtimeOnlyCount > 0
        ? "drift"
        : "ok";

    if (status === "drift") {
      driftCount += 1;
      driftFiles.push({
        file: input.file,
        legacyOnlyCount,
        runtimeOnlyCount,
      });
    } else {
      okCount += 1;
    }

    legacyOnlyEvents += legacyOnlyCount;
    legacyQuarantineCount += input.report.legacyQuarantineCount ?? 0;
    legacyTranslatedCount += input.report.legacyTranslatedCount ?? 0;
    matchedDigests += input.report.matchedDigests ?? 0;
    runtimeOnlyEvents += runtimeOnlyCount;
    runtimeReadCount += input.report.runtimeReadCount ?? 0;
  }

  return {
    driftCount,
    driftFiles,
    okCount,
    reportCount: inputs.length,
    status: driftCount > 0 ? "drift" : "ok",
    totals: {
      legacyOnlyEvents,
      legacyQuarantineCount,
      legacyTranslatedCount,
      matchedDigests,
      runtimeOnlyEvents,
      runtimeReadCount,
    },
  };
}
