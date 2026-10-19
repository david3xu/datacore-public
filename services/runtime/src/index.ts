import { log } from "./platform/logging/index.js";
import { startRuntimeServer } from "./app/server.js";
import { runCli, writeCliError } from "./transport/cli/index.js";

function runtimeArgv(): string[] {
  if (Bun.argv[1] === "run") {
    return Bun.argv.slice(3);
  }
  if (
    Bun.argv[1]?.startsWith("/$bunfs/") ||
    Bun.argv[1]?.endsWith(".ts") ||
    Bun.argv[1]?.endsWith(".js")
  ) {
    return Bun.argv.slice(2);
  }
  return Bun.argv.slice(1);
}

const cliExitCode = await (async (): Promise<number | null> => {
  try {
    return await runCli(runtimeArgv());
  } catch (error) {
    writeCliError(
      {
        stderr: (text: string): void => {
          process.stderr.write(text);
        },
        stdout: (text: string): void => {
          process.stdout.write(text);
        },
      },
      error,
    );
    process.exit(1);
  }
})();

if (cliExitCode !== null) {
  process.exit(cliExitCode);
}

const runtime = await startRuntimeServer();

log.info("runtime_started", { port: runtime.port });

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    log.info("runtime_shutdown_signal", { signal });
    await runtime.shutdown();
    process.exit(0);
  });
}
