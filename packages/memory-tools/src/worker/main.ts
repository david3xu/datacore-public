import { readOptionalString } from "@datacore/lifecycle-vocabulary";
import { buildAndWriteBriefing } from "./briefing.ts";
import {
  readTaskContext,
  runtimeToken,
  runtimeUrl,
  workerTimeout,
} from "./context.ts";
import { blockTask, completeTask } from "./task.ts";
import { errorMessage } from "@datacore/workspace-tooling/error-message";

const SUPPORTED_MEMORY_COMPRESSION_WORKER_MODES: ReadonlySet<string> = new Set(["deterministic"]);

function currentEnvironment(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  return env;
}

export async function main(_argv: readonly string[] = process.argv.slice(2), env = currentEnvironment()): Promise<number> {
  try {
    const mode = readOptionalString(env.DATACORE_MEMORY_COMPRESSION_MODE) || "deterministic";
    const taskType = readOptionalString(env.DATACORE_TASK_TYPE);
    if (taskType && taskType !== "memory.compression") {
      throw new Error(`DATACORE_TASK_TYPE must be "memory.compression", got "${taskType}".`);
    }
    const timeout = workerTimeout(env);
    const baseUrl = runtimeUrl(env);
    const token = runtimeToken(env);
    const context = readTaskContext(env);
    if (!SUPPORTED_MEMORY_COMPRESSION_WORKER_MODES.has(mode)) {
      throw new Error("Model-backed memory compression is not configured in this worker; use deterministic mode or route model egress through a supported Gateway-backed worker.");
    }
    const briefing = await buildAndWriteBriefing({ context, env, runtimeBaseUrl: baseUrl, token, timeout });
    const taskUpdate = await completeTask(briefing, { env, runtimeBaseUrl: baseUrl, token, timeout });
    console.log(JSON.stringify({ briefing, task_update: taskUpdate }));
    return 0;
  } catch (error) {
    const reason = errorMessage(error);
    console.error(`memory compression worker: ${reason}`);
    try {
      await blockTask(reason, {
        env,
        runtimeBaseUrl: runtimeUrl(env),
        token: runtimeToken(env),
        timeout: workerTimeout(env),
      });
    } catch {
      // blockTask already reports best-effort update failures.
    }
    return 1;
  }
}
