import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sandbox } from './helpers.mjs';
import { addSkill, addPlugin } from './claude-home.mjs';
import { collectSources, claudeSkillIndex } from '../plugins/qaid/lib/sources.mjs';

test('user skills are listed, and dot folders and folders without SKILL.md are skipped', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const dir = path.join(s.configDir, 'skills');
  addSkill(dir, 'alpha');
  addSkill(dir, 'beta');
  addSkill(path.join(dir, '.trash'), 'old');
  fs.mkdirSync(path.join(dir, 'empty'), { recursive: true });
  const src = collectSources({ env: s.env });
  assert.equal(src.userSkillsDir, dir);
  assert.deepEqual(src.userSkills, ['alpha', 'beta']);
});

test('enabled user-scope plugins are included with their skills folders', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const p = addPlugin(s.configDir, 'tools@market', { skills: ['one', 'two'] });
  const [plugin] = collectSources({ env: s.env }).plugins;
  assert.equal(plugin.name, 'tools');
  assert.deepEqual(plugin.skillDirs, [path.join(p, 'skills')]);
  assert.deepEqual(plugin.skills, ['one', 'two']);
});

test('a skills folder declared in plugin.json is used', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const p = addPlugin(s.configDir, 'ui@market', { skillsField: './.claude/skills/', skillsDir: '.claude/skills', skills: ['design'] });
  assert.deepEqual(collectSources({ env: s.env }).plugins[0].skillDirs, [path.join(p, '.claude', 'skills')]);
});

test('a declared folder outside the plugin is ignored', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  addPlugin(s.configDir, 'bad@market', { skillsField: '../../../' });
  assert.deepEqual(collectSources({ env: s.env }).plugins, []);
});

test('disabled and project-scope plugins, and Qaid itself, are left out', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  addPlugin(s.configDir, 'off@market', { skills: ['x'], enabled: false });
  addPlugin(s.configDir, 'proj@market', { skills: ['y'], scope: 'project' });
  addPlugin(s.configDir, 'qaid@qaid', { skills: ['antigravity-driven-development'] });
  const src = collectSources({ env: s.env });
  assert.deepEqual(src.plugins, []);
  assert.deepEqual(src.skipped.map((x) => [x.id, x.reason]), [['off@market', 'disabled in Claude Code'], ['proj@market', 'project scope']]);
});

test('a plugin installed from two marketplaces is shared once, the newest version winning', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  addPlugin(s.configDir, 'sp@dev', { version: '6.4.0', skills: ['brainstorming'] });
  addPlugin(s.configDir, 'sp@main', { version: '6.4.1', skills: ['brainstorming'] });
  const src = collectSources({ env: s.env });
  assert.equal(src.plugins.length, 1);
  assert.equal(src.plugins[0].id, 'sp@main');
  assert.deepEqual(src.skipped, [{ id: 'sp@dev', reason: 'duplicate of sp@main' }]);
});

test('the skill index maps each name to its real folder, user skills first', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  addSkill(path.join(s.configDir, 'skills'), 'shared');
  const p = addPlugin(s.configDir, 'tools@market', { skills: ['shared', 'own'] });
  const index = claudeSkillIndex(collectSources({ env: s.env }));
  assert.equal(index.get('shared'), fs.realpathSync(path.join(s.configDir, 'skills', 'shared')));
  assert.equal(index.get('own'), fs.realpathSync(path.join(p, 'skills', 'own')));
});

test('a machine without Claude files gives empty sources', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  assert.deepEqual(collectSources({ env: s.env }), { userSkillsDir: null, userSkills: [], plugins: [], skipped: [] });
});
