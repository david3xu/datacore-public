import { DEFAULT_MODE, DEFAULT_OUT_DIR, DEFAULT_WORKSPACE_ROOT } from "./constants";
import { requireValue } from "@datacore/workspace-tooling/cli-args";
import { requireEnvValue } from "../env.ts";
import { PRODUCT_DOCTOR_DISPLAY_COMMAND } from "../script-surface";

export interface DoctorArgs {
  outDir: string;
  mode: "runtime-front-door" | "full-platform";
  expectedMcpUrl?: string;
  runtimeUrl?: string;
  coordinatorUrl: string;
  gatewayUrl: string;
  workspaceRoot: string;
  claudeProjectPath: string;
  client: string[];
  skipProductHealth: boolean;
  skipClientAudit: boolean;
  skipCutoverReport: boolean;
  ci: boolean;
}

function parseMode(value: string, source: string): DoctorArgs["mode"] {
  if (value === "runtime-front-door" || value === "full-platform") return value;
  throw new Error(`${source} must be runtime-front-door or full-platform`);
}

export function parseProductDoctorArgs(argv: readonly string[]): DoctorArgs {
  const args: DoctorArgs = {
    outDir: DEFAULT_OUT_DIR,
    mode: parseMode(process.env.DATACORE_PRODUCT_DOCTOR_MODE || DEFAULT_MODE, "DATACORE_PRODUCT_DOCTOR_MODE"),
    coordinatorUrl: process.env.DATACORE_PRODUCT_DOCTOR_COORDINATOR_URL?.trim() ?? "",
    gatewayUrl: process.env.DATACORE_PRODUCT_DOCTOR_GATEWAY_URL?.trim() ?? "",
    workspaceRoot: DEFAULT_WORKSPACE_ROOT,
    claudeProjectPath: DEFAULT_WORKSPACE_ROOT,
    client: [],
    skipProductHealth: false,
    skipClientAudit: false,
    skipCutoverReport: false,
    ci: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    const needValue = (): string => {
      const value = requireValue(argv, index);
      index += 1;
      return value;
    };
    switch (token) {
      case "--out-dir": args.outDir = needValue(); break;
      case "--mode": {
        args.mode = parseMode(needValue(), "--mode");
        break;
      }
      case "--expected-mcp-url": args.expectedMcpUrl = needValue(); break;
      case "--runtime-url": args.runtimeUrl = needValue(); break;
      case "--coordinator-url": args.coordinatorUrl = needValue(); break;
      case "--gateway-url": args.gatewayUrl = needValue(); break;
      case "--workspace-root": args.workspaceRoot = needValue(); break;
      case "--claude-project-path": args.claudeProjectPath = needValue(); break;
      case "--client": args.client.push(needValue()); break;
      case "--skip-product-health": args.skipProductHealth = true; break;
      case "--skip-client-audit": args.skipClientAudit = true; break;
      case "--skip-cutover-report": args.skipCutoverReport = true; break;
      case "--ci": args.ci = true; break;
      case "--help":
        printUsage();
        process.exit(0);
      default:
        throw new Error(`Unknown option: ${token}`);
    }
  }
  if (!args.coordinatorUrl) args.coordinatorUrl = requireEnvValue("DATACORE_PRODUCT_DOCTOR_COORDINATOR_URL");
  if (!args.gatewayUrl) args.gatewayUrl = requireEnvValue("DATACORE_PRODUCT_DOCTOR_GATEWAY_URL");
  return args;
}

function printUsage(): void {
  console.log(`Usage: ${PRODUCT_DOCTOR_DISPLAY_COMMAND} [options]

Options:
  --out-dir <path>
  --mode runtime-front-door|full-platform
  --expected-mcp-url <url>
  --runtime-url <url>
  --coordinator-url <url>
  --gateway-url <url>
  --workspace-root <path>
  --claude-project-path <path>
  --client <name>              May be repeated.
  --skip-product-health
  --skip-client-audit
  --skip-cutover-report
  --ci`);
}
