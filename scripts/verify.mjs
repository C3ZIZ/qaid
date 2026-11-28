#!/usr/bin/env node
// The gate before every pull request: syntax, JSON, no dependencies, tests.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KEEP_DOT_DIRS = new Set(['.claude-plugin', '.github']);
const failures = [];

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    if (entry.name.startsWith('.') && entry.isDirectory() && !KEEP_DOT_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const files = walk(root);
for (const file of files.filter((f) => f.endsWith('.mjs'))) {
  const r = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (r.status !== 0) failures.push(`syntax error in ${path.relative(root, file)}\n${r.stderr}`);
}
for (const file of files.filter((f) => f.endsWith('.json'))) {
  try { JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { failures.push(`invalid JSON in ${path.relative(root, file)}: ${e.message}`); }
}
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
if (Object.keys(pkg.dependencies ?? {}).length || Object.keys(pkg.devDependencies ?? {}).length) {
  failures.push('package.json must not have dependencies');
}
const tests = spawnSync(process.execPath, ['--test'], { cwd: root, stdio: 'inherit' });
if (tests.status !== 0) failures.push('tests failed');

if (failures.length) {
  console.error(`\nverify failed:\n${failures.join('\n')}`);
  process.exit(1);
}
console.log('\nverify passed');
