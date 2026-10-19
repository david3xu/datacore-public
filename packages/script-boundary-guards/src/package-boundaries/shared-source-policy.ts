export const sharedSourcePath = ["services", "shared", "src"].join("/");
const sharedSourceRelativePath = ["shared", "src"].join("/");

export const sharedSourceImportPatterns = [
  `${sharedSourcePath}/`,
  ...Array.from({ length: 5 }, (_, index) => `${"../".repeat(index + 1)}${sharedSourceRelativePath}/`),
] as const;

export const sharedSourceScanRoots = ["packages", "services", "scripts"] as const;

export const skippedSharedSourceGuardFiles = new Set([
  "services/coordinator/tests/static/no-runtime-source-imports.test.ts",
  "services/gateway/tests/unit/no-shared-source-imports.test.ts",
  "services/runtime/tests/invariants/static/no-shared-source-imports.test.ts",
]);
