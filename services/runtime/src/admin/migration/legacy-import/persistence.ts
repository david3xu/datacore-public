import type { StorageAdapter } from "../../../adapters/storage/contract.js";
import { isDatacoreError } from "../../../platform/errors/index.js";
import { buildEnvelope } from "../../../platform/events/envelope.js";
import type { LegacyImportQuarantineEntry } from "./input.js";
import { translateLegacySnapshot } from "./translation.js";

interface LegacyImportReport {
  readonly duplicateEventIds: readonly string[];
  readonly filesRead: number;
  readonly importedEvents: number;
  readonly importedTypeCounts: Readonly<Record<string, number>>;
  readonly projectCounts: Readonly<Record<string, number>>;
  readonly quarantined: readonly LegacyImportQuarantineEntry[];
  readonly recordsRead: number;
  readonly skippedDuplicates: number;
  readonly translatedEvents: number;
}

interface LegacyImportOptions {
  readonly importProject: string;
  readonly eventStore: StorageAdapter;
  readonly inputPaths: readonly string[];
}

function duplicateMessage(error: unknown): string | undefined {
  if (!isDatacoreError(error)) {
    return error instanceof Error ? error.message : undefined;
  }

  const detailMessage = error.detail?.message;
  return typeof detailMessage === "string" ? detailMessage : error.message;
}

function isDuplicateEventError(error: unknown): boolean {
  const message = duplicateMessage(error);
  return typeof message === "string" && message.includes('duplicate key value violates unique constraint "events_pkey"');
}

export async function importLegacySnapshot(
  options: LegacyImportOptions,
): Promise<LegacyImportReport> {
  // Fail loudly on a missing import project rather than silently
  // quarantining every project-less legacy record. bun test does not
  // typecheck, so a stale caller passing the pre-rename option name
  // (defaultProject) reached this code with importProject=undefined
  // and the only symptom was 3 records silently dropped — the exact
  // data-loss shape the 2026-06-12 diagnostic audit flagged (T8).
  if (typeof options.importProject !== "string" || !options.importProject.trim()) {
    throw new Error(
      "importLegacySnapshot requires options.importProject (the project assigned to legacy records that do not carry one).",
    );
  }
  const translated = translateLegacySnapshot({
    importProject: options.importProject,
    inputPaths: options.inputPaths,
    seedMissingTasks: true,
  });

  const importedTypeCounts: Record<string, number> = {};
  const projectCounts: Record<string, number> = {};
  const duplicateEventIds: string[] = [];

  let importedEvents = 0;
  let skippedDuplicates = 0;

  for (const candidate of translated.events) {
    const event = buildEnvelope(
      {
        content: candidate.content,
        context: candidate.context,
        project: candidate.project,
        source: candidate.source,
        type: candidate.type,
      },
      {
        eventId: candidate.eventId,
        timestamp: candidate.timestamp,
      },
    );

    try {
      await options.eventStore.append(event);
      importedEvents += 1;
      importedTypeCounts[event.type] = (importedTypeCounts[event.type] ?? 0) + 1;
      projectCounts[event.project] = (projectCounts[event.project] ?? 0) + 1;
    } catch (error) {
      if (isDuplicateEventError(error)) {
        skippedDuplicates += 1;
        duplicateEventIds.push(event.eventId);
        continue;
      }

      throw error;
    }
  }

  return {
    duplicateEventIds,
    filesRead: translated.filesRead,
    importedEvents,
    importedTypeCounts,
    projectCounts,
    quarantined: translated.quarantined,
    recordsRead: translated.recordsRead,
    skippedDuplicates,
    translatedEvents: translated.translatedEvents,
  };
}
