#!/usr/bin/env bun
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

function output(command: string, args: string[]): string {
  const result = spawnSync(command, args, { encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} failed: ${result.stderr.trim()}`);
  return result.stdout.trim();
}

interface SavedConfig {
  created: string; architecture: string; os: string;
  config: unknown; rootfs: { diff_ids: string[] };
}
interface RunningImage {
  Created: string; Architecture: string; Os: string;
  Config: unknown; RootFS: { Layers: string[] };
}

export function imageMatchesBundle(saved: SavedConfig, running: RunningImage): boolean {
  return saved.created === running.Created
    && saved.architecture === running.Architecture && saved.os === running.Os
    && isDeepStrictEqual(saved.config, running.Config)
    && isDeepStrictEqual(saved.rootfs.diff_ids, running.RootFS.Layers);
}

export function verifyDeployment(bundleDir: string, project: string, service: string): void {
  if (!['runtime', 'coordinator', 'gateway'].includes(service)) throw new Error('Unsupported service');
  const archive = join(bundleDir, 'images', `${service}.tar`);
  const manifest = JSON.parse(output('tar', ['-xOf', archive, 'manifest.json']));
  if (manifest.length !== 1) throw new Error('Expected exactly one bundled image');
  const saved: SavedConfig = JSON.parse(output('tar', ['-xOf', archive, manifest[0].Config]));
  const containers = output('docker', ['ps', '-q', '--filter', `label=com.docker.compose.project=${project}`,
    '--filter', `label=com.docker.compose.service=${service}`]).split('\n').filter(Boolean);
  if (containers.length !== 1) throw new Error(`Expected one running ${project}/${service} container`);
  const imageId = output('docker', ['inspect', '--format', '{{.Image}}', containers[0]]);
  const [running] = JSON.parse(output('docker', ['image', 'inspect', imageId]));
  if (!imageMatchesBundle(saved, running)) {
    throw new Error(`STALE DEPLOYMENT: ${project}/${service} differs from ${archive}. Rebuild alone does not deploy; install the rebuilt image and recreate the service.`);
  }
  console.log(`Deployment verified: ${project}/${service} matches bundled image (${imageId}).`);
}

if (import.meta.main) {
  const [bundleDir, project, service = 'runtime', ...extra] = process.argv.slice(2);
  if (!bundleDir || !project || extra.length) {
    console.error('Usage: verify-deployment.ts <bundle-directory> <compose-project> [runtime|coordinator|gateway]');
    process.exit(2);
  }
  try { verifyDeployment(bundleDir, project, service); }
  catch (error) { console.error(errorMessage(error)); process.exit(1); }
}
