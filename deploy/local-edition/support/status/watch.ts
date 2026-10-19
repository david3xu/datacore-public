import { errorMessage } from "@datacore/workspace-tooling/error-message";
import {
  TERMINAL_CLEAR_SEQUENCE,
  WATCH_TIMESTAMP_KEY,
  EXIT_RUNTIME_UNREACHABLE,
  type CliOptions,
  type ResolvedConfig,
  type StatusReport,
} from './contracts';
import { buildReport, computeExitCode } from './report';
import { renderText } from './render';

// -----------------------------------------------------------------------------
// Watch loop
// -----------------------------------------------------------------------------

export interface WatchEmitter {
  readonly onReport: (report: StatusReport, generatedAt: string) => void;
  readonly onError: (message: string, generatedAt: string) => void;
}

export interface WatchLoopOptions {
  readonly intervalMs: number;
  readonly maxIterations: number | null;
  readonly stopSignal: AbortSignal;
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  readonly nowIso?: () => string;
}

function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    if (signal.aborted) {
      clearTimeout(timer);
      resolve();
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export async function runWatchLoop(
  config: ResolvedConfig,
  loopOptions: WatchLoopOptions,
  emitter: WatchEmitter,
  buildOnce: (config: ResolvedConfig, nowMs?: number) => Promise<StatusReport> = buildReport,
): Promise<StatusReport | null> {
  const sleep = loopOptions.sleep ?? defaultSleep;
  const nowIso = loopOptions.nowIso ?? (() => new Date().toISOString());
  let lastReport: StatusReport | null = null;
  let iteration = 0;

  while (!loopOptions.stopSignal.aborted) {
    const generatedAt = nowIso();
    try {
      const report = await buildOnce(config);
      lastReport = report;
      emitter.onReport(report, generatedAt);
    } catch (error) {
      const message = errorMessage(error);
      emitter.onError(message, generatedAt);
    }

    iteration += 1;
    if (loopOptions.maxIterations !== null && iteration >= loopOptions.maxIterations) {
      break;
    }

    await sleep(loopOptions.intervalMs, loopOptions.stopSignal);
  }

  return lastReport;
}

function renderWatchHeader(intervalSeconds: number, generatedAt: string): string {
  return `datacore-status — refreshing every ${intervalSeconds}s (Ctrl-C to exit) — ${generatedAt}`;
}

function renderNdjsonLine(report: StatusReport, generatedAt: string): string {
  return JSON.stringify({ [WATCH_TIMESTAMP_KEY]: generatedAt, ...report });
}

function makeStdoutEmitter(options: CliOptions): WatchEmitter {
  if (options.json) {
    return {
      onReport: (report, generatedAt) => {
        console.log(renderNdjsonLine(report, generatedAt));
      },
      onError: (message, generatedAt) => {
        console.error(
          JSON.stringify({ [WATCH_TIMESTAMP_KEY]: generatedAt, error: message }),
        );
      },
    };
  }
  return {
    onReport: (report, generatedAt) => {
      process.stdout.write(TERMINAL_CLEAR_SEQUENCE);
      console.log(renderWatchHeader(options.intervalSeconds, generatedAt));
      console.log("");
      console.log(renderText(report));
    },
    onError: (message, generatedAt) => {
      console.error(`[${generatedAt}] datacore-status: runtime read failed: ${message}`);
    },
  };
}

export async function runWatchMode(config: ResolvedConfig, options: CliOptions): Promise<number> {
  const controller = new AbortController();
  const onStop = () => controller.abort();
  process.on("SIGINT", onStop);
  process.on("SIGTERM", onStop);
  try {
    const last = await runWatchLoop(
      config,
      {
        intervalMs: options.intervalSeconds * 1000,
        maxIterations: options.maxIterations,
        stopSignal: controller.signal,
      },
      makeStdoutEmitter(options),
    );
    return last !== null ? computeExitCode(last) : EXIT_RUNTIME_UNREACHABLE;
  } finally {
    process.off("SIGINT", onStop);
    process.off("SIGTERM", onStop);
  }
}
