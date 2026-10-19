import { join } from "node:path";
import {
  BRIDGE_TOKEN_SCOPES,
  COORDINATOR_TOKEN_SCOPES,
  WORKER_TOKEN_SCOPES,
} from "./install-token-scopes";
import { defaultRunner } from "./local-process";
import { safeEnvValue } from "./doctor/helpers";
import { defaultHttpFetch } from "./doctor/http";
import type { CheckResult, DoctorOptions, DoctorReport } from "./doctor/types";
import { checkAgentTokenConsistency, checkContainerEnvToken } from "./doctor/auth";
import { checkBridgeHealth, checkBridgeRunningIdentity } from "./doctor/bridge";
import {
  checkExecutorBinaries,
  checkBridgeDispatchReadiness,
} from "./doctor/executors";
import {
  checkBundleWorkspaceFileConsistency,
  checkImageConsistency,
  checkRuntimeImageConsistency,
} from "./doctor/images";
import { checkLitellmHealth, checkFoundryModelProbe } from "./doctor/models";

export type { CheckResult, DoctorOptions, DoctorReport, HttpFetch } from "./doctor/types";
export { checkAgentTokenConsistency, checkContainerEnvToken } from "./doctor/auth";
export { checkBridgeHealth, checkBridgeRunningIdentity } from "./doctor/bridge";
export { checkExecutorBinaries, checkBridgeDispatchReadiness } from "./doctor/executors";
export {
  checkBundleWorkspaceFileConsistency,
  checkImageConsistency,
  checkRuntimeImageConsistency,
} from "./doctor/images";
export { checkLitellmHealth, checkFoundryModelProbe } from "./doctor/models";

const DEFAULT_RUNTIME_CONTAINER = "datacore-local-runtime-1";

const DEFAULT_COORDINATOR_CONTAINER = "datacore-local-coordinator-1";

const DEFAULT_GATEWAY_CONTAINER = "datacore-local-gateway-1";

const DEFAULT_POSTGRES_CONTAINER = "datacore-local-postgres-1";

const DEFAULT_BRIDGE_HEALTH_URL = "http://127.0.0.1:43196/health";

const DEFAULT_RUNTIME_AUTH_RESOLVE_URL = "http://127.0.0.1:53123/api/v1/auth/resolve";

export async function runDoctor(options: DoctorOptions): Promise<DoctorReport> {
  const runner = options.runner ?? defaultRunner;
  const httpFetch = options.httpFetch ?? defaultHttpFetch;
  const runtimeContainerName = options.runtimeContainerName ?? DEFAULT_RUNTIME_CONTAINER;
  const coordinatorContainerName = options.coordinatorContainerName ?? DEFAULT_COORDINATOR_CONTAINER;
  const gatewayContainerName = options.gatewayContainerName ?? DEFAULT_GATEWAY_CONTAINER;
  const postgresContainerName = options.postgresContainerName ?? DEFAULT_POSTGRES_CONTAINER;
  const bridgeHealthUrl = options.bridgeHealthUrl ?? DEFAULT_BRIDGE_HEALTH_URL;
  const runtimeAuthResolveUrl = options.runtimeAuthResolveUrl ?? DEFAULT_RUNTIME_AUTH_RESOLVE_URL;

  const results: CheckResult[] = [];

  const bundleEnv = join(options.bundleDir, ".env");
  const coordinatorEnv = join(options.bundleDir, "generated", "coordinator.env");
  results.push(
    ...(await checkAgentTokenConsistency({
      agentId: "coordinator-main",
      expectedScopes: COORDINATOR_TOKEN_SCOPES,
      tokenFile: coordinatorEnv,
      tokenKey: "DATACORE_RUNTIME_BEARER_TOKEN",
      runtimeAuthResolveUrl,
      httpFetch,
    })),
  );
  results.push(
    ...(await checkAgentTokenConsistency({
      agentId: safeEnvValue(bundleEnv, "DATACORE_WORKER_BRIDGE_AGENT_ID") ?? "host-worker-bridge",
      expectedScopes: BRIDGE_TOKEN_SCOPES,
      tokenFile: bundleEnv,
      tokenKey: "DATACORE_RUNTIME_BEARER_TOKEN",
      runtimeAuthResolveUrl,
      httpFetch,
    })),
  );
  results.push(
    ...(await checkAgentTokenConsistency({
      agentId: "local-worker",
      expectedScopes: WORKER_TOKEN_SCOPES,
      tokenFile: coordinatorEnv,
      tokenKey: "WORKER_RUNTIME_TOKEN",
      runtimeAuthResolveUrl,
      httpFetch,
    })),
  );

  try {
    results.push(
      checkContainerEnvToken({
        containerName: coordinatorContainerName,
        envVarName: "DATACORE_RUNTIME_BEARER_TOKEN",
        expectedTokenFile: coordinatorEnv,
        tokenKey: "DATACORE_RUNTIME_BEARER_TOKEN",
        runner,
      }),
    );
    results.push(
      checkContainerEnvToken({
        containerName: coordinatorContainerName,
        envVarName: "WORKER_RUNTIME_TOKEN",
        expectedTokenFile: coordinatorEnv,
        tokenKey: "WORKER_RUNTIME_TOKEN",
        runner,
      }),
    );
  } catch (error) {
    results.push({
      name: "container_env:coordinator",
      status: "fail",
      detail: `unexpected exception: ${(error as Error).message}`,
    });
  }

  try {
    results.push(
      ...checkExecutorBinaries({
        coordinatorEnvFile: coordinatorEnv,
        coordinatorContainerName,
        runner,
      }),
    );
  } catch (error) {
    results.push({
      name: "executor_config:check",
      status: "fail",
      detail: `unexpected exception: ${(error as Error).message}`,
    });
  }

  try {
    results.push(await checkBridgeHealth({ bridgeHealthUrl, httpFetch }));
    results.push(await checkBridgeRunningIdentity({ bridgeHealthUrl, bundleDir: options.bundleDir, httpFetch }));
  } catch (error) {
    results.push({
      name: "bridge:health",
      status: "fail",
      detail: `unexpected exception: ${(error as Error).message}`,
    });
  }

  try {
    results.push(
      ...checkBundleWorkspaceFileConsistency({
        bundleDir: options.bundleDir,
        composeWorkspaceDir: options.composeWorkspaceDir,
      }),
    );
  } catch (error) {
    results.push({
      name: "bundle_workspace:check",
      status: "fail",
      detail: `unexpected exception: ${(error as Error).message}`,
    });
  }

  try {
    results.push(
      checkRuntimeImageConsistency({
        bundleDir: options.bundleDir,
        composeWorkspaceDir: options.composeWorkspaceDir,
        runtimeContainerName,
        runner,
      }),
    );
  } catch (error) {
    results.push({
      name: "runtime_image:check",
      status: "fail",
      detail: `unexpected exception: ${(error as Error).message}`,
    });
  }

  // Coordinator + gateway image consistency. Same shape as runtime —
  // catches the recurring upgrade pattern where USE_EXISTING_IMAGES=1
  // skips loading the new image and compose declines to recreate the
  // container despite the image tag changing in .env. Before 0.1.38
  // only runtime had this check; on multiple upgrades doctor still
  // returned "all green" while coordinator and gateway silently kept
  // running stale images. (Coordinator/gateway image tags were also
  // affected by Bug #13, which shipped them at :0.0.0 before this
  // release; both fixes together close the upgrade-drift problem.)
  for (const imageSpec of [
    {
      serviceLabel: "coordinator",
      imageEnvKey: "DATACORE_COORDINATOR_IMAGE",
      containerName: coordinatorContainerName,
      composeService: "coordinator",
    },
    {
      serviceLabel: "gateway",
      imageEnvKey: "DATACORE_GATEWAY_IMAGE",
      containerName: gatewayContainerName,
      composeService: "gateway",
    },
  ] as const) {
    try {
      results.push(
        checkImageConsistency({
          bundleDir: options.bundleDir,
          composeWorkspaceDir: options.composeWorkspaceDir,
          serviceLabel: imageSpec.serviceLabel,
          imageEnvKey: imageSpec.imageEnvKey,
          containerName: imageSpec.containerName,
          composeService: imageSpec.composeService,
          runner,
        }),
      );
    } catch (error) {
      results.push({
        name: `${imageSpec.serviceLabel}:check`,
        status: "fail",
        detail: `unexpected exception: ${(error as Error).message}`,
      });
    }
  }

  // Postgres password consistency between bundle .env and the running
  // postgres container env. Mitigation for Bug #12 (postgres-password
  // race symptom): if the postgres data dir was initialized with an
  // old or placeholder password and the bundle .env has since been
  // rewritten, this check surfaces the mismatch instead of letting
  // the install ship a stack where runtime can't auth to postgres.
  try {
    results.push(
      checkContainerEnvToken({
        containerName: postgresContainerName,
        envVarName: "POSTGRES_PASSWORD",
        expectedTokenFile: join(options.bundleDir, ".env"),
        tokenKey: "POSTGRES_PASSWORD",
        runner,
      }),
    );
  } catch (error) {
    results.push({
      name: "postgres_password:check",
      status: "fail",
      detail: `unexpected exception: ${(error as Error).message}`,
    });
  }

  // Phase C.2: LiteLLM proxy reachability. Added after the existing
  // postgres password check so the doctor report ordering stays
  // service-by-service from frontend to backend.
  try {
    results.push(checkLitellmHealth({ bundleDir: options.bundleDir, runner }));
  } catch (error) {
    results.push({
      name: "litellm_health:check",
      status: "fail",
      detail: `unexpected exception: ${(error as Error).message}`,
    });
  }

  // G4: one real completion per configured Azure alias through the same
  // LiteLLM proxy litellm_health just confirmed is reachable. Placed right
  // after it so a broken deployment shows up beside the reachability
  // check it builds on, not somewhere unrelated in the report.
  // Separate try blocks on purpose: sharing one meant a bridge-readiness throw
  // was reported as "foundry_model_probe:check failed", sending the reader to
  // the wrong subsystem.
  try {
    results.push(...checkBridgeDispatchReadiness({ bundleDir: options.bundleDir }));
  } catch (error) {
    results.push({
      name: "bridge_dispatch:poller",
      status: "fail",
      detail: `unexpected exception: ${(error as Error).message}`,
    });
  }
  try {
    results.push(...(await checkFoundryModelProbe({ bundleDir: options.bundleDir, httpFetch })));
  } catch (error) {
    results.push({
      name: "foundry_model_probe:check",
      status: "fail",
      detail: `unexpected exception: ${(error as Error).message}`,
    });
  }

  const ok = results.filter((r) => r.status === "ok").length;
  const fail = results.filter((r) => r.status === "fail").length;
  const skip = results.filter((r) => r.status === "skip").length;
  return { results, ok, fail, skip };
}

export function formatDoctorReport(report: DoctorReport): { readonly text: string; readonly exitCode: number } {
  const lines: string[] = [];
  lines.push("datacore doctor report");
  lines.push("─".repeat(70));
  for (const r of report.results) {
    const marker = r.status === "ok" ? "✓" : r.status === "fail" ? "✗" : "·";
    lines.push(`${marker} ${r.status.toUpperCase().padEnd(4)} ${r.name}`);
    if (r.detail) lines.push(`    ${r.detail}`);
    if (r.remediation) lines.push(`    → remediation: ${r.remediation}`);
  }
  lines.push("─".repeat(70));
  lines.push(`summary: ${report.ok} ok, ${report.fail} fail, ${report.skip} skip (${report.results.length} total)`);
  return { text: lines.join("\n"), exitCode: report.fail === 0 ? 0 : 1 };
}

export { DEFAULT_BRIDGE_HEALTH_URL, DEFAULT_COORDINATOR_CONTAINER, DEFAULT_RUNTIME_AUTH_RESOLVE_URL, DEFAULT_RUNTIME_CONTAINER };
