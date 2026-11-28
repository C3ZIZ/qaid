#!/usr/bin/env node
// Releases Qaid in two steps, modeled on Aziz World's tag-release:
//   node scripts/release.mjs prepare            on the feature branch, before its pull request merges:
//                                               sets the plugin version to the release version and commits it
//   node scripts/release.mjs publish [--dry-run] on an up-to-date main, right after the merge:
//                                               tags the merge commit and publishes its GitHub Release
// The tag is vYY.MM.DD.HH.MM (Riyadh time) and the plugin version is the same moment as semver (YY.M.DDHHMM).
// Every check refuses with one sentence and changes nothing. Tags are never moved or deleted.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { releaseVersion, calverFromSemver, isNewerTag } from './release-lib.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PLUGIN = path.join(root, 'plugins', 'qaid', '.claude-plugin', 'plugin.json');
const MARKET = path.join(root, '.claude-plugin', 'marketplace.json');
const CREDIT = 'Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>';

function refuse(message) {
  console.error(`release refused: ${message}`);
  process.exit(1);
}

function run(cmd, args, { allowFail = false } = {}) {
  const r = spawnSync(cmd, args, { cwd: root, encoding: 'utf8' });
  if (r.error) refuse(`${cmd} is not installed`);
  if (r.status !== 0 && !allowFail) refuse(`${cmd} ${args.join(' ')} failed: ${(r.stderr || r.stdout).trim()}`);
  return { ok: r.status === 0, out: (r.stdout ?? '').trim() };
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const writeJson = (file, value) => fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
const branch = () => run('git', ['symbolic-ref', '--quiet', '--short', 'HEAD'], { allowFail: true }).out;
const clean = () => run('git', ['status', '--porcelain', '--untracked-files=all']).out === '';

function prepare() {
  if (!branch() || branch() === 'main') refuse('prepare runs on the feature branch, before its pull request merges into main');
  if (!clean()) refuse('the working tree has uncommitted or untracked files; commit or remove them first');
  const v = releaseVersion(new Date());
  const plugin = readJson(PLUGIN);
  const market = readJson(MARKET);
  plugin.version = v.semver;
  const entry = market.plugins.find((p) => p.name === plugin.name);
  if (!entry) refuse(`the marketplace does not list ${plugin.name}`);
  entry.version = v.semver;
  writeJson(PLUGIN, plugin);
  writeJson(MARKET, market);
  run('git', ['add', PLUGIN, MARKET]);
  run('git', ['commit', '-q', '-m', `Sets the plugin version for release ${v.calver}, so Claude Code offers it as an update.\n\n${CREDIT}`]);
  console.log(`prepared release ${v.calver} (plugin version ${v.semver}); open the pull request into main next`);
}

function publish(dryRun) {
  run('gh', ['--version']);
  if (!run('gh', ['auth', 'status'], { allowFail: true }).ok) refuse('gh is not logged in to GitHub; log in with: gh auth login');
  if (branch() !== 'main') refuse(`the current branch is ${branch() || 'a detached HEAD'}; run: git checkout main && git pull --ff-only`);
  run('git', ['fetch', '--quiet', 'origin', '--tags']);
  const head = run('git', ['rev-parse', 'HEAD']).out;
  const remote = run('git', ['rev-parse', '--verify', '--quiet', 'refs/remotes/origin/main'], { allowFail: true }).out;
  if (head !== remote) refuse(`HEAD (${head.slice(0, 12)}) is not origin/main (${remote.slice(0, 12)}); run: git pull --ff-only`);
  if (!clean()) refuse('the working tree has uncommitted or untracked files; remove them, so the release is exactly origin/main');
  const onHead = run('git', ['tag', '--points-at', 'HEAD', '--list', 'v[0-9]*']).out;
  if (onHead) refuse(`HEAD is already released as ${onHead.split('\n').join(', ')}`);
  const version = readJson(PLUGIN).version;
  const calver = calverFromSemver(version);
  if (!calver) refuse(`the plugin version ${version} is not a release version; run "node scripts/release.mjs prepare" on the branch before merging`);
  const marketVersion = readJson(MARKET).plugins.find((p) => p.name === 'qaid')?.version;
  if (marketVersion !== version) refuse(`the marketplace lists version ${marketVersion}, but the plugin is ${version}`);
  const tag = `v${calver}`;
  const latest = run('git', ['tag', '--list', 'v[0-9]*']).out.split('\n').filter(Boolean).sort().pop() ?? null;
  if (!isNewerTag(tag, latest)) refuse(`${tag} is not newer than the latest release ${latest}`);
  const notes = run('git', ['log', '-1', '--format=%B', 'HEAD']).out;
  if (dryRun) {
    console.log(`tag: ${tag}\nplugin version: ${version}\nprevious release: ${latest ?? 'none'}\nnotes:\n${notes.split('\n').slice(0, 24).join('\n')}\ndry run: nothing was tagged, pushed or published`);
    return;
  }
  run('git', ['tag', '-a', tag, '-m', `Release ${calver}`, 'HEAD']);
  if (!run('git', ['push', '--quiet', 'origin', `refs/tags/${tag}`], { allowFail: true }).ok) {
    run('git', ['tag', '-d', tag]);
    refuse(`could not push ${tag}, so nothing was released; the local tag is removed again`);
  }
  const notesFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'qaid-release-')), 'notes.md');
  fs.writeFileSync(notesFile, `${notes}\n`);
  const r = run('gh', ['release', 'create', tag, '--verify-tag', '--latest', '--title', calver, '--notes-file', notesFile], { allowFail: true });
  if (!r.ok) refuse(`${tag} is pushed, but its GitHub Release could not be made; run: gh release create ${tag} --verify-tag --latest --title ${calver} --notes-file ${notesFile}`);
  console.log(`released ${tag}: ${r.out}`);
}

const [command, flag] = process.argv.slice(2);
if (command === 'prepare') prepare();
else if (command === 'publish') publish(flag === '--dry-run');
else { console.error('usage: node scripts/release.mjs prepare | publish [--dry-run]'); process.exit(2); }
