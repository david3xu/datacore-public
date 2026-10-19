import type { CoordinatorConfig } from "../config/index.js";
import { ConfigurationError } from "@datacore/runtime-client";
import { log } from "../platform/logging/index.js";
import { RuntimeClient } from "../runtime/client.js";
import { CoordinatorHealthService } from "../health/service.js";
import {
  buildDispatchFilterPredicate,
  loadDispatchFilter,
  type DispatchFilter,
} from "../features/dispatch/filter.js";
import {
  startCoordinatorHttpServer,
  type RunningCoordinatorHttpServer,
} from "../http/server.js";
import { bootstrapExecutorRegistry } from "./executor-registry.js";

function readRequiredCoordinatorField(
  value: string | undefined,
  key: "DATACORE_COORDINATOR_AGENT_ID" | "DATACORE_EXECUTOR_CONFIG_PATH",
): string {
  if (!value) {
    throw new ConfigurationError(`${key} is required.`);
  }
  return value;
}

export interface RunningCoordinatorApp {
  readonly httpPort: number;
  readonly pollerStarted: boolean;
  shutdown(): Promise<void>;
}

function createRuntimeClient(config: CoordinatorConfig): RuntimeClient {
  let dispatchFilter: DispatchFilter | undefined;
  if (config.dispatchFilterPath) {
    dispatchFilter = loadDispatchFilter(config.dispatchFilterPath);
    log.info("dispatch_filter_loaded", {
      clauseCount: dispatchFilter.clauses.length,
      contentHash: dispatchFilter.contentHash,
      sourcePath: dispatchFilter.sourcePath,
    });
  }

  return new RuntimeClient({
    bearerToken: config.runtimeBearerToken,
    caCertPath: config.runtimeCaCertPath,
    ...(dispatchFilter
      ? { dispatchFilter: buildDispatchFilterPredicate(dispatchFilter) }
      : {}),
    projectScope: config.runtimeProjectScope,
    taskScanLimit: config.taskScanLimit,
    url: config.runtimeUrl,
  });
}

function startCoordinatorServices(input: {
  readonly config: CoordinatorConfig;
  readonly coordinatorAgentId: string;
  readonly envSource: NodeJS.ProcessEnv;
  readonly executorConfigPath: string;
  readonly runtimeClient: RuntimeClient;
}): RunningCoordinatorApp {
  const executorRegistry = bootstrapExecutorRegistry({
    config: input.config,
    coordinatorAgentId: input.coordinatorAgentId,
    envSource: input.envSource,
    executorConfigPath: input.executorConfigPath,
    runtimeClient: input.runtimeClient,
  });
  const executorRegistryReadiness = executorRegistry.readiness;
  const poller = executorRegistry.poller;

  const healthService = new CoordinatorHealthService(input.runtimeClient, () => executorRegistryReadiness);
  const httpServer: RunningCoordinatorHttpServer = startCoordinatorHttpServer(
    healthService,
    input.config.httpPort,
  );

  if (poller) {
    poller.start();
  }

  return {
    httpPort: httpServer.port,
    pollerStarted: Boolean(poller),
    async shutdown(): Promise<void> {
      await poller?.stop();
      await httpServer.stop();
    },
  };
}

export function startCoordinatorApp(
  config: CoordinatorConfig,
  envSource: NodeJS.ProcessEnv = process.env,
): RunningCoordinatorApp {
  const coordinatorAgentId = readRequiredCoordinatorField(
    config.coordinatorAgentId,
    "DATACORE_COORDINATOR_AGENT_ID",
  );
  const executorConfigPath = readRequiredCoordinatorField(
    config.executorConfigPath,
    "DATACORE_EXECUTOR_CONFIG_PATH",
  );


  const runtimeClient = createRuntimeClient(config);

  return startCoordinatorServices({
    config,
    coordinatorAgentId,
    envSource,
    executorConfigPath,
    runtimeClient,
  });
}
