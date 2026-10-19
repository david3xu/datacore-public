import {
  assertDecisionBlockedMcpReadback,
  assertGatewaySuccess,
  assertMcpSuccess,
  assertMcpToolErrorContains,
  assertNegativeMcpReadback,
  assertPositiveMcpReadback,
  assertReworkVerdictMcpReadback,
  assertToolList,
} from "./assertions";
import { parseArgs, readJson, required } from "./common";

export async function handleMcpAssertionCommand(command: string | undefined, rest: readonly string[]): Promise<number | undefined> {
  if (command === "assert-gateway-success") {
    const values = parseArgs(rest);
    const payload = readJson(required(values, "path"));
    const requestId = required(values, "request-id");
    assertGatewaySuccess(payload, requestId);
    return 0;
  }
  if (command === "assert-mcp-success") {
    const values = parseArgs(rest);
    assertMcpSuccess(readJson(required(values, "path")), required(values, "label"));
    return 0;
  }
  if (command === "assert-tool-list") {
    assertToolList(readJson(required(parseArgs(rest), "path")));
    return 0;
  }
  if (command === "assert-positive-mcp-readback") {
    assertPositiveMcpReadback(readJson(required(parseArgs(rest), "path")));
    return 0;
  }
  if (command === "assert-negative-mcp-readback") {
    assertNegativeMcpReadback(readJson(required(parseArgs(rest), "path")));
    return 0;
  }
  if (command === "assert-mcp-tool-error-contains") {
    const values = parseArgs(rest);
    assertMcpToolErrorContains(readJson(required(values, "path")), required(values, "label"), required(values, "expected-message"));
    return 0;
  }
  if (command === "assert-decision-blocked-mcp-readback") {
    assertDecisionBlockedMcpReadback(readJson(required(parseArgs(rest), "path")));
    return 0;
  }
  if (command === "assert-rework-verdict-mcp-readback") {
    assertReworkVerdictMcpReadback(readJson(required(parseArgs(rest), "path")));
    return 0;
  }
  return undefined;
}
