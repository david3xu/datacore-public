#!/usr/bin/env bun
export {
  assertClaudeCodeConfig,
  assertClaudeDesktopConfig,
} from "./client-config-assertions";
export {
  EXPECTED_WORKERS,
  mcpContent,
  parseArgs,
  parseJsonObject,
  readJsonObject,
  readStdin,
  requireValue,
  workersFromPayload,
} from "./common";
export { updateEnvContent, updateEnvFile } from "./env";
export { main } from "./main";
export { assertMemoryBriefing, assertMemorySearch, assertWarmStart } from "./memory-assertions";
export { callMcpTool, waitForLiveWorker } from "./mcp-client";
export {
  assertGeneratedWorkerRegistry,
  assertLiveWorker,
  assertRegisteredWorkers,
  assertRuntimeWorkerRegistry,
  hasLiveWorker,
  liveWorkerCount,
} from "./worker-assertions";

import { main } from "./main";

if (import.meta.main) process.exit(await main());
