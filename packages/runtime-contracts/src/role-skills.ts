import {
  MCP_TOOL_BUNDLE_COORDINATOR_OPERATOR,
  MCP_TOOL_BUNDLE_FRONT_DOOR,
  MCP_TOOL_BUNDLE_GRAPH_SPECIALIST,
  MCP_TOOL_BUNDLE_IMPLEMENTATION_WORKER,
  MCP_TOOL_BUNDLE_LIFECYCLE_OPERATOR,
  MCP_TOOL_BUNDLE_MEMORY_SPECIALIST,
  MCP_TOOL_BUNDLE_REVIEW_WORKER,
  MCP_TOOL_BUNDLES_ALL,
  type McpToolBundle,
} from "./runtime-mcp.ts";

export {
  MCP_TOOL_BUNDLE_COORDINATOR_OPERATOR,
  MCP_TOOL_BUNDLE_FRONT_DOOR,
  MCP_TOOL_BUNDLE_GRAPH_SPECIALIST,
  MCP_TOOL_BUNDLE_IMPLEMENTATION_WORKER,
  MCP_TOOL_BUNDLE_LIFECYCLE_OPERATOR,
  MCP_TOOL_BUNDLE_MEMORY_SPECIALIST,
  MCP_TOOL_BUNDLE_REVIEW_WORKER,
  MCP_TOOL_BUNDLES_ALL,
  type McpToolBundle,
};

export type DatacoreRoleSkillName = McpToolBundle;

export interface DatacoreRoleSkillDefinition {
  readonly description: string;
  readonly mcpToolBundles: readonly McpToolBundle[];
  readonly skill: DatacoreRoleSkillName;
  readonly targetAgentContains?: readonly string[];
  readonly targetAgentExact?: readonly string[];
  readonly targetAgentPrefixes?: readonly string[];
}

export const DATACORE_ROLE_SKILLS: readonly DatacoreRoleSkillDefinition[] = [
  {
    description: "Trusted lifecycle recovery operator tools for stuck review, wake, and closure repair.",
    mcpToolBundles: [MCP_TOOL_BUNDLE_LIFECYCLE_OPERATOR],
    skill: MCP_TOOL_BUNDLE_LIFECYCLE_OPERATOR,
    targetAgentContains: ["lifecycle-operator", "recovery-operator"],
    targetAgentExact: ["lifecycle-operator", "recovery-operator"],
    targetAgentPrefixes: ["lifecycle-operator@", "recovery-operator@"],
  },
  {
    description: "Human/front-door operator planning, briefing, shaping, and worker wakeup tools.",
    mcpToolBundles: [MCP_TOOL_BUNDLE_FRONT_DOOR],
    skill: MCP_TOOL_BUNDLE_FRONT_DOOR,
    // Identifies front-door identities by specific contained names, rather
    // than a broad CLI-family prefix that could grant operator tools to workers.
    targetAgentContains: ["claude-desktop", "claude-code", "front-door", "front_door", "operator"],
  },
  {
    description: "Implementation worker task execution, task updates, search, facts, and graph evidence writes.",
    mcpToolBundles: [MCP_TOOL_BUNDLE_IMPLEMENTATION_WORKER],
    skill: MCP_TOOL_BUNDLE_IMPLEMENTATION_WORKER,
    targetAgentExact: ["worker-main"],
    // Official CLI worker families use explicit identities. Legacy Azure
    // wrapper families are no longer granted a role bundle.
    targetAgentPrefixes: ["agy@", "claude-worker@", "codex-worker@"],
  },
  {
    description: "Review worker handoff inspection, graph reads, verdicts, rework requests, and review updates.",
    mcpToolBundles: [MCP_TOOL_BUNDLE_REVIEW_WORKER],
    skill: MCP_TOOL_BUNDLE_REVIEW_WORKER,
    targetAgentExact: ["reviewer-main"],
    // Review families stay separate from implementation families because
    // matching is first-match, not a union of grants.
    targetAgentPrefixes: ["agy-review@", "claude-review@", "codex-review@"],
  },
  {
    description: "Coordinator/operator task claiming, queue inspection, release, continuation, and worker wakeup.",
    mcpToolBundles: [MCP_TOOL_BUNDLE_COORDINATOR_OPERATOR],
    skill: MCP_TOOL_BUNDLE_COORDINATOR_OPERATOR,
    targetAgentPrefixes: ["coordinator"],
  },
  {
    description: "Graph specialist graph registration, graph event writes, and graph read/audit tools.",
    mcpToolBundles: [MCP_TOOL_BUNDLE_GRAPH_SPECIALIST],
    skill: MCP_TOOL_BUNDLE_GRAPH_SPECIALIST,
    targetAgentContains: ["graph"],
    targetAgentPrefixes: ["extractor:"],
  },
  {
    description: "Memory specialist memory compression, facts, questions, search, and task update tools.",
    mcpToolBundles: [MCP_TOOL_BUNDLE_MEMORY_SPECIALIST],
    skill: MCP_TOOL_BUNDLE_MEMORY_SPECIALIST,
    targetAgentContains: ["memory"],
  },
] as const;

export function normalizeDatacoreRoleAgentId(agentId: string): string {
  return agentId.trim().toLowerCase();
}

export function datacoreRoleSkillForAgent(
  agentId: string,
): DatacoreRoleSkillDefinition | undefined {
  const normalized = normalizeDatacoreRoleAgentId(agentId);
  if (!normalized) {
    return undefined;
  }

  return DATACORE_ROLE_SKILLS.find((skill) =>
    skill.targetAgentExact?.includes(normalized)
    || skill.targetAgentPrefixes?.some((prefix) => normalized.startsWith(prefix))
    || skill.targetAgentContains?.some((token) => normalized.includes(token))
  );
}

export function mcpToolBundlesForDatacoreRoleAgent(
  agentId: string,
): readonly McpToolBundle[] | undefined {
  return datacoreRoleSkillForAgent(agentId)?.mcpToolBundles;
}
