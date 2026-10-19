import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, test } from "bun:test";

import {
  applyRotationPlan,
  buildRotationPlan,
  expandProviderKeyUpdates,
  parseRotateArgv,
  rotateProviderKeys,
} from "./rotate-provider-keys";

const tmpRoots: string[] = [];

function makeBundleDir(): string {
  const root = join(import.meta.dir, ".tmp-rotate-test", `${Date.now()}-${Math.random().toString(16).slice(2)}`);
  mkdirSync(join(root, "generated"), { recursive: true });
  const bundleEnv = [
    "DATACORE_HOME=/tmp/datacore-home",
    "DATACORE_LITELLM_MASTER_KEY=old-master",
    "DATACORE_LITELLM_PORT=44000",
    "DATACORE_COST_MIDDLEWARE_PORT=44100",
    "DATACORE_AZURE_OPENAI_API_KEY=old-azure",
  ].join("\n");
  const azureEnv = [
    "DATACORE_LITELLM_API_KEY=old-master",
    "DATACORE_AZURE_OPENAI_API_KEY=old-azure",
  ].join("\n");
  Bun.write(join(root, ".env"), bundleEnv);
  Bun.write(join(root, "generated/azure-cli.env"), azureEnv);
  tmpRoots.push(root);
  return root;
}

afterEach(() => {
  for (const root of tmpRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe("rotate-provider-keys", () => {
  test("expandProviderKeyUpdates mirrors master key into DATACORE_LITELLM_API_KEY", () => {
    expect(
      expandProviderKeyUpdates({ DATACORE_LITELLM_MASTER_KEY: "new-master" }),
    ).toEqual({
      DATACORE_LITELLM_MASTER_KEY: "new-master",
      DATACORE_LITELLM_API_KEY: "new-master",
    });
  });

  test("buildRotationPlan lists both env files for azure + master rotation", () => {
    const bundleDir = makeBundleDir();
    const plan = buildRotationPlan(
      bundleDir,
      {
        DATACORE_LITELLM_MASTER_KEY: "new-master",
        DATACORE_AZURE_OPENAI_API_KEY: "new-azure",
      },
      { restart: true },
    );
    expect(plan.fileChanges.map((c) => c.path)).toEqual([
      join(bundleDir, ".env"),
      join(bundleDir, "generated/azure-cli.env"),
    ]);
    expect(plan.restartSteps.length).toBeGreaterThan(0);
  });

  test("applyRotationPlan writes backups and new values", () => {
    const bundleDir = makeBundleDir();
    const plan = buildRotationPlan(bundleDir, { DATACORE_AZURE_OPENAI_API_KEY: "rotated-azure" }, { restart: false });
    applyRotationPlan(plan, { mode: "apply", restart: false, now: () => new Date("2026-06-13T12:00:00.000Z") });
    expect(readFileSync(join(bundleDir, ".env"), "utf8")).toContain("DATACORE_AZURE_OPENAI_API_KEY=rotated-azure");
    expect(readFileSync(join(bundleDir, "generated/azure-cli.env"), "utf8")).toContain(
      "DATACORE_AZURE_OPENAI_API_KEY=rotated-azure",
    );
    expect(existsSync(join(bundleDir, ".env.bak-2026-06-13T12-00-00-000Z"))).toBe(true);
  });

  test("parseRotateArgv accepts --set and --generate-litellm-master-key", () => {
    const parsed = parseRotateArgv([
      "--set",
      "DATACORE_AZURE_OPENAI_API_KEY=abc",
      "--generate-litellm-master-key",
      "--restart",
    ]);
    expect(parsed.updates.DATACORE_AZURE_OPENAI_API_KEY).toBe("abc");
    expect(parsed.generateLitellmMasterKey).toBe(true);
    expect(parsed.restart).toBe(true);
  });

  test("rotateProviderKeys dry-run does not mutate env files", async () => {
    const bundleDir = makeBundleDir();
    const before = readFileSync(join(bundleDir, ".env"), "utf8");
    await rotateProviderKeys(
      bundleDir,
      { DATACORE_AZURE_OPENAI_API_KEY: "dry-run-only" },
      { mode: "dry-run", restart: false },
    );
    expect(readFileSync(join(bundleDir, ".env"), "utf8")).toBe(before);
  });
});
