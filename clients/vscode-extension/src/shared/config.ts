import * as vscode from "vscode";

export const CONFIG_SECTION = "datacore";

export interface DatacoreClientConfig {
  readonly runtimeUrl: string;
  readonly tokenSet: boolean;
  readonly project: string;
}

export function readDatacoreConfig(): DatacoreClientConfig {
  const config = vscode.workspace.getConfiguration(CONFIG_SECTION);
  return {
    runtimeUrl: config.get<string>("runtimeUrl", "").trim(),
    tokenSet: config.get<string>("runtimeToken", "").trim().length > 0,
    project: config.get<string>("project", "").trim(),
  };
}

// Reads the Runtime bearer token value. This is deliberately separate from
// readDatacoreConfig so the secret never enters the display state object that
// is rendered in the webview or written to logs. The returned value is only
// ever placed into an Authorization header by the runtime HTTP layer.
export function readRuntimeToken(): string | undefined {
  const value = vscode.workspace
    .getConfiguration(CONFIG_SECTION)
    .get<string>("runtimeToken", "")
    .trim();
  return value.length > 0 ? value : undefined;
}
