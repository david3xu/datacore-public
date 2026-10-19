#!/usr/bin/env bun
export { assertGatewaySuccess, assertPlatformEvents, completedTaskMatches, parseJsonObject } from "./assertions";
export type { JsonObject } from "./assertions";
export { main } from "./cli";
export { updateEnvContent, updateEnvFile } from "./env";
export { allocatePorts } from "./ports";

import { main } from "./cli";

if (import.meta.main) process.exit(await main());
