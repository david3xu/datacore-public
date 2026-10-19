#!/usr/bin/env bun
export { parseArgs } from "./args";
export {
  jsonRpcStructuredContent,
  readArtifact,
  readJsonObject,
  resolveArtifact,
  resolvePath,
  stringField,
} from "./artifacts";
export {
  assertBlockedLifecycleState,
  assertGatewayResponse,
  assertMcpConfig,
  assertRequiredTools,
  expectTaskId,
  taskIdFromPayload,
} from "./assertions";
export { REQUIRED_SUMMARY_FIELDS, REQUIRED_TOOLS } from "./constants";
export { main, parseRunOptions, runHumanAiTeamFlow } from "./main";
export { createSummary } from "./summary";
export { validateHumanAiTeamFlow } from "./validate";
export {
  assertCloseHandoff,
  assertProjectWorkflowStory,
  assertResumeReworkFlow,
  assertReviewHandoffEvidence,
} from "./workflow-story-assertions";

import { main } from "./main";

if (import.meta.main) process.exit(main());
