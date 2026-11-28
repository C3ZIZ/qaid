import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sandbox } from './helpers.mjs';
import { writeSkillsConfig, removeOwnedEntries, skillsJsonPath, loadSyncState } from '../plugins/qaid/lib/agy-config.mjs';

const read = (s) => JSON.parse(fs.readFileSync(skillsJsonPath(s.env), 'utf8'));
const write = (s, value) => {
  fs.mkdirSync(path.dirname(skillsJsonPath(s.env)), { recursive: true });
  fs.writeFileSync(skillsJsonPath(s.env), typeof value === 'string' ? value : JSON.stringify(value));
};

test('a new skills.json lists every Claude skills folder, and Qaid records them as its own', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const r = writeSkillsConfig({ env: s.env, desired: ['/c/skills', '/c/plugins/a/skills'] });
  assert.equal(r.changed, true);
  assert.deepEqual(read(s), { entries: [{ path: '/c/skills' }, { path: '/c/plugins/a/skills' }] });
  assert.deepEqual(loadSyncState(s.env).ownedEntries, ['/c/skills', '/c/plugins/a/skills']);
});

test('running again with the same folders changes nothing', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  writeSkillsConfig({ env: s.env, desired: ['/c/skills'] });
  assert.equal(writeSkillsConfig({ env: s.env, desired: ['/c/skills'] }).changed, false);
});

test("the user's own entries and settings are kept, and an entry they already had is not taken over", (t) => {
  const s = sandbox(); t.after(s.cleanup);
  write(s, { inherits: [{ path: '/team/skills.json' }], entries: [{ path: '/mine' }, { path: '/c/skills', exclude: ['x'] }] });
  const r = writeSkillsConfig({ env: s.env, desired: ['/c/skills', '/c/plugins/a/skills'] });
  assert.deepEqual(read(s), {
    inherits: [{ path: '/team/skills.json' }],
    entries: [{ path: '/mine' }, { path: '/c/skills', exclude: ['x'] }, { path: '/c/plugins/a/skills' }],
  });
  assert.deepEqual(r.owned, ['/c/plugins/a/skills']);
});

test('an updated plugin folder replaces the old one', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  writeSkillsConfig({ env: s.env, desired: ['/c/skills', '/c/sp/6.4.1/skills'] });
  writeSkillsConfig({ env: s.env, desired: ['/c/skills', '/c/sp/6.4.2/skills'] });
  assert.deepEqual(read(s).entries, [{ path: '/c/skills' }, { path: '/c/sp/6.4.2/skills' }]);
});

test('skills.json that is not valid JSON is left unchanged', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  write(s, '{ "entries": [ // broken');
  assert.throws(() => writeSkillsConfig({ env: s.env, desired: ['/c/skills'] }), /not valid JSON/);
  assert.equal(fs.readFileSync(skillsJsonPath(s.env), 'utf8'), '{ "entries": [ // broken');
});

test("removing Qaid's entries keeps the user's and deletes a file Qaid created", (t) => {
  const s = sandbox(); t.after(s.cleanup);
  writeSkillsConfig({ env: s.env, desired: ['/c/skills'] });
  removeOwnedEntries({ env: s.env });
  assert.equal(fs.existsSync(skillsJsonPath(s.env)), false);
  write(s, { entries: [{ path: '/mine' }] });
  writeSkillsConfig({ env: s.env, desired: ['/c/skills'] });
  removeOwnedEntries({ env: s.env });
  assert.deepEqual(read(s), { entries: [{ path: '/mine' }] });
  assert.deepEqual(loadSyncState(s.env).ownedEntries, []);
});
