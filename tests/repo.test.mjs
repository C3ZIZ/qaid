import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('package.json has no dependencies and requires Node 20', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.engines.node, '>=20');
  assert.deepEqual(pkg.dependencies ?? {}, {});
  assert.deepEqual(pkg.devDependencies ?? {}, {});
});

test('agent rule files all lead to CLAUDE.md', () => {
  const rules = fs.readFileSync(path.join(root, 'CLAUDE.md'), 'utf8');
  for (const name of ['AGENTS.md', 'GEMINI.md']) {
    const file = path.join(root, name);
    // On Windows checkouts without symlink support git writes the target path as text.
    const text = fs.readFileSync(file, 'utf8');
    const isLink = fs.lstatSync(file).isSymbolicLink();
    assert.ok(isLink || text.trim() === 'CLAUDE.md', `${name} must be a symlink to CLAUDE.md, not a copy`);
    if (isLink) assert.equal(text, rules);
  }
});
