import { expect, test } from 'bun:test';
import { imageMatchesBundle } from './verify-deployment';

test('same version cannot hide different deployed layers or configuration', () => {
  const saved = { created: 'today', architecture: 'arm64', os: 'linux', config: { Env: ['VERSION=0.1.76'] }, rootfs: { diff_ids: ['sha256:new'] } };
  const running = { Created: saved.created, Architecture: saved.architecture, Os: saved.os, Config: saved.config, RootFS: { Layers: ['sha256:new'] } };
  expect(imageMatchesBundle(saved, running)).toBe(true);
  expect(imageMatchesBundle(saved, { ...running, RootFS: { Layers: ['sha256:old'] } })).toBe(false);
  expect(imageMatchesBundle(saved, { ...running, Config: { Env: ['VERSION=0.1.76', 'STALE=1'] } })).toBe(false);
});
