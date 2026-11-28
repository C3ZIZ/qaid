import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sandbox, agyCalls, fakeAgy } from './helpers.mjs';
import { addSkill, addPlugin } from './claude-home.mjs';
import { collectSources, claudeSkillIndex } from '../plugins/qaid/lib/sources.mjs';
import { findDuplicates, applyDuplicates, undoActions, sameSkill, listAgyPlugins } from '../plugins/qaid/lib/duplicates.mjs';

const agy = { command: [process.execPath, fakeAgy] };

/** Claude has user skills alpha and beta, and plugin tools; Antigravity has old copies of them. */
function setup(s) {
  const claudeSkills = path.join(s.configDir, 'skills');
  addSkill(claudeSkills, 'alpha', 'same');
  addSkill(claudeSkills, 'beta', 'claude version');
  addPlugin(s.configDir, 'tools@market', { skills: ['tool-skill'] });
  const copies = path.join(s.home, '.gemini', 'skills');
  addSkill(copies, 'alpha', 'old copy');
  addSkill(copies, 'gemini-only');
  fs.mkdirSync(copies, { recursive: true });
  fs.symlinkSync(path.join(claudeSkills, 'beta'), path.join(copies, 'beta'), 'junction');
  const agents = path.join(s.home, '.agents', 'skills');
  addSkill(agents, 'alpha', 'same');
  addSkill(agents, 'beta', 'another tool version');
  fs.mkdirSync(path.join(s.home, '.gemini', 'config'), { recursive: true });
  fs.writeFileSync(path.join(s.home, '.gemini', 'config', 'import_manifest.json'), JSON.stringify({
    imports: [{ name: 'tools', source: 'claude-code' }, { name: 'other', source: 'gemini' }],
  }));
  const sources = collectSources({ env: s.env });
  return { sources, index: claudeSkillIndex(sources) };
}

const plugins = [{ name: 'tools', enabled: true }, { name: 'other', enabled: true }, { name: 'old', enabled: false }];

test('old copies are found: real folders to move, imported plugins to disable, other tools reported', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const { sources, index } = setup(s);
  const dup = findDuplicates({ env: s.env, sources, index, agyPlugins: plugins });
  assert.deepEqual(dup.move, [{ name: 'alpha', from: path.join(s.home, '.gemini', 'skills', 'alpha') }]);
  assert.deepEqual(dup.disable, ['tools']);
  assert.deepEqual(dup.differ, [{ name: 'beta', path: path.join(s.home, '.agents', 'skills', 'beta') }]);
});

test('sameSkill is true for the same folder or identical files', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const { index } = setup(s);
  assert.equal(sameSkill(path.join(s.home, '.agents', 'skills', 'alpha'), index.get('alpha')), true);
  assert.equal(sameSkill(path.join(s.home, '.gemini', 'skills', 'beta'), index.get('beta')), true);
  assert.equal(sameSkill(path.join(s.home, '.agents', 'skills', 'beta'), index.get('beta')), false);
});

test('applying moves copies into the backup and disables imported plugins; undo puts both back', async (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const { sources, index } = setup(s);
  const dup = findDuplicates({ env: s.env, sources, index, agyPlugins: plugins });
  const backupRoot = path.join(s.stateDir, 'backups', 'run1');
  const { actions, failures } = await applyDuplicates({ dup, agy, env: s.env, backupRoot });
  assert.deepEqual(failures, []);
  assert.equal(fs.existsSync(path.join(s.home, '.gemini', 'skills', 'alpha')), false);
  assert.ok(fs.existsSync(path.join(backupRoot, 'gemini-skills', 'alpha', 'SKILL.md')));
  assert.ok(fs.lstatSync(path.join(s.home, '.gemini', 'skills', 'beta')).isSymbolicLink(), 'the link into Claude stays');
  assert.deepEqual(agyCalls(s.logFile).at(-1), ['plugin', 'disable', 'tools']);
  const undo = await undoActions({ actions, agy, env: s.env });
  assert.deepEqual(undo.failures, []);
  assert.match(fs.readFileSync(path.join(s.home, '.gemini', 'skills', 'alpha', 'SKILL.md'), 'utf8'), /old copy/);
  assert.deepEqual(agyCalls(s.logFile).at(-1), ['plugin', 'enable', 'tools']);
});

test('undo leaves a folder the user re-created and reports it', async (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const { sources, index } = setup(s);
  const dup = findDuplicates({ env: s.env, sources, index, agyPlugins: [] });
  const { actions } = await applyDuplicates({ dup, agy, env: s.env, backupRoot: path.join(s.stateDir, 'backups', 'r') });
  addSkill(path.join(s.home, '.gemini', 'skills'), 'alpha', 'made again by the user');
  const undo = await undoActions({ actions, agy, env: s.env });
  assert.match(undo.failures[0], /exists again/);
  assert.match(fs.readFileSync(path.join(s.home, '.gemini', 'skills', 'alpha', 'SKILL.md'), 'utf8'), /made again/);
});

test('a failed disable is reported and not recorded', async (t) => {
  const s = sandbox({ FAKE_AGY_PLUGIN_EXIT: '1' }); t.after(s.cleanup);
  const { actions, failures } = await applyDuplicates({ dup: { move: [], disable: ['tools'], differ: [] }, agy, env: s.env, backupRoot: path.join(s.stateDir, 'b') });
  assert.deepEqual(actions, []);
  assert.match(failures[0], /could not disable the Antigravity copy of tools/);
});

test('listAgyPlugins reads agy plugin list --json', async (t) => {
  const s = sandbox({ FAKE_AGY_PLUGINS: JSON.stringify(plugins) }); t.after(s.cleanup);
  assert.deepEqual(await listAgyPlugins(agy, { env: s.env }), plugins);
  assert.deepEqual(await listAgyPlugins(null), []);
});

test('each cleanup action is reported as it happens, so an interrupted sync can still be undone', async (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const { sources, index } = setup(s);
  const dup = findDuplicates({ env: s.env, sources, index, agyPlugins: plugins });
  const seen = [];
  await applyDuplicates({ dup, agy, env: s.env, backupRoot: path.join(s.stateDir, 'backups', 'r'), onAction: (a) => seen.push(a.type) });
  assert.deepEqual(seen, ['move', 'disable-plugin']);
});

test('a move from inside Claude or ~/.agents is always refused', async (t) => {
  const s = sandbox(); t.after(s.cleanup);
  addSkill(path.join(s.configDir, 'skills'), 'alpha');
  const dup = { move: [{ name: 'alpha', from: path.join(s.configDir, 'skills', 'alpha') }], disable: [], differ: [] };
  const { actions, failures } = await applyDuplicates({ dup, agy, env: s.env, backupRoot: path.join(s.stateDir, 'b') });
  assert.deepEqual(actions, []);
  assert.match(failures[0], /refused to move .* inside Claude/);
  assert.ok(fs.existsSync(path.join(s.configDir, 'skills', 'alpha', 'SKILL.md')));
});

test('imported plugin folders are moved into the backup too, because disabled plugins still claim their skill names', async (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const { sources, index } = setup(s);
  const importedDir = path.join(s.home, '.gemini', 'config', 'plugins', 'tools');
  addSkill(path.join(importedDir, 'skills'), 'tool-skill', 'imported copy');
  const listed = [{ name: 'tools', enabled: false, path: importedDir }, { name: 'elsewhere', enabled: false, path: path.join(s.home, 'not-gemini', 'x') }];
  const dup = findDuplicates({ env: s.env, sources, index, agyPlugins: listed });
  assert.deepEqual(dup.disable, []);
  assert.deepEqual(dup.movePlugins, [{ name: 'tools', from: importedDir }]);
  const backupRoot = path.join(s.stateDir, 'backups', 'p');
  const { actions } = await applyDuplicates({ dup, agy, env: s.env, backupRoot });
  assert.equal(fs.existsSync(importedDir), false);
  assert.ok(fs.existsSync(path.join(backupRoot, 'gemini-plugins', 'tools', 'skills', 'tool-skill', 'SKILL.md')));
  await undoActions({ actions, agy, env: s.env });
  assert.ok(fs.existsSync(path.join(importedDir, 'skills', 'tool-skill', 'SKILL.md')));
});
