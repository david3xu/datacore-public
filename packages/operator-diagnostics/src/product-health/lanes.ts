import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  bashCommand,
  bashSyntaxCheckCommand,
  CHECK_DOC_COMMANDS_SCRIPT_PATH,
  CHECK_DOCS_SCRIPT_PATH,
  CHECK_ENDPOINT_LITERALS_SCRIPT_PATH,
  CHECK_HOSTED_TARGET_READINESS_SCRIPT_PATH,
  CHECK_PRICING_TABLE_PREFLIGHT_SCRIPT_PATH,
  DOCS_AUDIT_SCRIPT_PATH,
  CHECK_LANGUAGE_POLICY_SCRIPT_PATH,
  CHECK_LOCAL_EDITION_ARTIFACT_LANGUAGE_SCRIPT_PATH,
  CHECK_PACKAGE_BOUNDARIES_SCRIPT_PATH,
  CHECK_SCRIPT_BOUNDARIES_SCRIPT_PATH,
  COORDINATOR_CUTOVER_REPORT_SCRIPT_PATH,
  PLATFORM_LIVE_INVENTORY_SCRIPT_PATH,
  PROVE_APPEND_LATENCY_SCRIPT_PATH,
  PROVE_HUMAN_AI_TEAM_FLOW_SCRIPT_PATH,
  PROVE_LIVE_DATABASE_READ_SURFACE_SCRIPT_PATH,
  PROVE_LOCAL_EDITION_BUNDLE_SCRIPT_PATH,
  PROVE_MEMORY_COMPRESSION_SCRIPT_PATH,
  PROVE_PLANNING_LEDGER_LIFECYCLE_SCRIPT_PATH,
  SPEND_BAND_CONTROLLER_SCRIPT_PATH,
  VERIFY_LOCAL_EDITION_BUNDLE_SCRIPT_PATH,
} from "../script-surface";
import type { ProductHealthArgs, ProductHealthGate, ProductHealthLaneName } from "./types.ts";

const quickLane: readonly ProductHealthGate[] = [
  { gate: "docs guard", severity: "blocked", command: bashCommand(CHECK_DOCS_SCRIPT_PATH) },
  { gate: "docs link graph", severity: "blocked", command: bashCommand(DOCS_AUDIT_SCRIPT_PATH, ["--strict-index"]) },
  { gate: "doc command drift", severity: "blocked", command: bashCommand(CHECK_DOC_COMMANDS_SCRIPT_PATH) },
  { gate: "language policy guard", severity: "blocked", command: bashCommand(CHECK_LANGUAGE_POLICY_SCRIPT_PATH) },
  { gate: "local edition artifact language guard", severity: "blocked", command: bashCommand(CHECK_LOCAL_EDITION_ARTIFACT_LANGUAGE_SCRIPT_PATH) },
  { gate: "script boundary inventory", severity: "blocked", command: bashCommand(CHECK_SCRIPT_BOUNDARIES_SCRIPT_PATH) },
  { gate: "package boundary guard", severity: "blocked", command: bashCommand(CHECK_PACKAGE_BOUNDARIES_SCRIPT_PATH) },
  { gate: "endpoint literal ratchet", severity: "blocked", command: bashCommand(CHECK_ENDPOINT_LITERALS_SCRIPT_PATH) },
  { gate: "hosted target readiness", severity: "blocked", command: bashCommand(CHECK_HOSTED_TARGET_READINESS_SCRIPT_PATH) },
  // One gate for every package suite, rather than an arbitrary handful named
  // individually. Two suites had already rotted behind the previous arrangement:
  // packages/observability was failing and nothing ran it, and
  // packages/script-boundary-guards was green but executed by no gate. A
  // path-wide run also catches the eight test files co-located under src/ that a
  // packages/*/tests glob misses entirely. Keep narrower package-test commands
  // out of this lane; they repeat subsets of the aggregate command.
  { gate: "workspace package suites", severity: "blocked", command: "bun test packages" },
  { gate: "host worker bridge tests", severity: "blocked", command: "bun test deploy/host-worker-bridge/tests" },
  // The bridge's typecheck ran nowhere, so 18 errors built up, one of them a
  // real bug (callLeanOrEscalate passed its arguments in the wrong order).
  { gate: "host worker bridge typecheck", severity: "blocked", command: "bun run --cwd deploy/host-worker-bridge typecheck" },
  { gate: "hosted worker configuration generation", severity: "blocked", command: "bun test infra/hosted/config && bun run hosted:config:check" },
  { gate: "local edition support tests", severity: "blocked", command: "bun test deploy/local-edition/support/update-worker-presence.test.ts deploy/local-edition/support/config-files.test.ts deploy/local-edition/support/local-config-wrappers.test.ts deploy/local-edition/support/start-dashboard.test.ts deploy/local-edition/support/dashboard-server.test.ts deploy/local-edition/support/dashboard-graph.test.ts deploy/local-edition/support/local-edition-utils.test.ts deploy/local-edition/support/install-config.test.ts deploy/local-edition/support/install-datacore-local.test.ts deploy/local-edition/support/start-datacore-local.test.ts deploy/local-edition/support/status-datacore-local.test.ts deploy/local-edition/support/stop-datacore-local.test.ts deploy/local-edition/support/backup-datacore-local.test.ts deploy/local-edition/support/restore-datacore-local.test.ts deploy/local-edition/support/rotate-provider-keys.test.ts deploy/local-edition/support/update-datacore-local.test.ts deploy/local-edition/support/uninstall-datacore-local.test.ts deploy/local-edition/bundle/build.test.ts deploy/local-edition/bundle/verify.test.ts deploy/local-edition/bundle/metadata.test.ts deploy/local-edition/bundle/artifact-language.test.ts proofs/local-edition/proof.test.ts" },
  { gate: "compatibility proof helper tests", severity: "blocked", command: "bun test proofs/compatibility/env.test.ts proofs/full-platform/helpers.test.ts" },
  { gate: "front-door proof helper tests", severity: "blocked", command: "bun test proofs/front-door/helpers.test.ts" },
  { gate: "coordinator cutover report syntax", severity: "blocked", command: bashSyntaxCheckCommand(COORDINATOR_CUTOVER_REPORT_SCRIPT_PATH) },
  { gate: "memory compression proof syntax", severity: "blocked", command: bashSyntaxCheckCommand(PROVE_MEMORY_COMPRESSION_SCRIPT_PATH, "proofs/memory-compression/run.sh") },
  { gate: "planning ledger lifecycle proof syntax", severity: "blocked", command: bashSyntaxCheckCommand(PROVE_PLANNING_LEDGER_LIFECYCLE_SCRIPT_PATH, "proofs/planning-ledger-lifecycle/run.sh") },
  { gate: "planning ledger lifecycle proof tests", severity: "blocked", command: "bun test proofs/planning-ledger-lifecycle/proof.test.ts" },
  { gate: "human software lifecycle flow proof syntax", severity: "blocked", command: bashSyntaxCheckCommand(PROVE_HUMAN_AI_TEAM_FLOW_SCRIPT_PATH, "proofs/human-ai-team-flow/run.sh") },
  { gate: "human AI team flow proof tests", severity: "blocked", command: "bun test proofs/human-ai-team-flow/proof.test.ts" },
  { gate: "live database read surface proof syntax", severity: "blocked", command: bashSyntaxCheckCommand(PROVE_LIVE_DATABASE_READ_SURFACE_SCRIPT_PATH, "proofs/live-database-read-surface/run.sh") },
  { gate: "live database read surface proof helper tests", severity: "blocked", command: "bun test proofs/live-database-read-surface/proof.test.ts" },
  { gate: "append latency proof syntax", severity: "blocked", command: bashSyntaxCheckCommand(PROVE_APPEND_LATENCY_SCRIPT_PATH, "proofs/append-latency/run.sh") },
  { gate: "append latency proof helper tests", severity: "blocked", command: "bun test proofs/append-latency/proof.test.ts" },
  { gate: "platform live inventory syntax", severity: "blocked", command: bashSyntaxCheckCommand(PLATFORM_LIVE_INVENTORY_SCRIPT_PATH) },
  { gate: "local edition memory hook syntax", severity: "blocked", command: "sh -n deploy/local-edition/support/datacore-local-memory-capture.sh" },
  { gate: "coordinator typecheck", severity: "blocked", command: "cd services/coordinator && bun run typecheck" },
  { gate: "gateway typecheck", severity: "blocked", command: "cd services/gateway && bun run typecheck" },
  { gate: "runtime typecheck", severity: "blocked", command: "cd services/runtime && bun run typecheck" },
  { gate: "runtime audit drift", severity: "blocked", command: "cd services/runtime && bun run audit drift" },
  { gate: "coordinator tests", severity: "blocked", command: "cd services/coordinator && bun test" },
  { gate: "gateway tests", severity: "blocked", command: "cd services/gateway && bun test tests/unit tests/integration && sleep 1 && bun test tests/runtime" },
  { gate: "runtime fast tests", severity: "blocked", command: "cd services/runtime && bun test tests/platform tests/invariants/static" },
  { gate: "broken symlink check", severity: "blocked", command: productHealthGuardCommand("broken-symlinks") },
  { gate: "generated env and secret boundary", severity: "blocked", command: productHealthGuardCommand("generated-state") },
  { gate: "executable local path check", severity: "blocked", command: productHealthGuardCommand("executable-local-paths") },
] as const;

const artifactLane: readonly ProductHealthGate[] = [
  { gate: "docker available", severity: "blocked", command: "docker version >/dev/null" },
  {
    gate: "runtime image structure smoke",
    severity: "blocked",
    command: "image=datacore-health-runtime:${DATACORE_PRODUCT_HEALTH_RUN_ID:-$$}; docker build -q -f services/runtime/Dockerfile -t \"$image\" . >/dev/null && docker run --rm --entrypoint /bin/sh \"$image\" -c 'test -x /app/datacore && test -f /app/contracts/http/openapi.yaml && test -n \"$DATACORE_PLATFORM_CONTRACTS_ROOT\" && test -f \"$DATACORE_PLATFORM_CONTRACTS_ROOT/auth/_auth.json\" && test -f /app/contracts/http/_generated/platform-audit-events/gateway_usage_recorded.json'",
  },
  {
    gate: "coordinator image import smoke",
    severity: "blocked",
    command: "image=datacore-health-coordinator:${DATACORE_PRODUCT_HEALTH_RUN_ID:-$$}; docker build -q -f services/coordinator/Dockerfile -t \"$image\" . >/dev/null && docker run --rm --entrypoint sh \"$image\" -lc 'test -f /opt/datacore-platform/services/coordinator/dist/index.js && test -x /opt/datacore-platform/deploy/workers/ai-team/dispatch-via-host-bridge.sh && ! find /opt/datacore-platform -name \"*.ts\" | grep .'",
  },
  {
    gate: "gateway image import smoke",
    severity: "blocked",
    command: "image=datacore-health-gateway:${DATACORE_PRODUCT_HEALTH_RUN_ID:-$$}; docker build -q -f services/gateway/Dockerfile -t \"$image\" . >/dev/null && docker run --rm --entrypoint sh \"$image\" -lc 'test -f /opt/datacore-platform/services/gateway/dist/index.js && test -f /opt/datacore-platform/services/gateway/dist/openai-compatible-stub.js && ! find /opt/datacore-platform -name \"*.ts\" | grep .'",
  },
] as const;

const releaseLane: readonly ProductHealthGate[] = [
  { gate: "runtime release bar", severity: "blocked", command: `cd services/runtime && ${requireShellEnvCommand("DATACORE_RB_HOST_PORT")} && bun run release-bar` },
  { gate: "runtime upgrade proof", severity: "blocked", command: `cd services/runtime && ${requireShellEnvCommand("DATACORE_UPGRADE_HOST_PORT")} && bun run upgrade-proof` },
  { gate: "runtime backup restore proof", severity: "blocked", command: `cd services/runtime && ${requireShellEnvCommand("DATACORE_BR_HOST_PORT")} && bun run backup-restore-proof` },
  { gate: "memory compression proof", severity: "blocked", command: `${requireShellEnvCommand("DATACORE_TEST_DATABASE_URL")} && ${bashCommand(PROVE_MEMORY_COMPRESSION_SCRIPT_PATH)}` },
  { gate: "runtime observability proof", severity: "blocked", command: `cd services/runtime && ${requireShellEnvCommand("DATACORE_OBS_HOST_PORT")} && bun run observability-proof` },
  { gate: "pricing table preflight", severity: "blocked", command: `${requireShellEnvCommand("DATACORE_PRICING_TABLE_PATH")} && ${bashCommand(CHECK_PRICING_TABLE_PREFLIGHT_SCRIPT_PATH)}` },
  {
    gate: "spend band controller",
    severity: "blocked",
    command: [
      requireShellEnvCommand("DATACORE_COST_MIDDLEWARE_USAGE_LOG_PATH"),
      requireShellEnvCommand("DATACORE_FOUNDRY_DAILY_SPEND_FLOOR"),
      requireShellEnvCommand("DATACORE_FOUNDRY_DAILY_SPEND_CEILING"),
      requireShellEnvCommand("DATACORE_FOUNDRY_FLOOR_CHECK_CUTOFF_HOUR"),
      requireShellEnvCommand("DATACORE_PRICING_TABLE_PATH"),
      requireShellEnvCommand("DATACORE_RUNTIME_URL"),
      requireShellEnvCommand("DATACORE_TOKEN"),
      requireShellEnvCommand("DATACORE_SPEND_BAND_SOURCE"),
      requireShellEnvCommand("DATACORE_SPEND_BAND_PROJECT"),
      bashCommand(SPEND_BAND_CONTROLLER_SCRIPT_PATH),
    ].join(" && "),
  },
] as const;

export const laneTitles: Record<ProductHealthLaneName, string> = {
  artifact: "== Product health: artifact lane ==",
  "local-edition": "== Product health: Local Edition lane ==",
  quick: "== Product health: quick lane ==",
  release: "== Product health: release lane ==",
};

export function selectProductHealthLanes(args: ProductHealthArgs): readonly ProductHealthLaneName[] {
  const selected: ProductHealthLaneName[] = [];
  if (args.runQuick) selected.push("quick");
  if (args.runArtifact) selected.push("artifact");
  if (args.runLocalEdition) selected.push("local-edition");
  if (args.runRelease) selected.push("release");
  return selected.length > 0 ? selected : ["quick"];
}

export function gatesForLane(lane: ProductHealthLaneName, rootDir: string): readonly ProductHealthGate[] {
  switch (lane) {
    case "quick":
      return quickLane;
    case "artifact":
      return artifactLane;
    case "release":
      return releaseLane;
    case "local-edition":
      return existsSync(join(rootDir, "dist/local-edition"))
        && readdirSync(join(rootDir, "dist/local-edition")).some((entry) => /^datacore-local-edition-.*\.tar\.gz$/.test(entry))
        ? [
            { gate: "local edition bundle verify", severity: "blocked", command: bashCommand(VERIFY_LOCAL_EDITION_BUNDLE_SCRIPT_PATH) },
            { gate: "local edition install proof", severity: "blocked", command: bashCommand(PROVE_LOCAL_EDITION_BUNDLE_SCRIPT_PATH) },
          ]
        : [{ gate: "local edition bundle present", severity: "warning", command: "echo 'No dist/local-edition/datacore-local-edition-*.tar.gz bundle found.' && exit 1" }];
  }
}

type ProductHealthGuardCommand = "broken-symlinks" | "generated-state" | "executable-local-paths";

type RequiredProductHealthEnv =
  | "DATACORE_RB_HOST_PORT"
  | "DATACORE_UPGRADE_HOST_PORT"
  | "DATACORE_BR_HOST_PORT"
  | "DATACORE_TEST_DATABASE_URL"
  | "DATACORE_OBS_HOST_PORT"
  | "DATACORE_PRICING_TABLE_PATH"
  | "DATACORE_COST_MIDDLEWARE_USAGE_LOG_PATH"
  | "DATACORE_FOUNDRY_DAILY_SPEND_FLOOR"
  | "DATACORE_FOUNDRY_DAILY_SPEND_CEILING"
  | "DATACORE_FOUNDRY_FLOOR_CHECK_CUTOFF_HOUR"
  | "DATACORE_RUNTIME_URL"
  | "DATACORE_TOKEN"
  | "DATACORE_SPEND_BAND_SOURCE"
  | "DATACORE_SPEND_BAND_PROJECT";

function productHealthGuardCommand(command: ProductHealthGuardCommand): string {
  return `bun -e 'const mod = await import("@datacore/operator-diagnostics/product-health-guards"); process.exit(mod.main(["${command}"]));'`;
}

function requireShellEnvCommand(name: RequiredProductHealthEnv): string {
  return `: "\${${name}:?${name} must be set explicitly}"`;
}
