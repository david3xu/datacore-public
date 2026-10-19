import {
  createWorkerSessionClient,
  parseSetStateOptions,
  setWorkerSessionState,
} from "./cli.js";

const options = parseSetStateOptions(Bun.argv.slice(2));
const event = await setWorkerSessionState(
  options,
  createWorkerSessionClient(options.runtimeUrl, options.runtimeToken),
);
process.stdout.write(`${JSON.stringify(event)}\n`);
