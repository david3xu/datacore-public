export const LEGACY_BRIDGE_SUPPORTED_TOOLS = [
  "ask_team",
  "block_task",
  "complete_task",
  "fail_task",
  "get_facts",
  "get_questions",
  "get_tasks",
  "log_event",
  "save_decision",
  "save_lesson",
  "search",
  "start_task",
  "update_task",
  "warm_start",
] as const;

export const LEGACY_BRIDGE_UNSUPPORTED_TOOLS = [
  "add_entity",
  "ask_developer_evolution",
  "ask_project_intel",
  "deep_search",
  "get_linked",
  "run_agents",
] as const;

export const LEGACY_BRIDGE_UNSUPPORTED_REASONS = new Map<string, string>([
  [
    "deep_search",
    "DF2 kept deep_search as a read-cutover gate. Keep this tool on legacy primary until semantic parity lands.",
  ],
  [
    "add_entity",
    "DF4 does not dual-write Gold entities. Runtime facts stay derived from mirrored events during the bridge soak.",
  ],
  [
    "get_linked",
    "The runtime does not ship the legacy Gold-graph traversal surface. Keep this read on legacy primary during DF4.",
  ],
  [
    "ask_project_intel",
    "The runtime does not expose the legacy office-only project-intel helper. Keep it on legacy primary.",
  ],
  [
    "ask_developer_evolution",
    "The runtime does not expose the legacy office-only developer-evolution helper. Keep it on legacy primary.",
  ],
  [
    "run_agents",
    "The runtime does not expose the legacy office-only orchestration helper. Keep it on legacy primary.",
  ],
]);
