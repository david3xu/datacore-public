import { cmdDeadCode } from "./dead-code.js";
import { cmdDrift } from "./drift.js";
import { cmdIssue } from "./issues.js";
import { cmdAdrs, cmdReleaseIdentity } from "./metadata.js";
import { cmdMcpTools, cmdRoutes, cmdVocabulary } from "./surfaces.js";

function cmdHelp(): number {
  console.log("Usage: bun run audit <command> [args]");
  console.log();
  console.log("Commands:");
  console.log(
    "  drift          CI gate: exits non-zero on any surface drift",
  );
  console.log(
    "  routes         HTTP routes in runtime vs OpenAPI, with diffs",
  );
  console.log(
    "  mcp-tools      MCP tools registered in runtime vs contracts/mcp/",
  );
  console.log(
    "  vocabulary     where the event-type enum is declared; drift check",
  );
  console.log(
    "  issue <ID>     look up an issue by ID (H2, M3, L5, ...) with guards",
  );
  console.log(
    "  dead-code      report unused exports and unreachable files",
  );
  console.log("  adrs           list all ADRs with status");
  console.log(
    "  release-identity show package/version/image release metadata",
  );
  console.log("  help           print this message");
  console.log();
  console.log(
    "Add a subcommand here when a new class of claim starts showing up in",
  );
  console.log("reviews. Keep each subcommand scoped to one question.");
  return 0;
}

const [cmd, ...args] = process.argv.slice(2);
let code = 0;
switch (cmd) {
  case "drift":
    code = cmdDrift();
    break;
  case "routes":
    code = cmdRoutes();
    break;
  case "mcp-tools":
    code = cmdMcpTools();
    break;
  case "vocabulary":
    code = cmdVocabulary();
    break;
  case "issue":
    code = cmdIssue(args[0]);
    break;
  case "dead-code":
    code = cmdDeadCode();
    break;
  case "adrs":
    code = cmdAdrs();
    break;
  case "release-identity":
    code = cmdReleaseIdentity();
    break;
  case "help":
  case "--help":
  case "-h":
  case undefined:
    code = cmdHelp();
    break;
  default:
    console.error(`Unknown command: ${cmd}`);
    code = cmdHelp() || 2;
}
process.exit(code);
