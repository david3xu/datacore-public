import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  litellmModelListFromCatalog,
  renderLitellmConfigYaml,
  writeLitellmConfig,
  writeLitellmEnv,
} from "../src/generate-litellm-config";
import {
  AZURE_MODEL_ALIASES,
  AZURE_MODEL_DEPLOYMENTS,
} from "@datacore/platform-contracts/ai-worker-catalog";

// Each deployed model is exposed under exactly two names: its canonical alias and
// its bare Azure deployment name.
const NAMES_PER_MODEL = 2;

describe("generate-litellm-config", () => {
  test("model list exposes every deployed model under both its alias and deployment name", () => {
    const entries = litellmModelListFromCatalog();
    // Each deployed model is exposed under BOTH names its callers use:
    // the canonical alias (claude-azure, /v1/messages) AND the bare
    // Azure deployment name (codex/copilot, /responses). gpt-5.5 is the
    // load-bearing case: copilot sends the deployment name "gpt-5.5" on the
    // wire, and a config that only knew the alias "azure-gpt-5.5" reproduced
    // the 400/404 "Invalid model name" / "model not found" on copilot /init.
    //
    // Counted from the catalog rather than pinned. A literal here went stale the
    // moment azure-kimi-k2.6 was added, failing a test that was describing the
    // catalog correctly, which teaches people to edit the number rather than
    // read the assertion.
    expect(entries.length).toBe(AZURE_MODEL_ALIASES.length * NAMES_PER_MODEL);

    const names = entries.map((e) => e.modelName);
    // Derived from the catalog for the same reason, and strictly stronger than a
    // hand-written list: a new alias is covered the moment it lands.
    for (const alias of AZURE_MODEL_ALIASES) {
      expect(names).toContain(alias);
      expect(names).toContain(AZURE_MODEL_DEPLOYMENTS[alias]);
    }

    // azure-gpt-5.4-pro was pruned in 0.1.42 and must NOT appear here
    // (regression guard against the catalog drift bug).
    expect(names).not.toContain("azure-gpt-5.4-pro");

    // Both names for a model map to the same azure/<deployment>.
    expect(entries.find((e) => e.modelName === "azure-gpt-5.6-sol")?.azureDeployment).toBe("gpt-5.6-sol");
    expect(entries.find((e) => e.modelName === "gpt-5.6-sol")?.azureDeployment).toBe("gpt-5.6-sol");
    expect(entries.find((e) => e.modelName === "azure-kimi-k2.6")?.azureDeployment).toBe("Kimi-K2.6");
    expect(entries.find((e) => e.modelName === "Kimi-K2.6")?.azureDeployment).toBe("Kimi-K2.6");
  });

  test("rendered YAML has the shape LiteLLM expects", () => {
    const entries = litellmModelListFromCatalog();
    const yaml = renderLitellmConfigYaml(entries);

    // Headers + sections present.
    expect(yaml).toContain("# DERIVED FILE — do not hand-edit.");
    expect(yaml).toContain("model_list:");
    expect(yaml).toContain("litellm_settings:");
    expect(yaml).toContain("general_settings:");

    // Each model_list entry has the four fields LiteLLM needs.
    // Verifying with azure-gpt-5.6-sol (claude-azure's default model as of
    // the 2026-08-11 deployment change).
    expect(yaml).toContain("  - model_name: azure-gpt-5.6-sol");
    expect(yaml).toContain("      model: azure/gpt-5.6-sol");
    expect(yaml).toContain("      api_base: os.environ/AZURE_OPENAI_ENDPOINT");
    expect(yaml).toContain("      api_key: os.environ/AZURE_OPENAI_API_KEY");
    expect(yaml).toContain("      api_version: os.environ/AZURE_OPENAI_API_VERSION");

    // master_key wired to LITELLM_MASTER_KEY (docker-compose propagates
    // this from the install-time-rotated DATACORE_LITELLM_MASTER_KEY).
    expect(yaml).toContain("  master_key: os.environ/LITELLM_MASTER_KEY");

    // No credentials baked in (regression guard — the YAML must NEVER
    // contain a literal key or endpoint value; both come via env at
    // runtime).
    expect(yaml).not.toMatch(/api_key:\s+sk-/);
    expect(yaml).not.toMatch(/api_base:\s+https?:/);
  });

  test("rendered YAML preserves catalog ordering across model_list entries", () => {
    const yaml = renderLitellmConfigYaml(litellmModelListFromCatalog());
    // litellmModelListFromCatalog iterates AZURE_MODEL_ALIASES in order,
    // which is the GPT subset followed by kimi, so azure-gpt-5.6-sol's
    // entries must precede azure-kimi-k2.6's. Stable ordering matters
    // because operators may diff generated/litellm-config.yaml across
    // installs to confirm a catalog update reshaped the proxy.
    const gptIndex = yaml.indexOf("model_name: azure-gpt-5.6-sol\n");
    const kimiIndex = yaml.indexOf("model_name: azure-kimi-k2.6");
    expect(gptIndex).toBeGreaterThan(-1);
    expect(kimiIndex).toBeGreaterThan(-1);
    expect(gptIndex).toBeLessThan(kimiIndex);
  });

  test("writeLitellmConfig writes the rendered YAML to disk", () => {
    const dir = mkdtempSync(join(tmpdir(), "datacore-litellm-cfg-"));
    try {
      const outputPath = join(dir, "litellm-config.yaml");
      writeLitellmConfig(outputPath);
      expect(existsSync(outputPath)).toBe(true);

      const written = readFileSync(outputPath, "utf8");
      expect(written).toContain("model_list:");
      expect(written).toContain("model_name: azure-gpt-5.6-sol");
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});

describe("writeLitellmEnv (litellm container env contract)", () => {
  function fixture(): { dir: string; azureCli: string; bundleEnv: string; litellmEnv: string } {
    const dir = mkdtempSync(join(tmpdir(), "datacore-litellm-env-"));
    const azureCli = join(dir, "azure-cli.env");
    const bundleEnv = join(dir, ".env");
    const litellmEnv = join(dir, "litellm.env");
    writeFileSync(
      azureCli,
      [
        "DATACORE_AZURE_OPENAI_ENDPOINT=https://example.openai.azure.com",
        "DATACORE_AZURE_OPENAI_API_KEY=azure-key-value",
        "DATACORE_AZURE_OPENAI_API_VERSION=2025-04-01-preview",
        "DATACORE_AZURE_MCP_SERVER_NAME=datacore-test",
      ].join("\n") + "\n",
      "utf8",
    );
    writeFileSync(bundleEnv, "DATACORE_LITELLM_PORT=44000\nDATACORE_LITELLM_MASTER_KEY=master-key-value\n", "utf8");
    return { dir, azureCli, bundleEnv, litellmEnv };
  }

  test("translates DATACORE_-prefixed sources into the un-prefixed names litellm expects", () => {
    const { dir, azureCli, bundleEnv, litellmEnv } = fixture();
    try {
      writeLitellmEnv(litellmEnv, azureCli, bundleEnv);
      const text = readFileSync(litellmEnv, "utf8");
      expect(text).toContain("AZURE_OPENAI_ENDPOINT=https://example.openai.azure.com");
      expect(text).toContain("AZURE_OPENAI_API_KEY=azure-key-value");
      expect(text).toContain("AZURE_OPENAI_API_VERSION=2025-04-01-preview");
      expect(text).toContain("LITELLM_MASTER_KEY=master-key-value");
      // DATACORE_-prefixed names must NOT leak into the container env file
      expect(text).not.toContain("DATACORE_AZURE_OPENAI");
      expect(text).not.toContain("DATACORE_LITELLM_MASTER_KEY");
      // non-contract keys are not included
      expect(text).not.toContain("MCP_SERVER_NAME");
      expect(text).not.toContain("LITELLM_PORT");
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("every os.environ/ reference in the generated YAML has a matching env-file line", () => {
    const { dir, azureCli, bundleEnv, litellmEnv } = fixture();
    try {
      writeLitellmEnv(litellmEnv, azureCli, bundleEnv);
      const envKeys = new Set(
        readFileSync(litellmEnv, "utf8")
          .split("\n")
          .filter((l) => /^[A-Z]/.test(l))
          .map((l) => l.split("=")[0]),
      );
      const yaml = renderLitellmConfigYaml(litellmModelListFromCatalog());
      const referenced = [...yaml.matchAll(/os\.environ\/([A-Z_]+)/g)].map((m) => m[1]);
      for (const name of referenced) {
        expect(envKeys.has(name)).toBe(true);
      }
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("fails loudly when an Azure source value is missing", () => {
    const { dir, azureCli, bundleEnv, litellmEnv } = fixture();
    try {
      writeFileSync(
        azureCli,
        "DATACORE_AZURE_OPENAI_ENDPOINT=https://example.openai.azure.com\nDATACORE_AZURE_OPENAI_API_VERSION=2025-04-01-preview\n",
        "utf8",
      );
      expect(() => writeLitellmEnv(litellmEnv, azureCli, bundleEnv)).toThrow(/DATACORE_AZURE_OPENAI_API_KEY is missing/);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("fails loudly when the proxy master key is missing from the bundle .env", () => {
    const { dir, azureCli, bundleEnv, litellmEnv } = fixture();
    try {
      writeFileSync(bundleEnv, "DATACORE_LITELLM_PORT=44000\n", "utf8");
      expect(() => writeLitellmEnv(litellmEnv, azureCli, bundleEnv)).toThrow(/DATACORE_LITELLM_MASTER_KEY is missing/);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});
