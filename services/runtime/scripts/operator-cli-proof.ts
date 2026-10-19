#!/usr/bin/env bun

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const REPO = join(import.meta.dir, "..");
const WORKSPACE = mkdtempSync(join(REPO, ".tmp-cli-proof-"));
const IMAGE = process.env.DATACORE_CLI_IMAGE ?? "datacore:dev";
const COMPOSE_IMAGE =
  "docker/compose-bin@sha256:6d7c88928df9682427c7d5d0107be041e499c0f5a46760b2330274d1173faa48";
const API_KEY = `cli-proof-${Date.now()}`;
const ENC_KEY = `cli-enc-${Date.now()}`;
const PG_PASSWORD = `cli-pg-${Date.now()}`;
const BASE_URL = "http://localhost:43123";
const COMPOSE_FILE = "docker-compose.yml";

async function run(
  cmd: string[],
  options: { cwd?: string; stdin?: string } = {},
): Promise<{ code: number; stderr: string; stdout: string }> {
  const proc = Bun.spawn(cmd, {
    cwd: options.cwd,
    stdin: options.stdin ? "pipe" : undefined,
    stdout: "pipe",
    stderr: "pipe",
  });
  if (options.stdin) {
    const writer = proc.stdin?.writer();
    if (writer) {
      await writer.write(new TextEncoder().encode(options.stdin));
      await writer.close();
    }
  }
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { code, stderr, stdout };
}

async function composeVersionAvailable(command: string[]): Promise<boolean> {
  try {
    const result = await run(command);
    return result.code === 0;
  } catch {
    return false;
  }
}

async function compose(
  args: string[],
  options: { cwd?: string; stdin?: string } = {},
): Promise<{ code: number; stderr: string; stdout: string }> {
  if (await composeVersionAvailable(["docker", "compose", "version"])) {
    return run(["docker", "compose", "-f", COMPOSE_FILE, ...args], options);
  }

  if (await composeVersionAvailable(["docker-compose", "version"])) {
    return run(["docker-compose", "-f", COMPOSE_FILE, ...args], options);
  }

  return run(
    [
      "docker",
      "run",
      "--rm",
      "--entrypoint",
      "/docker-compose",
      "-v",
      "/var/run/docker.sock:/var/run/docker.sock",
      "-v",
      `${options.cwd ?? WORKSPACE}:/workspace`,
      "-w",
      "/workspace",
      COMPOSE_IMAGE,
      "-f",
      `/workspace/${COMPOSE_FILE}`,
      ...args,
    ],
    options,
  );
}

async function waitForReady(): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    try {
      const [health, ready] = await Promise.all([
        fetch(`${BASE_URL}/health`),
        fetch(`${BASE_URL}/ready`),
      ]);
      if (health.status === 200 && ready.status === 200) {
        return;
      }
    } catch {
      // keep polling
    }
    await Bun.sleep(1000);
  }
  throw new Error("Timed out waiting for Datacore CLI proof stack to become ready.");
}

async function main(): Promise<void> {
  const envExample = readFileSync(join(REPO, ".env.example"), "utf8")
    .replace(/^DATACORE_IMAGE=.*$/m, `DATACORE_IMAGE=${IMAGE}`)
    .replace("DATACORE_HTTP_API_KEY=change-me-generate-a-secret", `DATACORE_HTTP_API_KEY=${API_KEY}`)
    .replace("DATACORE_ENCRYPTION_KEY=change-me-generate-a-secret", `DATACORE_ENCRYPTION_KEY=${ENC_KEY}`)
    .replace("POSTGRES_PASSWORD=change-me-generate-a-password", `POSTGRES_PASSWORD=${PG_PASSWORD}`)
    .replace(
      "DATACORE_DATABASE_URL=postgres://datacore:change-me-generate-a-password@postgres:5432/datacore",
      `DATACORE_DATABASE_URL=postgres://datacore:${PG_PASSWORD}@postgres:5432/datacore`,
    );
  writeFileSync(join(WORKSPACE, ".env"), envExample, "utf8");
  writeFileSync(
    join(WORKSPACE, "docker-compose.yml"),
    readFileSync(join(REPO, "deploy/compose/docker-compose.example.yml"), "utf8"),
    "utf8",
  );

  console.log(`operator-cli-proof: image=${IMAGE}`);
  let stackUp = false;
  try {
    const up = await compose(["up", "-d"], { cwd: WORKSPACE });
    if (up.code !== 0) {
      throw new Error(`docker compose up failed: ${up.stderr || up.stdout}`);
    }
    stackUp = true;
    await waitForReady();

    const created = await fetch(`${BASE_URL}/api/v1/events`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${API_KEY}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        content: "operator cli proof marker",
        project: "cli-proof",
        source: "operator-cli-proof",
        type: "note",
      }),
    });
    if (created.status !== 201) {
      throw new Error(`Failed to seed event for export-events proof: ${created.status}`);
    }

    const status = await compose(["exec", "-T", "datacore", "/app/datacore", "status"], {
      cwd: WORKSPACE,
    });
    if (status.code !== 0 || !status.stdout.includes('"status": "ok"')) {
      throw new Error(`status failed: ${status.stderr || status.stdout}`);
    }

    const migrate = await compose(["exec", "-T", "datacore", "/app/datacore", "migrate"], {
      cwd: WORKSPACE,
    });
    if (migrate.code !== 0 || !migrate.stdout.includes('"schema_version": 1')) {
      throw new Error(`migrate failed: ${migrate.stderr || migrate.stdout}`);
    }

    const exportEvents = await compose(
      [
        "exec",
        "-T",
        "datacore",
        "/app/datacore",
        "export-events",
        "--project=cli-proof",
        "--source=operator-cli-proof",
        "--limit=10",
      ],
      { cwd: WORKSPACE },
    );
    if (exportEvents.code !== 0 || !exportEvents.stdout.includes("operator cli proof marker")) {
      throw new Error(`export-events failed: ${exportEvents.stderr || exportEvents.stdout}`);
    }

    const rotate = await compose(
      [
        "exec",
        "-T",
        "datacore",
        "sh",
        "-lc",
        "printf 'DATACORE_HTTP_API_KEY=old\\nDATACORE_ENCRYPTION_KEY=old\\nPOSTGRES_PASSWORD=old\\nDATACORE_DATABASE_URL=postgres://datacore:old@postgres:5432/datacore\\n' > /tmp/rotate.env && /app/datacore rotate-key --key POSTGRES_PASSWORD --env-file /tmp/rotate.env && cat /tmp/rotate.env",
      ],
      { cwd: WORKSPACE },
    );
    if (
      rotate.code !== 0 ||
      rotate.stdout.includes("POSTGRES_PASSWORD=old") ||
      rotate.stdout.includes("postgres://datacore:old@postgres:5432/datacore")
    ) {
      throw new Error(`rotate-key failed: ${rotate.stderr || rotate.stdout}`);
    }

    const diagnose = await compose(
      [
        "exec",
        "-T",
        "datacore",
        "sh",
        "-lc",
        [
          "printf '%s\\n' '{\"msg\":\"diagnose_proof\",\"authorization\":\"Bearer " + API_KEY + "\",\"content\":\"operator cli proof marker\",\"detail\":\"postgres=" + PG_PASSWORD + "\"}' > /var/lib/datacore/datacore.log",
          "/app/datacore diagnose --output /tmp/diagnose.tar.gz",
          "mkdir -p /tmp/diagnose-extract",
          "tar -xzf /tmp/diagnose.tar.gz -C /tmp/diagnose-extract",
          "root=\"$(find /tmp/diagnose-extract -mindepth 1 -maxdepth 1 -type d | head -n 1)\"",
          "test -n \"$root\"",
          "! grep -R -F \"" + API_KEY + "\" \"$root\"",
          "! grep -R -F \"" + ENC_KEY + "\" \"$root\"",
          "! grep -R -F \"" + PG_PASSWORD + "\" \"$root\"",
          "! grep -R -F \"operator cli proof marker\" \"$root\"",
        ].join(" && "),
      ],
      { cwd: WORKSPACE },
    );
    if (diagnose.code !== 0) {
      throw new Error(`diagnose failed: ${diagnose.stderr || diagnose.stdout}`);
    }

    console.log("operator-cli-proof: status, migrate, export-events, rotate-key, and diagnose all passed against the compose stack.");
  } finally {
    if (stackUp) {
      await compose(["down", "-v"], { cwd: WORKSPACE });
    }
    rmSync(WORKSPACE, { force: true, recursive: true });
  }
}

main().catch((error) => {
  console.error("operator-cli-proof failed:", error);
  process.exit(1);
});
