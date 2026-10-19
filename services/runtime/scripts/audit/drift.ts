import { REPO, bullet, exists, header, read, section } from "./shared.js";
import { scanDeadCode } from "./dead-code.js";
import { extractOpenApiVersion, readPackageManifest } from "./metadata.js";
import {
  diffSets,
  extractHttpRuntimeRoutes,
  extractMcpContractTools,
  extractMcpRuntimeTools,
  extractOpenApiRoutes,
  findEventTypeVocabularySites,
} from "./surfaces.js";

export function cmdDrift(): number {
  // CI-gate subcommand: exits non-zero if any surface described above is
  // out of sync. Unlike the read-only commands, this one is silent on
  // success and verbose on failure, which is the right shape for CI.
  header("Surface drift check");

  const violations: string[] = [];

  const runtimeRoutes = extractHttpRuntimeRoutes();
  const openapiRoutes = extractOpenApiRoutes();
  const routesRuntimeOnly = diffSets(runtimeRoutes, openapiRoutes);
  const routesOpenApiOnly = diffSets(openapiRoutes, runtimeRoutes);
  if (routesRuntimeOnly.length > 0) {
    violations.push(
      `HTTP routes in runtime but not in OpenAPI: ${routesRuntimeOnly.join(", ")}`,
    );
  }
  if (routesOpenApiOnly.length > 0) {
    violations.push(
      `HTTP routes in OpenAPI but not in runtime: ${routesOpenApiOnly.join(", ")}`,
    );
  }

  const runtimeTools = extractMcpRuntimeTools();
  const contractTools = extractMcpContractTools();
  const toolsRuntimeOnly = diffSets(runtimeTools, contractTools);
  const toolsContractsOnly = diffSets(contractTools, runtimeTools);
  if (toolsRuntimeOnly.length > 0) {
    violations.push(
      `MCP tools in runtime but not in contracts/mcp/: ${toolsRuntimeOnly.join(", ")}`,
    );
  }
  if (toolsContractsOnly.length > 0) {
    violations.push(
      `MCP tools in contracts/mcp/ but not in runtime: ${toolsContractsOnly.join(", ")}`,
    );
  }

  const declSites = findEventTypeVocabularySites().declarationSites;
  if (declSites.length > 1) {
    violations.push(
      `SUPPORTED_EVENT_TYPES declared in ${declSites.length} files; should be 1: ${declSites.join(", ")}`,
    );
  }

  // Delegate api-surface.md generated-section checks to the generator in
  // --check mode.
  try {
    const spawn = Bun.spawnSync({
      cmd: ["bun", "run", "scripts/generate-contracts.ts", "--check"],
      cwd: REPO,
      stdout: "pipe",
      stderr: "pipe",
    });
    if (spawn.exitCode !== 0) {
      const msg = new TextDecoder().decode(spawn.stderr).trim();
      violations.push(
        `api-surface.md generated sections are stale: ${msg || "run generate:contracts"}`,
      );
    }
  } catch (error) {
    violations.push(
      `api-surface.md drift check failed to run: ${(error as Error).message}`,
    );
  }

  // Run dead-code scan as part of the drift gate. Same exit semantics:
  // any unused export or unreachable file is a violation.
  const { unusedExports, unusedFiles } = scanDeadCode();
  const deadCodeCounts = [
    ...(unusedExports.length > 0 ? [`${unusedExports.length} unused exports`] : []),
    ...(unusedFiles.length > 0 ? [`${unusedFiles.length} unreachable files`] : []),
  ];
  if (deadCodeCounts.length > 0) {
    violations.push(`dead code detected: ${deadCodeCounts.join(", ")}`);
  }

  const pkg = readPackageManifest();
  const imageRepository = pkg.datacore?.imageRepository;
  const version = pkg.version;
  if (typeof imageRepository !== "string" || imageRepository.length === 0) {
    violations.push("package.json is missing datacore.imageRepository.");
  } else {
    if (/david3xu\/datacore/u.test(imageRepository)) {
      violations.push("package.json datacore.imageRepository must not pin a personal image owner.");
    }
    const imageSurfaces: Array<{ file: string; forbidden: string }> = [
      { file: "README.md", forbidden: "ghcr.io/david3xu/datacore" },
      { file: "SECURITY.md", forbidden: "ghcr.io/david3xu/datacore" },
      { file: "PRIVACY.md", forbidden: "ghcr.io/david3xu/datacore" },
      { file: "docs/architecture/DIRECTORY.md", forbidden: "ghcr.io/david3xu/datacore" },
      { file: "deploy/compose/docker-compose.example.yml", forbidden: "ghcr.io/david3xu/datacore" },
      { file: "deploy/customer-bundle/.env.example", forbidden: "ghcr.io/david3xu/datacore" },
    ];
    for (const check of imageSurfaces) {
      if (read(check.file).includes(check.forbidden)) {
        violations.push(
          `image identity drift: ${check.file} still pins ${check.forbidden}`,
        );
      }
    }
    if (!read("deploy/compose/docker-compose.example.yml").includes("DATACORE_IMAGE:?")) {
      violations.push("image identity drift: docker-compose.example.yml must require DATACORE_IMAGE instead of carrying a registry fallback.");
    }
    const publishWorkflow = read("../../.github/workflows/runtime-publish.yml");
    if (
      !publishWorkflow.includes("pkg.datacore.imageRepository") ||
      !publishWorkflow.includes("steps.release.outputs.image_repo")
    ) {
      violations.push(
        "image identity drift: .github/workflows/runtime-publish.yml is not deriving/passing the image repository from package.json release metadata.",
      );
    }
  }

  if (typeof version !== "string" || version.length === 0) {
    violations.push("package.json is missing version.");
  } else {
    const openApiVersion = extractOpenApiVersion();
    if (openApiVersion !== version) {
      violations.push(
        `version drift: contracts/http/openapi.yaml has ${openApiVersion ?? "(missing)"} but package.json has ${version}`,
      );
    }
  }

  if (exists("docs/reviews")) {
    violations.push(
      "docs authority drift: docs/reviews/ must stay archived under docs/archive/reviews/ so review evidence does not compete with active runtime docs.",
    );
  }

  if (violations.length === 0) {
    section("no drift detected");
    bullet(`HTTP routes:   runtime (${runtimeRoutes.size}) ≡ OpenAPI (${openapiRoutes.size})`);
    bullet(`MCP tools:     runtime (${runtimeTools.size}) ≡ contracts (${contractTools.size})`);
    bullet(`vocabulary:    declared in 1 file`);
    bullet(`release identity: package.json/image/docs/workflows in sync`);
    bullet(`api-surface.md generated sections: in sync with contracts/mcp/, endpoint registry, and CLI registry`);
    console.log();
    return 0;
  }

  section(`DRIFT DETECTED — ${violations.length} violation(s)`);
  for (const v of violations) bullet(v);
  console.log();
  console.log("  This gate is part of `bun run check`. Fix the drift or");
  console.log("  update the registry/contracts together, not one at a time.");
  console.log();
  return 1;
}
