export const PRODUCT_HEALTH_ARTIFACT_DIRECTORY = ".tmp/product-health";

export const PRODUCT_READINESS_ARTIFACT_FILES = {
  events: "events.jsonl",
  summary: "summary.json",
  taskDraftJson: "task-drafts.json",
  taskDraftMarkdown: "task-drafts.md",
} as const;

export const PRODUCT_READINESS_BUNDLE_FILES = [
  PRODUCT_READINESS_ARTIFACT_FILES.summary,
  PRODUCT_READINESS_ARTIFACT_FILES.events,
  PRODUCT_READINESS_ARTIFACT_FILES.taskDraftJson,
  PRODUCT_READINESS_ARTIFACT_FILES.taskDraftMarkdown,
] as const;
