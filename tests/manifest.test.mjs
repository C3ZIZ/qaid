import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => JSON.parse(fs.readFileSync(path.join(root, p), 'utf8'));

test('the marketplace lists claude-leader from its plugin folder', () => {
  const market = read('.claude-plugin/marketplace.json');
  assert.equal(market.name, 'claude-leader');
  const entry = market.plugins.find((p) => p.name === 'claude-leader');
  assert.equal(entry.source, './plugins/claude-leader');
});

test('plugin and marketplace versions match and are semver', () => {
  const plugin = read('plugins/claude-leader/.claude-plugin/plugin.json');
  const entry = read('.claude-plugin/marketplace.json').plugins.find((p) => p.name === 'claude-leader');
  assert.equal(plugin.name, 'claude-leader');
  assert.match(plugin.version, /^\d+\.\d+\.\d+$/);
  assert.equal(entry.version, plugin.version);
});

test('.claude-plugin folders hold only manifests', () => {
  for (const dir of ['.claude-plugin', 'plugins/claude-leader/.claude-plugin']) {
    for (const name of fs.readdirSync(path.join(root, dir))) {
      assert.match(name, /^(plugin|marketplace)\.json$/, `${dir}/${name} does not belong there`);
    }
  }
});
