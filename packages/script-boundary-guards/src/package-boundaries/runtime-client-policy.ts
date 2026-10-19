export const runtimeClientFacadeRules = [
  {
    path: "services/coordinator/src/runtime/client.ts",
    requiredImport: "@datacore/runtime-client/coordinator",
  },
  {
    path: "services/gateway/src/runtime/client.ts",
    requiredImport: "@datacore/runtime-client/gateway",
  },
] as const;

export const runtimeClientServiceSourceRoots = [
  "services/coordinator/src",
  "services/gateway/src",
] as const;

export const runtimeClientAllowedFetchFiles = new Set([
  "services/gateway/src/provider/openai-compatible.ts",
]);

export const runtimeClientAllowedContractFiles = new Set([
  "services/coordinator/src/executor/config.ts",
  "services/coordinator/src/executor/contract.ts",
  "services/coordinator/src/executor/projection.ts",
]);

export const forbiddenRuntimeClientDuplicationPatterns = [
  {
    pattern: "@datacore/runtime-contracts",
    message: "Runtime contracts should be consumed through @datacore/runtime-client service facades",
  },
  {
    pattern: "/api/v1",
    message: "Runtime HTTP paths should be owned by @datacore/runtime-client",
  },
] as const;
