import { allocatePorts } from "../full-platform/helpers";

import { parseArgs, parseStdinJson, required } from "./common";
import { extractJsonField, prepareEnvFile, prepareProofEnvironment, writeFrontDoorConfig, writeSummary } from "./files";
import { buildPayload } from "./payloads";

function printJson(payload: unknown): void {
  console.log(JSON.stringify(payload));
}

export async function handleProofUtilityCommand(command: string | undefined, rest: readonly string[]): Promise<number | undefined> {
  if (command === "allocate-ports") {
    const values = parseArgs(rest);
    console.log((await allocatePorts(Number.parseInt(values.count ?? "5", 10))).join(" "));
    return 0;
  }
  if (command === "update-env") {
    const values = parseArgs(rest);
    prepareEnvFile(required(values, "env"), values, process.env.DATACORE_PROOF_PROJECT ?? "");
    return 0;
  }
  if (command === "prepare-proof-env") {
    const values = parseArgs(rest);
    prepareProofEnvironment({
      artifactDir: required(values, "artifact-dir"),
      envPath: required(values, "env"),
      envTemplatePath: required(values, "template"),
      ports: await allocatePorts(5),
      proofProject: process.env.DATACORE_PROOF_PROJECT ?? "",
    });
    return 0;
  }
  if (command === "extract-json-field") {
    const values = parseArgs(rest);
    console.log(extractJsonField(await parseStdinJson(), required(values, "field")));
    return 0;
  }
  if (command === "payload") {
    const [kind, ...args] = rest;
    printJson(buildPayload(String(kind), parseArgs(args)));
    return 0;
  }
  if (command === "write-front-door-config") {
    const values = parseArgs(rest);
    writeFrontDoorConfig(required(values, "path"), required(values, "runtime-url"), required(values, "token"));
    return 0;
  }
  if (command === "write-summary") {
    const values = parseArgs(rest);
    console.log(JSON.stringify(writeSummary(required(values, "path"), values), null, 2));
    return 0;
  }
  return undefined;
}
