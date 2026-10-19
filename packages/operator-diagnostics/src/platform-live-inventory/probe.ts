import { probeHttpEndpointWithRetries, type OperatorHttpProbeResult } from "../http/probes.ts";

export async function probe(url: string): Promise<OperatorHttpProbeResult> {
  return probeHttpEndpointWithRetries(url, {
    acceptJson: true,
    attempts: 3,
    retryDelayMs: 10,
    timeoutMs: 2000,
  });
}
