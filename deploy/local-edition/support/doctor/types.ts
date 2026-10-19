import type { CommandRunner } from "../local-process";

export interface CheckResult {
  readonly name: string;
  readonly status: "ok" | "fail" | "skip";
  readonly detail?: string;
  readonly remediation?: string;
}

export type HttpFetch = (
  url: string,
  init?: { method?: string; timeoutMs?: number; headers?: Record<string, string>; body?: string },
) => Promise<{ status: number; body: string }>;

export interface DoctorOptions {
  readonly bundleDir: string;
  readonly composeWorkspaceDir?: string;
  readonly bridgeHealthUrl?: string;
  readonly runtimeAuthResolveUrl?: string;
  readonly runtimeContainerName?: string;
  readonly coordinatorContainerName?: string;
  readonly gatewayContainerName?: string;
  readonly postgresContainerName?: string;
  readonly runner?: CommandRunner;
  readonly httpFetch?: HttpFetch;
}

export interface DoctorReport {
  readonly results: readonly CheckResult[];
  readonly ok: number;
  readonly fail: number;
  readonly skip: number;
}
