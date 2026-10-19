export const deployTopologyScanRoots = ["deploy"] as const;

export const forbiddenDeployTopologyPatterns = [
  {
    pattern: /\bfrom\s+["'](?:\.\.\/)*services\/(?:runtime|coordinator|gateway)\/src\//u,
    message: "deploy adapters must not import service source; use package or process boundaries",
  },
  {
    pattern: /@datacore\/runtime-client(?:\/(?:coordinator|gateway))?/u,
    message: "deploy adapters must not become Runtime client owners; service Runtime behavior belongs in packages/runtime-client",
  },
  {
    pattern: /\/api\/v1\/(?:tasks?|task-events?|events?|planning-ledgers?|coordination|gateway)(?:\b|\/)/u,
    message: "deploy adapters must not own Runtime lifecycle/task API behavior",
  },
  {
    pattern: /\btype:\s*["'](?:task_start|task_update|task_complete|task_block|task_fail|ledger_create|ledger_revise|ledger_link|ledger_close)["']/u,
    message: "deploy adapters must not write lifecycle/planning-ledger truth directly",
  },
] as const;
