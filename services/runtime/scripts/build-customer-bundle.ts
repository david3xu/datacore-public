#!/usr/bin/env bun

import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

import { validateReleaseNotes } from "./release-notes.ts";

type PackageJson = {
  version: string;
};

const repo = join(import.meta.dir, "..");
const bundleSource = join(repo, "deploy", "customer-bundle");
const outputRoot = join(repo, "dist", "customer-bundle");
const eulaSource = join(repo, "EULA.md");
const pkg = JSON.parse(readFileSync(join(repo, "package.json"), "utf8")) as PackageJson;
const bundleDir = join(outputRoot, `datacore-${pkg.version}`);
const bundleArchive = join(outputRoot, `datacore-${pkg.version}-customer-bundle.tar.gz`);
const bundleChecksum = `${bundleArchive}.sha256`;
const versionToken = "__DATACORE_VERSION__";

rmSync(outputRoot, { force: true, recursive: true });
mkdirSync(bundleDir, { recursive: true });
cpSync(bundleSource, bundleDir, { recursive: true });
cpSync(eulaSource, join(bundleDir, "EULA.md"));
cpSync(join(repo, "LICENSE"), join(bundleDir, "LICENSE"));
const releaseNotes = validateReleaseNotes(repo, pkg.version);
mkdirSync(join(bundleDir, "RELEASES"), { recursive: true });
cpSync(releaseNotes.path, join(bundleDir, "RELEASES", `${pkg.version}.md`));

const guidePath = join(bundleDir, "USER-GUIDE.md");
const guide = readFileSync(guidePath, "utf8").replaceAll(versionToken, pkg.version);
writeFileSync(guidePath, guide);

const envPath = join(bundleDir, ".env.example");
const env = readFileSync(envPath, "utf8").replaceAll(versionToken, pkg.version);
writeFileSync(envPath, env);

const composePath = join(bundleDir, "docker-compose.yml");
const compose = readFileSync(composePath, "utf8").replaceAll(versionToken, pkg.version);
writeFileSync(composePath, compose);

const tarResult = spawnSync("tar", ["-C", outputRoot, "-czf", bundleArchive, `datacore-${pkg.version}`], {
  cwd: repo,
  stdio: "inherit",
});

if (tarResult.status !== 0) {
  throw new Error("Failed to create customer bundle archive.");
}

const archiveDigest = createHash("sha256")
  .update(readFileSync(bundleArchive))
  .digest("hex");
writeFileSync(bundleChecksum, `${archiveDigest}  datacore-${pkg.version}-customer-bundle.tar.gz\n`);

console.log(`Customer bundle generated at ${bundleDir}`);
console.log(`Customer bundle archive generated at ${bundleArchive}`);
