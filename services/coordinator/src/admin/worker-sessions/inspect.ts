import {
  createWorkerSessionClient,
  inspectWorkerSessions,
  parseInspectOptions,
} from "./cli.js";

const options = parseInspectOptions(Bun.argv.slice(2));
const output = await inspectWorkerSessions(
  options,
  createWorkerSessionClient(options.runtimeUrl, options.runtimeToken),
);
process.stdout.write(`${output}\n`);
