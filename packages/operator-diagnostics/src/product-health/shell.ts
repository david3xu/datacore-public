import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { buildSupportBundle } from "./support-bundle.ts";
import { createTaskDrafts } from "./task-drafts.ts";
import type {
  ProductHealthCommandInput,
  ProductHealthDependencies,
} from "./types.ts";

export function defaultProductHealthDependencies(): ProductHealthDependencies {
  return {
    buildSupportBundle,
    createTaskDrafts,
    log: console.log,
    runCommand: runShellCommand,
  };
}

export async function runShellCommand(input: ProductHealthCommandInput): Promise<boolean> {
  const output = createWriteStream(input.logPath, { flags: "w" });
  try {
    return await new Promise<boolean>((resolve, reject) => {
      const child = spawn("bash", ["-lc", input.command], {
        cwd: input.rootDir,
        env: process.env,
        stdio: ["ignore", "pipe", "pipe"],
      });
      child.stdout.pipe(output, { end: false });
      child.stderr.pipe(output, { end: false });
      child.once("error", (error) => reject(error));
      child.once("close", (code) => resolve(code === 0));
    });
  } finally {
    await new Promise<void>((resolve, reject) => {
      output.once("error", reject);
      output.end(() => resolve());
    });
  }
}
