import { readPositiveNumber } from "@datacore/lifecycle-vocabulary";
import { errorMessage } from "@datacore/workspace-tooling/error-message";

import {
  createRuntimeGraphWriter,
  DEFAULT_GRAPH_RUNTIME_TIMEOUT_SECONDS,
  type RuntimeGraphClientOptions,
} from "./runtime-mcp.ts";
import {
  writeGraphEventDraftsToRuntime,
  type GraphEventDraft,
  type GraphWritebackResult,
} from "./runtime-writeback.ts";
import { prettyJson } from "@datacore/workspace-tooling/json";

interface RootedGraphCliArgs {
  readonly project: string;
  readonly projectRoot: string;
  readonly root: string;
}

interface RootedGraphExtraction {
  readonly edges: readonly GraphEventDraft[];
  readonly nodes: readonly GraphEventDraft[];
}

function readArgValue(argv: readonly string[], name: string): string | undefined {
  const index = argv.indexOf(name);
  if (index === -1) return undefined;
  const value = argv[index + 1];
  return value && !value.startsWith("--") ? value : undefined;
}

export function requireArg(argv: readonly string[], name: string): string {
  const value = readArgValue(argv, name);
  if (!value) {
    throw new Error(`${name} is required.`);
  }
  return value;
}

function parseRootedGraphCliArgs(argv: readonly string[]): RootedGraphCliArgs {
  return {
    project: requireArg(argv, "--project"),
    projectRoot: requireArg(argv, "--project-root"),
    root: requireArg(argv, "--root"),
  };
}

export async function runRootedGraphCli(
  argv: readonly string[],
  name: "markdown" | "typescript",
  extract: (input: RootedGraphCliArgs) => RootedGraphExtraction,
): Promise<number> {
  let args: RootedGraphCliArgs;
  try {
    args = parseRootedGraphCliArgs(argv);
  } catch (error) {
    const message = errorMessage(error);
    console.error(name + " graph extractor: invalid input: " + message);
    return 2;
  }

  try {
    const extraction = extract(args);
    const writeback = await maybeWriteGraphDrafts(parseRuntimeWriteOptions(argv), [
      ...extraction.nodes,
      ...extraction.edges,
    ]);
    printJson({
      extractor: name,
      extraction,
      ...(writeback ? { writeback } : {}),
    });
    return 0;
  } catch (error) {
    const message = errorMessage(error);
    console.error(name + " graph extractor: failed: " + message);
    return 1;
  }
}

function parseTimeoutSeconds(argv: readonly string[]): number {
  const raw = readArgValue(argv, "--timeout");
  if (!raw) return DEFAULT_GRAPH_RUNTIME_TIMEOUT_SECONDS;
  const timeout = readPositiveNumber(raw);
  if (timeout === undefined) {
    throw new Error("--timeout must be a positive number.");
  }
  return timeout;
}

export function parseRuntimeWriteOptions(argv: readonly string[]): RuntimeGraphClientOptions | undefined {
  if (!argv.includes("--write-runtime")) {
    return undefined;
  }

  return {
    runtimeUrl: requireArg(argv, "--runtime-url"),
    timeoutSeconds: parseTimeoutSeconds(argv),
    token: readArgValue(argv, "--token"),
  };
}

export async function maybeWriteGraphDrafts(
  runtimeOptions: RuntimeGraphClientOptions | undefined,
  drafts: readonly GraphEventDraft[],
): Promise<GraphWritebackResult | undefined> {
  if (!runtimeOptions) {
    return undefined;
  }

  return await writeGraphEventDraftsToRuntime(
    createRuntimeGraphWriter(runtimeOptions),
    drafts,
  );
}

export function printJson(value: unknown): void {
  console.log(prettyJson(value));
}
