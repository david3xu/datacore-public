import { join } from "node:path";
import {
  createTaskDrafts,
  writeTaskDraftFiles,
  type TaskDraftProfile,
} from "../product-readiness/task-drafts.ts";
import { PRODUCT_DOCTOR_DISPLAY_COMMAND } from "../script-surface";
import type { DoctorEvent, DoctorSummary } from "./doctor";
import { PRODUCT_READINESS_ARTIFACT_FILES } from "../product-readiness/artifacts.ts";

const productDoctorTaskDraftProfile: TaskDraftProfile = {
  acceptanceCriteria: (_event, gate) => [
    `Product doctor gate \`${gate}\` passes.`,
    "The failing evidence path is reviewed and either fixed or converted into a narrower follow-up task.",
    `\`${PRODUCT_DOCTOR_DISPLAY_COMMAND}\` returns \`ready\` or an accepted \`warning\` verdict for the intended installation mode.`,
  ],
  emptyMessage: "No failed product-doctor gates were found.",
  evidence: (event) => event,
  idPrefix: "DCP-DOCTOR",
  summary: (event) => String(event.message || "Product doctor gate failed."),
  title: (gate) => `Fix product doctor gate: ${gate}`,
  verdictLabel: "Product Doctor",
};

export function writeTaskDrafts(outDir: string, summary: DoctorSummary, events: readonly DoctorEvent[]): void {
  const tasks = createTaskDrafts(events, productDoctorTaskDraftProfile);
  writeTaskDraftFiles({
    jsonPath: join(outDir, PRODUCT_READINESS_ARTIFACT_FILES.taskDraftJson),
    markdownPath: join(outDir, PRODUCT_READINESS_ARTIFACT_FILES.taskDraftMarkdown),
    profile: productDoctorTaskDraftProfile,
    summary,
    tasks,
  });
}
