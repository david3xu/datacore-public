#!/usr/bin/env bun
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import {
  EXIT_RUNTIME_UNREACHABLE,
  EXIT_USAGE_ERROR,
  EXIT_OK,
  type CliOptions,
  type ResolvedConfig,
  type StatusReport,
} from './status/contracts';
import { HelpRequested, helpText, parseOptions, resolveConfig } from './status/options';
import { buildReport, computeExitCode } from './status/report';
import { renderJson, renderText } from './status/render';
import { runWatchMode } from './status/watch';

export async function main(
  argv: readonly string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
): Promise<number> {
  let options: CliOptions;
  try {
    options = parseOptions(argv);
  } catch (error) {
    if (error instanceof HelpRequested) {
      console.log(helpText());
      return EXIT_OK;
    }
    console.error(errorMessage(error));
    console.error(helpText());
    return EXIT_USAGE_ERROR;
  }

  let config: ResolvedConfig;
  try {
    config = resolveConfig(env, options);
  } catch (error) {
    console.error(errorMessage(error));
    return EXIT_USAGE_ERROR;
  }

  if (options.watch) {
    return runWatchMode(config, options);
  }

  let report: StatusReport;
  try {
    report = await buildReport(config);
  } catch (error) {
    const message = errorMessage(error);
    console.error(`datacore-status: runtime read failed: ${message}`);
    return EXIT_RUNTIME_UNREACHABLE;
  }

  const rendered = config.json ? renderJson(report) : renderText(report);
  console.log(rendered);
  return computeExitCode(report);
}

if (import.meta.main) {
  process.exit(await main());
}
