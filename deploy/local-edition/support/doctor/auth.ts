import { relative } from "node:path";
import type { CommandRunner } from "../local-process";
import type { CheckResult, HttpFetch } from "./types";
import { safeEnvValue } from "./helpers";

function canonicalizeScopes(raw: string): string {
  return raw
    .replace(/^[{[]/, "")
    .replace(/[}\]]$/, "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .sort()
    .join(",");
}

// ───────────────────────────────────────────────────────────────────
// Agent token consistency
// ───────────────────────────────────────────────────────────────────

export async function checkAgentTokenConsistency(spec: {
  readonly agentId: string;
  readonly expectedScopes: string;
  readonly tokenFile: string;
  readonly tokenKey: string;
  readonly runtimeAuthResolveUrl: string;
  readonly httpFetch: HttpFetch;
}): Promise<readonly CheckResult[]> {
  const results: CheckResult[] = [];
  const prefix = spec.agentId;

  const token = safeEnvValue(spec.tokenFile, spec.tokenKey);
  if (!token) {
    results.push({
      name: `${prefix}:token_file`,
      status: "fail",
      detail: `${spec.tokenKey} missing or empty in ${spec.tokenFile}`,
      remediation: "re-run install-datacore-local.sh to re-mint",
    });
    return results;
  }
  results.push({
    name: `${prefix}:token_file`,
    status: "ok",
    detail: `${spec.tokenKey} present (${token.slice(0, 16)}...)`,
  });

  // Hit the runtime's own /api/v1/auth/resolve endpoint with the
  // token. The runtime applies its full auth boundary
  // (createAgentTokenDigest = HMAC-SHA256 with the runtime
  // encryption key, then findActiveAgentByTokenDigest in postgres).
  // 401 means the token is not in the agents table (or revoked);
  // 200 means the runtime trusts it.
  let response: { status: number; body: string };
  try {
    response = await spec.httpFetch(spec.runtimeAuthResolveUrl, {
      method: "GET",
      timeoutMs: 5000,
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch (error) {
    results.push({
      name: `${prefix}:token_runtime`,
      status: "fail",
      detail: `${spec.runtimeAuthResolveUrl} unreachable: ${(error as Error).message}`,
      remediation: "verify the runtime container is running and reachable",
    });
    return results;
  }

  if (response.status === 401) {
    results.push({
      name: `${prefix}:token_runtime`,
      status: "fail",
      detail: `runtime returned 401 for the token in ${spec.tokenFile}; it is not a valid active agent token.`,
      remediation: "re-mint via install-datacore-local.sh",
    });
    return results;
  }
  if (response.status !== 200) {
    results.push({
      name: `${prefix}:token_runtime`,
      status: "fail",
      detail: `runtime returned ${response.status} for /api/v1/auth/resolve: ${response.body.slice(0, 200)}`,
      remediation: "investigate the runtime auth surface",
    });
    return results;
  }

  let parsed: { authenticated_agent_id?: string; scopes?: string[] };
  try {
    parsed = JSON.parse(response.body) as typeof parsed;
  } catch {
    results.push({
      name: `${prefix}:token_runtime`,
      status: "fail",
      detail: `runtime response is not valid JSON: ${response.body.slice(0, 200)}`,
    });
    return results;
  }

  if (parsed.authenticated_agent_id !== spec.agentId) {
    results.push({
      name: `${prefix}:token_agent_id`,
      status: "fail",
      detail: `runtime resolved token to agent_id='${parsed.authenticated_agent_id}', expected '${spec.agentId}'`,
      remediation: `the token in ${spec.tokenFile} belongs to a different agent; re-mint via install-datacore-local.sh`,
    });
    return results;
  }

  const actualScopes = canonicalizeScopes((parsed.scopes ?? []).join(","));
  const expectedScopes = canonicalizeScopes(spec.expectedScopes);
  if (actualScopes !== expectedScopes) {
    results.push({
      name: `${prefix}:token_scopes`,
      status: "fail",
      detail: `runtime returned scopes {${actualScopes}} but install-script constants expect {${expectedScopes}}`,
      remediation: "re-mint via install-datacore-local.sh to align scopes",
    });
    return results;
  }

  results.push({
    name: `${prefix}:token_runtime`,
    status: "ok",
    detail: `runtime accepts the token; scopes {${actualScopes}} match install constants`,
  });
  return results;
}

export function checkContainerEnvToken(spec: {
  readonly containerName: string;
  readonly envVarName: string;
  readonly expectedTokenFile: string;
  readonly tokenKey: string;
  readonly runner: CommandRunner;
}): CheckResult {
  const expectedToken = safeEnvValue(spec.expectedTokenFile, spec.tokenKey);
  if (!expectedToken) {
    return {
      name: `${spec.containerName}:${spec.envVarName}_consistency`,
      status: "skip",
      detail: `cannot read expected token from ${spec.expectedTokenFile}`,
    };
  }
  const result = spec.runner(
    "docker",
    ["exec", spec.containerName, "sh", "-c", `echo "$${spec.envVarName}"`],
    { capture: true },
  );
  if (result.status !== 0) {
    return {
      name: `${spec.containerName}:${spec.envVarName}_consistency`,
      status: "fail",
      detail: `docker exec into ${spec.containerName} failed (exit ${result.status ?? "?"}): ${(result.stderr ?? "").trim().slice(0, 200)}`,
      remediation: `verify container ${spec.containerName} is running`,
    };
  }
  const actualToken = (result.stdout ?? "").trim();
  if (actualToken === expectedToken) {
    return {
      name: `${spec.containerName}:${spec.envVarName}_consistency`,
      status: "ok",
      detail: `container env matches ${relative(process.cwd(), spec.expectedTokenFile)}`,
    };
  }
  const svc = spec.containerName.replace(/-1$/, "").replace(/^datacore-local-/, "");
  return {
    name: `${spec.containerName}:${spec.envVarName}_consistency`,
    status: "fail",
    detail: `container has ${spec.envVarName}=${actualToken.slice(0, 16)}... but env file has ${expectedToken.slice(0, 16)}...`,
    remediation: `docker compose stop ${svc} && docker compose rm -f ${svc} && docker compose up -d ${svc} so env_file is re-read`,
  };
}
