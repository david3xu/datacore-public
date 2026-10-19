#!/usr/bin/env bun

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import {
  allocateLoopbackPort,
  LOCAL_LOOPBACK_HOST,
} from "@datacore/workspace-tooling/loopback";

interface BootstrapOutput {
  readonly runtime_url: string;
  readonly server_name: string;
  readonly scope: string;
  readonly project_root: string;
  readonly artifacts_dir: string;
  readonly mcp_config_path: string;
  readonly claude_code_agent: {
    readonly agent_id: string;
    readonly token?: string;
  };
  readonly review_agent: {
    readonly agent_id: string;
  };
}

function run(command: string[], options: {
  readonly cwd?: string;
  readonly stdin?: string;
  readonly tolerateFailure?: boolean;
} = {}): { readonly exitCode: number; readonly stdout: string; readonly stderr: string } {
  const proc = Bun.spawnSync(command, {
    cwd: options.cwd,
    stdin: options.stdin ? new TextEncoder().encode(options.stdin) : undefined,
    stderr: "pipe",
    stdout: "pipe",
  });

  const result = {
    exitCode: proc.exitCode,
    stdout: proc.stdout.toString("utf8"),
    stderr: proc.stderr.toString("utf8"),
  };

  if (proc.exitCode !== 0 && options.tolerateFailure !== true) {
    throw new Error(
      [command.join(" "), result.stdout.trim(), result.stderr.trim()]
        .filter((line) => line.length > 0)
        .join("\n"),
    );
  }

  return result;
}

function parseJson<T>(raw: string): T {
  return JSON.parse(raw) as T;
}

function envValue(envPath: string, key: string): string {
  for (const line of readFileSync(envPath, "utf8").split("\n")) {
    if (line.startsWith(`${key}=`)) {
      return line.split("=", 2)[1] ?? "";
    }
  }
  throw new Error(`Missing ${key} in ${envPath}.`);
}

async function waitForHealth(url: string): Promise<void> {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const probe = run(["curl", "-fsS", url], { tolerateFailure: true });
    if (probe.exitCode === 0) {
      return;
    }
    await Bun.sleep(250);
  }
  throw new Error(`Timed out waiting for ${url}.`);
}

async function waitForClaudeMcpConnection(projectRoot: string, serverName: string): Promise<{
  readonly exitCode: number;
  readonly stderr: string;
  readonly stdout: string;
}> {
  let lastResult = {
    exitCode: 1,
    stderr: "",
    stdout: "",
  };

  for (let attempt = 0; attempt < 20; attempt += 1) {
    lastResult = run(
      ["claude", "mcp", "get", serverName],
      {
        cwd: projectRoot,
        tolerateFailure: true,
      },
    );
    if (lastResult.exitCode === 0 && lastResult.stdout.includes("Connected")) {
      return lastResult;
    }
    await Bun.sleep(1_000);
  }

  return lastResult;
}

async function main(): Promise<number> {
  const projectRoot = process.cwd();
  mkdirSync(join(projectRoot, ".tmp"), { recursive: true });

  const envPath = join(projectRoot, ".env");
  const postgresPassword = envValue(envPath, "POSTGRES_PASSWORD");
  const network = run([
    "docker",
    "inspect",
    "datacore-postgres",
    "--format",
    "{{range $name, $_ := .NetworkSettings.Networks}}{{$name}}{{end}}",
  ]).stdout.trim();
  const pgProxyPort = 55433;
  const runtimePort = await allocateLoopbackPort();

  run(["docker", "rm", "-f", "datacore-bootstrap-pg-proxy"], { tolerateFailure: true });
  run([
    "docker",
    "run",
    "-d",
    "--rm",
    "--name",
    "datacore-bootstrap-pg-proxy",
    "--network",
    network,
    "-p",
    `${LOCAL_LOOPBACK_HOST}:${pgProxyPort}:5432`,
    "alpine/socat",
    "-d",
    "TCP-LISTEN:5432,fork,reuseaddr",
    "TCP:datacore-postgres:5432",
  ]);

  const runtimeLogPath = join(projectRoot, ".tmp", "claude-code-bootstrap-proof-runtime.log");
  const runtime = Bun.spawn(
    ["bun", "run", "start"],
    {
      cwd: projectRoot,
      env: {
        ...process.env,
        DATACORE_DATABASE_URL: `postgres://datacore:${postgresPassword}@${LOCAL_LOOPBACK_HOST}:${pgProxyPort}/datacore`,
        DATACORE_HTTP_PORT: String(runtimePort),
        DATACORE_LOG_FILE: runtimeLogPath,
      } as Record<string, string>,
      stderr: "pipe",
      stdout: "pipe",
    },
  );

  try {
    await waitForHealth(`http://${LOCAL_LOOPBACK_HOST}:${runtimePort}/health`);

    const bootstrap = run(
      [
        "bun",
        "run",
        "scripts/bootstrap-claude-code.ts",
        "--replace-existing",
        "--server-name=datacore-runtime-proof",
        `--runtime-url=http://${LOCAL_LOOPBACK_HOST}:${runtimePort}/mcp`,
        "--output=.tmp/claude-code-bootstrap.json",
      ],
      { cwd: projectRoot },
    );
    const bootstrapOutput = parseJson<BootstrapOutput>(bootstrap.stdout);

    const claudeHealth = await waitForClaudeMcpConnection(projectRoot, bootstrapOutput.server_name);
    writeFileSync(
      join(projectRoot, ".tmp", "claude-code-bootstrap-health.txt"),
      `${claudeHealth.stdout}${claudeHealth.stderr}`,
      "utf8",
    );
    const marker = `claude bootstrap proof marker ${Date.now()}`;
    const taskId = `claude-bootstrap-${Date.now()}`;
    const project = "ai-bootstrap-proof";
    const prompt = [
      `Use the available Datacore Runtime MCP tools to do exactly four actions in order for project ${project}:`,
      `1. log a note event with source claude-code and content "${marker}"`,
      `2. search for "${marker}" in that project`,
      `3. request warm start for agent claude-code in that project`,
      `4. start a task with source claude-code, task_id "${taskId}", summary "Bootstrap proof task", assigned_to "${bootstrapOutput.review_agent.agent_id}", project "${project}"`,
      `After the tool calls, reply with a compact JSON object containing keys logged, found, warm_started, task_created.`,
    ].join("\n");

    const claude = run(
      [
        "claude",
        "-p",
        "--strict-mcp-config",
        "--mcp-config",
        bootstrapOutput.mcp_config_path,
      ],
      {
        cwd: projectRoot,
        stdin: prompt,
        tolerateFailure: true,
      },
    );

    writeFileSync(
      join(projectRoot, ".tmp", "claude-code-bootstrap-proof-output.txt"),
      `${claude.stdout}${claude.stderr}`,
      "utf8",
    );

    if (claude.exitCode !== 0) {
      const combinedClaudeOutput = `${claude.stdout}\n${claude.stderr}`.trim();
      const quotaBlocked = combinedClaudeOutput.includes("You've hit your limit");
      process.stdout.write(
        `${JSON.stringify(
          {
            status: "blocked",
            reason: quotaBlocked
              ? "Claude Code quota window blocked the end-to-end prompt proof."
              : claudeHealth.exitCode === 0 && claudeHealth.stdout.includes("Connected")
                ? "Claude Code proof call failed before Runtime verification completed."
                : "Claude Code proof call failed, and MCP preflight also did not report the temporary Runtime server as connected.",
            bootstrap_output_path: join(projectRoot, ".tmp", "claude-code-bootstrap.json"),
            claude_health_path: join(projectRoot, ".tmp", "claude-code-bootstrap-health.txt"),
            claude_output_path: join(projectRoot, ".tmp", "claude-code-bootstrap-proof-output.txt"),
            claude_health_stdout: claudeHealth.stdout.trim(),
            claude_health_stderr: claudeHealth.stderr.trim(),
            claude_stdout: claude.stdout.trim(),
            stderr: claude.stderr.trim(),
            runtime_url: bootstrapOutput.runtime_url,
          },
          null,
          2,
        )}\n`,
      );
      return 2;
    }

    const token = bootstrapOutput.claude_code_agent.token ?? "";
    const baseUrl = bootstrapOutput.runtime_url.replace(/\/mcp$/, "/api/v1");
    const search = run([
      "curl",
      "-fsS",
      `${baseUrl}/search?q=${encodeURIComponent(marker)}&project=${project}`,
      "-H",
      `Authorization: Bearer ${token}`,
    ]);
    const tasks = run([
      "curl",
      "-fsS",
      `${baseUrl}/tasks?project=${project}&task_id=${taskId}&limit=5`,
      "-H",
      `Authorization: Bearer ${token}`,
    ]);

    process.stdout.write(
      `${JSON.stringify(
        {
          status: "ok",
          runtime_url: bootstrapOutput.runtime_url,
          bootstrap_output_path: join(projectRoot, ".tmp", "claude-code-bootstrap.json"),
          claude_health_path: join(projectRoot, ".tmp", "claude-code-bootstrap-health.txt"),
          claude_health_stdout: claudeHealth.stdout.trim(),
          claude_output_path: join(projectRoot, ".tmp", "claude-code-bootstrap-proof-output.txt"),
          claude_stdout: claude.stdout.trim(),
          search: parseJson(search.stdout),
          tasks: parseJson(tasks.stdout),
        },
        null,
        2,
      )}\n`,
    );
    return 0;
  } finally {
    run(["claude", "mcp", "remove", "datacore-runtime-proof", "-s", "local"], {
      tolerateFailure: true,
    });
    runtime.kill();
    run(["docker", "rm", "-f", "datacore-bootstrap-pg-proxy"], { tolerateFailure: true });
  }
}

try {
  process.exitCode = await main();
} catch (error) {
  const message = errorMessage(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
}
