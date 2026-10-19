#!/usr/bin/env bun
// datacore doctor CLI entrypoint.
//
// Operators run this from the bundle via:
//
//   /Users/.../current/doctor.sh
//
// which thinly wraps this script with the right bundle path. The
// script auto-detects the bundle dir (parent of this file's dir) and
// delegates option-building to deploy/local-edition/support/doctor-options.ts
// so the install's post-install gate AND this standalone CLI use the
// exact same URLs, container names, and workspace dir.
//
// Exit code 0 if all checks pass, 1 if any FAIL. Skipped checks do
// NOT cause non-zero exit.

import { resolve } from "node:path";

import { formatDoctorReport, runDoctor } from "./doctor";
import { buildDoctorOptions } from "./doctor-options";

function bundleDirFromScript(): string {
  // This file lives at <bundle>/support/doctor-cli.ts after bundling,
  // so the bundle root is two levels up.
  return resolve(import.meta.dir, "..");
}

async function main(): Promise<void> {
  const bundleDir = process.env.DATACORE_DOCTOR_BUNDLE_DIR
    ? resolve(process.env.DATACORE_DOCTOR_BUNDLE_DIR)
    : bundleDirFromScript();
  const options = buildDoctorOptions(bundleDir, process.env);
  const report = await runDoctor(options);
  const { text, exitCode } = formatDoctorReport(report);
  // eslint-disable-next-line no-console
  console.log(text);
  process.exit(exitCode);
}

main().catch((error) => {
  // eslint-disable-next-line no-console
  console.error(`doctor crashed: ${(error as Error).message}`);
  process.exit(2);
});
