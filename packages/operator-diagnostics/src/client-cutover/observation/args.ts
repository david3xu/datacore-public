import { join } from "node:path";
import { parseOptionValues } from "../../cli-args.ts";
import { DEFAULT_PLATFORM_ROOT, DEFAULT_WORKSPACE_ROOT } from "../../paths.ts";
import type { ObservationOptions } from "./types";

export function parseObservationOptions(argv: readonly string[]): ObservationOptions {
  const values = parseOptionValues(argv);
  const runtimeUrl = values["--runtime-url"];
  if (!runtimeUrl) {
    throw new Error("--runtime-url must be set explicitly.");
  }
  const platformRoot = values["--platform-root"] ?? DEFAULT_PLATFORM_ROOT;
  return {
    workspaceRoot: values["--workspace-root"] ?? DEFAULT_WORKSPACE_ROOT,
    platformRoot,
    runtimeUrl,
    probeEvents: values["--probe-events"],
    outDir: values["--out-dir"] ?? join(platformRoot, ".tmp", "ready1-observation"),
    docOut: values["--doc-out"] ?? join(platformRoot, "docs", "operations", "dcp-ready1-parallel-observation.md"),
  };
}
