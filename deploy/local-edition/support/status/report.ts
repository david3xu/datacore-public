import { buildImplementationPipelineSection } from '@datacore/observability/implementation-pipeline';
import {
  DEFAULT_LEDGER_LIMIT,
  EXIT_HAS_UNRESOLVABLE_BLOCKER,
  EXIT_OK,
  MCP_TOOL_FRONT_DOOR_BRIEFING,
  MCP_TOOL_GET_PLANNING_LEDGERS,
  type BriefingWorker,
  type ResolvedConfig,
  type StatusReport,
} from './contracts';
import { buildBridgeSection, buildLedgerSection, detectMcpRemoteProcesses, readRuntimeContainerInfo } from './bridge';
import { readExecutorProfiles, readPresenceFile, callMcpTool } from './mcp';
import { readExecutorCapabilityProjection, resolveProjectionMaxAgeSeconds, resolveProjectionPath } from './preflight';
import { buildTaskSection, flattenBriefingTasks } from './tasks';
import { buildWorkerSection } from './workers';

export function computeExitCode(report: StatusReport): number {
  for (const task of report.tasks.tasks) {
    if (!task.resolvable) return EXIT_HAS_UNRESOLVABLE_BLOCKER;
  }
  return EXIT_OK;
}

// -----------------------------------------------------------------------------
// Orchestration.
// -----------------------------------------------------------------------------

export async function buildReport(
  config: ResolvedConfig,
  nowMs = Date.now(),
  env: NodeJS.ProcessEnv = process.env,
): Promise<StatusReport> {
  const briefingP = callMcpTool(config, MCP_TOOL_FRONT_DOOR_BRIEFING, { project: config.project });
  const ledgersP = callMcpTool(config, MCP_TOOL_GET_PLANNING_LEDGERS, {
    project: config.project,
    limit: DEFAULT_LEDGER_LIMIT,
  });
  const profilesResult = readExecutorProfiles(config.coordinatorContainer);
  const presence = readPresenceFile(config.datacoreHome);
  const runtimeContainer = readRuntimeContainerInfo(config.runtimeContainer);
  const bridges = detectMcpRemoteProcesses();

  // Read the executor-capability projection (ADR 0021). Always honest about
  // its own state — never throws; returns "unknown" reasons for absence,
  // malformed, contract mismatch, or staleness.
  const projectionPath = resolveProjectionPath(env, config.datacoreHome);
  const projectionMaxAgeSeconds = resolveProjectionMaxAgeSeconds(env);
  const projectionRead = readExecutorCapabilityProjection(
    projectionPath,
    projectionMaxAgeSeconds,
    nowMs,
  );

  const [briefing, ledgers] = await Promise.all([briefingP, ledgersP]);

  const briefingWorkers = Array.isArray(briefing.workers)
    ? (briefing.workers as readonly BriefingWorker[])
    : [];

  const workers = buildWorkerSection(briefingWorkers, presence, nowMs);
  const tasks = buildTaskSection(
    briefing,
    profilesResult.profiles,
    config.project,
    projectionRead,
    nowMs,
  );
  const flatTasks = flattenBriefingTasks(briefing);
  const teamStates = Array.isArray(briefing.task_team_states)
    ? (briefing.task_team_states as readonly Record<string, unknown>[])
    : [];
  const implementationPipeline = buildImplementationPipelineSection({
    taskRows: tasks.tasks,
    tasks: flatTasks,
    teamStates,
  });
  if (!profilesResult.available) {
    // mutate-by-rebuild to keep readonly correctness:
    return {
      project: config.project,
      workers,
      tasks: {
        ...tasks,
        notes: [...tasks.notes, `executor profiles not readable: ${profilesResult.detail}`],
      },
      implementationPipeline,
      ledgers: buildLedgerSection(ledgers),
      bridge: buildBridgeSection(bridges, runtimeContainer),
    };
  }
  const ledgerSection = buildLedgerSection(ledgers);
  const bridgeSection = buildBridgeSection(bridges, runtimeContainer);

  return {
    project: config.project,
    workers,
    tasks,
    implementationPipeline,
    ledgers: ledgerSection,
    bridge: bridgeSection,
  };
}
