#!/usr/bin/env bun
export {
  assertCloseReadyHttpTeamState,
  assertDecisionBlockedMcpReadback,
  assertGatewaySuccess,
  assertMcpSuccess,
  assertMcpToolErrorContains,
  assertNegativeMcpReadback,
  assertNegativeTeamState,
  assertPositiveMcpReadback,
  assertPositiveTeamState,
  assertReworkHttpTeamState,
  assertReworkVerdictMcpReadback,
  assertToolList,
} from "./assertions";
export {
  categorySet,
  contextOf,
  environmentValue,
  fail,
  jsonObject,
  jsonObjectOrEmpty,
  matchingEvents,
  objectArray,
  optional,
  parseArgs,
  parseJson,
  parseStdinJson,
  readJson,
  readStdin,
  requireValue,
  required,
  resultContent,
  reviewerIsolationReason,
  writeJson,
} from "./common";
export { extractJsonField, prepareEnvFile, prepareProofEnvironment, updateEnvContent, writeFrontDoorConfig, writeSummary } from "./files";
export { main } from "./index";
export { writeMcpInitialize, writeMcpRequest, writeMcpToolCall, writeMcpToolsList } from "./mcp-client";
export { fetchRuntimeJson, handleMatcherCommand, waitForRuntimeMatch } from "./matcher-commands";
export {
  buildPayload,
  gatewayRequestPayload,
  logEventPayload,
  mcpInitializePayload,
  mcpToolCallPayload,
  mcpToolsListPayload,
  requestActionPayload,
  reviewVerdictPayload,
  seedTaskPayload,
  startTaskPayload,
  teamStatePayload,
  updateTaskPayload,
} from "./payloads";
export { matchesGatewayUsageEvent, matchesNegativeEvents, matchesPositiveEvents, matchesTaskStatus } from "./predicates";
export { seedTaskViaHttp } from "./runtime-client";

import { main } from "./index";

if (import.meta.main) process.exit(await main());
