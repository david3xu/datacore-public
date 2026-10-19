import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { updateLocalEdition } from "./update-datacore-local";
import type { CommandRunner } from "./local-process";

function createUpdateFixture(): {
  readonly bundleDir: string;
  readonly calls: string[];
  readonly previousDir: string;
  readonly runner: CommandRunner;
} {
  const root = mkdtempSync(join(tmpdir(), "datacore-update-local-"));
  const bundleDir = join(root, "new-bundle");
  const previousDir = join(root, "previous-bundle");
  const previousGenerated = join(previousDir, "generated");
  const calls: string[] = [];
  mkdirSync(bundleDir, { recursive: true });
  mkdirSync(previousGenerated, { recursive: true });

  writeFileSync(join(previousDir, ".env"), "DATACORE_HOME=/tmp/previous\n", "utf8");
  // The freshly-built new bundle ships a template; the upgrade merge seeds the
  // new .env from it. DATACORE_RUNTIME_LOOKUP_TIMEOUT_SECONDS is a key the
  // previous .env lacks, exercising the B7 new-key-introduction path.
  writeFileSync(
    join(bundleDir, ".env.example"),
    "DATACORE_HOME=change-me-home\nDATACORE_RUNTIME_LOOKUP_TIMEOUT_SECONDS=30\n",
    "utf8",
  );
  for (const file of [
    "coordinator.env",
    "gateway.env",
    "client-tokens.env",
    "claude-desktop.mcp.json",
    "azure-cli.env",
  ]) {
    writeFileSync(join(previousGenerated, file), `${file}=preserved\n`, "utf8");
  }

  const runner: CommandRunner = (command, args) => {
    calls.push([command, ...args].join(" "));
    return { status: 0 };
  };

  return { bundleDir, calls, previousDir, runner };
}

describe("update-datacore-local.sh", () => {
  test("carries Azure CLI configuration forward before reinstalling", async () => {
    const { bundleDir, calls, previousDir, runner } = createUpdateFixture();
    try {
      await updateLocalEdition(bundleDir, previousDir, runner, {
        installLocalEdition: async (dir) => {
          calls.push(`installLocalEdition ${dir}`);
        },
      });
      const mergedEnv = readFileSync(join(bundleDir, ".env"), "utf8");
      expect(mergedEnv).toContain("DATACORE_HOME=/tmp/previous");
      expect(mergedEnv).toContain("DATACORE_RUNTIME_LOOKUP_TIMEOUT_SECONDS=30");
      expect(readFileSync(join(bundleDir, "generated", "azure-cli.env"), "utf8")).toBe("azure-cli.env=preserved\n");
      expect(readFileSync(join(bundleDir, "generated", "coordinator.env"), "utf8")).toBe("coordinator.env=preserved\n");
      expect(calls).toContain(`installLocalEdition ${bundleDir}`);
    } finally {
      rmSync(resolve(bundleDir, ".."), { force: true, recursive: true });
    }
  });

  test("does not create azure-cli.env when the previous bundle did not have one", async () => {
    const { bundleDir, previousDir, runner } = createUpdateFixture();
    try {
      rmSync(join(previousDir, "generated", "azure-cli.env"));
      await updateLocalEdition(bundleDir, previousDir, runner, {
        installLocalEdition: async () => undefined,
      });
      expect(existsSync(join(bundleDir, "generated", "azure-cli.env"))).toBe(false);
    } finally {
      rmSync(resolve(bundleDir, ".."), { force: true, recursive: true });
    }
  });

  test("does not carry a stale worker registry forward, so catalog changes reach an upgrade", async () => {
    // Registry regeneration on upgrade is owned by installLocalEdition, which
    // update delegates to at the end of its own work. install-datacore-local.ts
    // calls writeAzureWorkerRegistry (regenerating `workers` wholly from
    // AI_WORKER_CATALOG) and then upsertLifecycleOperatorWorker (re-adding the
    // separate lifecycle-operator identity that the wholesale rewrite drops).
    // Both are required and they run in that order.
    //
    // The thing that makes that reach an upgrade is this file's omission:
    // azure-worker-registry.json is deliberately NOT in PRESERVED_GENERATED_FILES.
    // If it were preserved, the previous install's registry would be copied into
    // the new bundle and a catalog change -- a registry flag flip, a new family, a
    // model alias change -- would never propagate to an existing install. Adding it
    // to that list would look like reasonable operator-state preservation and
    // would silently strand every future catalog change, so it is locked here.
    const { bundleDir, calls, previousDir, runner } = createUpdateFixture();
    try {
      // A stale registry naming a family that no longer registers.
      writeFileSync(
        join(previousDir, "generated", "azure-worker-registry.json"),
        JSON.stringify({ workers: [{ agent_id: "codex@azure-gpt-5.4", token: "stale" }] }),
        "utf8",
      );

      await updateLocalEdition(bundleDir, previousDir, runner, {
        installLocalEdition: async (dir) => {
          // Assert ordering: by the time install runs, the preserve loop has
          // finished, so install's regenerated registry is the last writer.
          calls.push(`installLocalEdition ${dir}`);
        },
      });

      // The stale registry was not copied into the new bundle. Whatever install
      // writes is therefore authoritative rather than merged with old state.
      expect(existsSync(join(bundleDir, "generated", "azure-worker-registry.json"))).toBe(false);

      // Files that ARE operator state still come forward, so this is an omission
      // specific to the registry rather than the preserve step being broken.
      expect(readFileSync(join(bundleDir, "generated", "client-tokens.env"), "utf8")).toContain("preserved");

      // And the delegation that owns regeneration actually happened.
      expect(calls).toContain(`installLocalEdition ${bundleDir}`);
    } finally {
      rmSync(resolve(bundleDir, ".."), { force: true, recursive: true });
    }
  });

  test("upgrade merge introduces new template keys while preserving operator secrets (B7)", async () => {
    const { bundleDir, previousDir, runner } = createUpdateFixture();
    try {
      // The previous .env carries an operator secret + a customized value the
      // new template still defines, but lacks a key the new template adds.
      writeFileSync(
        join(previousDir, ".env"),
        "DATACORE_HOME=/srv/datacore\nPOSTGRES_PASSWORD=operator-secret-pw\n",
        "utf8",
      );
      writeFileSync(
        join(bundleDir, ".env.example"),
        "DATACORE_HOME=change-me-home\nPOSTGRES_PASSWORD=change-me-generate-a-password\nDATACORE_RUNTIME_LOOKUP_TIMEOUT_SECONDS=30\n",
        "utf8",
      );
      await updateLocalEdition(bundleDir, previousDir, runner, {
        installLocalEdition: async () => undefined,
      });
      const merged = readFileSync(join(bundleDir, ".env"), "utf8");
      // operator secret preserved (the existing Postgres volume still opens)
      expect(merged).toContain("POSTGRES_PASSWORD=operator-secret-pw");
      // operator-customized value preserved
      expect(merged).toContain("DATACORE_HOME=/srv/datacore");
      // new template key introduced on upgrade (the B7 regression)
      expect(merged).toContain("DATACORE_RUNTIME_LOOKUP_TIMEOUT_SECONDS=30");
      // the template's placeholder secret did NOT overwrite the inherited one
      expect(merged).not.toContain("change-me-generate-a-password");
    } finally {
      rmSync(resolve(bundleDir, ".."), { force: true, recursive: true });
    }
  });

  test("migrates stale Local Edition project labels in Claude and Codex configs", async () => {
    const root = mkdtempSync(join(tmpdir(), "datacore-update-local-"));
    const home = join(root, "home");
    const installRoot = join(root, "Applications", "datacore-local");
    const previousDir = join(installRoot, "datacore-local-edition-0.1.12");
    const bundleDir = join(installRoot, "datacore-local-edition-0.1.13");
    const previousGenerated = join(previousDir, "generated");
    const previousHome = process.env.HOME;
    mkdirSync(bundleDir, { recursive: true });
    mkdirSync(previousGenerated, { recursive: true });
    mkdirSync(join(home, ".codex"), { recursive: true });
    writeFileSync(join(previousDir, ".env"), "DATACORE_HOME=/tmp/previous\n", "utf8");
    writeFileSync(join(bundleDir, ".env.example"), "DATACORE_HOME=change-me-home\n", "utf8");
    writeFileSync(join(previousGenerated, "client-tokens.env"), "client-tokens.env=preserved\n", "utf8");
    writeFileSync(
      join(home, ".claude.json"),
      JSON.stringify(
        {
          projects: {
            [previousDir]: {
              mcpServers: {
                datacore: {
                  url: "http://127.0.0.1:53123/mcp",
                },
              },
            },
          },
        },
        null,
        2,
      ),
      "utf8",
    );
    writeFileSync(
      join(home, ".codex", "config.toml"),
      [
        `[projects.${JSON.stringify(previousDir)}]`,
        'trust_level = "trusted"',
        "",
        "[mcp_servers.datacore]",
        'url = "http://127.0.0.1:53123/mcp"',
        "",
      ].join("\n"),
      "utf8",
    );

    try {
      process.env.HOME = home;
      await updateLocalEdition(bundleDir, previousDir, () => ({ status: 0 }), {
        installLocalEdition: async () => undefined,
      });
      const claudeConfig = JSON.parse(readFileSync(join(home, ".claude.json"), "utf8")) as {
        projects: Record<string, unknown>;
      };
      expect(claudeConfig.projects[previousDir]).toBeUndefined();
      expect(claudeConfig.projects[bundleDir]).toBeDefined();
      const codexConfig = readFileSync(join(home, ".codex", "config.toml"), "utf8");
      expect(codexConfig).not.toContain(previousDir);
      expect(codexConfig).toContain(`[projects.${JSON.stringify(bundleDir)}]`);
    } finally {
      if (previousHome === undefined) delete process.env.HOME;
      else process.env.HOME = previousHome;
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("requires the previous path to be a directory", async () => {
    const root = mkdtempSync(join(tmpdir(), "datacore-update-local-"));
    const bundleDir = join(root, "new-bundle");
    const previousDir = join(root, "previous-bundle");
    mkdirSync(bundleDir, { recursive: true });
    writeFileSync(previousDir, "not a directory\n", "utf8");
    try {
      await expect(updateLocalEdition(bundleDir, previousDir, () => ({ status: 0 }))).rejects.toThrow(
        `Previous Local Edition directory not found: ${previousDir}`,
      );
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });
});
