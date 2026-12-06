import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const manifest = JSON.parse(readFileSync(new URL('../public/manifest.json', import.meta.url), 'utf8'));

test('manifest exposes ffmpeg wasm files to the extension runtime', () => {
  assert.ok(Array.isArray(manifest.web_accessible_resources), 'web_accessible_resources should exist');
  const resources = manifest.web_accessible_resources.flatMap((entry) => entry.resources || []);
  assert.ok(resources.includes('ffmpeg/ffmpeg-core.js'));
  assert.ok(resources.includes('ffmpeg/ffmpeg-core.wasm'));
});
