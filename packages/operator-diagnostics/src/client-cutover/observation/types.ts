import type { JsonObject } from "../../json.ts";

export interface ObservationOptions {
  readonly workspaceRoot: string;
  readonly platformRoot: string;
  readonly runtimeUrl: string;
  readonly probeEvents?: string;
  readonly outDir: string;
  readonly docOut: string;
  readonly now?: Date;
  readonly probeReady?: (url: string) => Promise<JsonObject>;
}

export interface ObservationResult {
  readonly outPath: string;
  readonly docOut: string;
  readonly observation: JsonObject;
}
