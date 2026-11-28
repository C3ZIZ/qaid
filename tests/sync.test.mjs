import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sandbox, qaid, agyCalls } from './helpers.mjs';
import { addSkill, addPlugin } from './claude-home.mjs';

const skillsJson = (s) => path.join(s.home, '.gemini', 'config', 'skills.json');
const readEntries = (s) => JSON.parse(fs.readFileSync(skillsJson(s), 'utf8')).entries.map((e) => e.path);
const copy = (s, name) => path.join(s.home, '.gemini', 'skills', name);

function setup(extra = {}) {
  const s = sandbox({ FAKE_AGY_PLUGINS: JSON.stringify([{ name: 'tools', enabled: true }]), ...extra });
  addSkill(path.join(s.configDir, 'skills'), 'alpha');
  const pluginPath = addPlugin(s.configDir, 'tools@market', { skills: ['tool-skill'] });
  addPlugin(s.configDir, 'qaid@qaid', { skills: ['antigravity-driven-development'] });
  addSkill(path.join(s.home, '.gemini', 'skills'), 'alpha', 'old copy');
  fs.mkdirSync(path.join(s.home, '.gemini', 'config'), { recursive: true });
  fs.writeFileSync(path.join(s.home, '.gemini', 'config', 'import_manifest.json'), JSON.stringify({ imports: [{ name: 'tools', source: 'claude-code' }] }));
  return { s, pluginPath };
}

test('a dry run shows the plan and changes nothing', (t) => {
  const { s } = setup(); t.after(s.cleanup);
  const r = qaid(['sync', '--dry-run'], { env: s.env });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /Would move 1 old copies out of ~\/\.gemini\/skills into a backup: alpha/);
  assert.match(r.stdout, /Would disable 1 plugins Antigravity imported as copies: tools/);
  assert.equal(fs.existsSync(skillsJson(s)), false);
  assert.ok(fs.existsSync(copy(s, 'alpha')));
});

test('sync shares the Claude folders, cleans up the copies and proves Antigravity reads Claude', (t) => {
  const { s, pluginPath } = setup(); t.after(s.cleanup);
  const r = qaid(['sync'], { env: s.env });
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.deepEqual(readEntries(s), [path.join(s.configDir, 'skills'), path.join(s.stateDir, 'skill-links', 'tools')]);
  assert.equal(fs.realpathSync(path.join(s.stateDir, 'skill-links', 'tools')), fs.realpathSync(path.join(pluginPath, 'skills')));
  assert.equal(fs.existsSync(copy(s, 'alpha')), false);
  assert.ok(agyCalls(s.logFile).some((c) => c.join(' ') === 'plugin disable tools'));
  assert.match(r.stdout, /✓ Antigravity sees all 2 Claude skills, read from Claude's folders/);
  assert.doesNotMatch(fs.readFileSync(skillsJson(s), 'utf8'), /cache[\\/]+qaid[\\/]+qaid/, "Qaid's own skills are never shared");
});

test('a second sync has nothing left to clean up', (t) => {
  const { s } = setup({ FAKE_AGY_PLUGINS: '[]' }); t.after(s.cleanup);
  qaid(['sync'], { env: s.env });
  const r = qaid(['sync'], { env: s.env });
  assert.match(r.stdout, /was already current/);
  assert.doesNotMatch(r.stdout, /Moved/);
});

test('undo restores the copies, re-enables the imported plugin and removes the skills file', (t) => {
  const { s } = setup(); t.after(s.cleanup);
  qaid(['sync'], { env: s.env });
  const r = qaid(['undo'], { env: s.env });
  assert.equal(r.code, 0, r.stderr);
  assert.match(fs.readFileSync(path.join(copy(s, 'alpha'), 'SKILL.md'), 'utf8'), /old copy/);
  assert.ok(agyCalls(s.logFile).some((c) => c.join(' ') === 'plugin enable tools'));
  assert.equal(fs.existsSync(skillsJson(s)), false);
  assert.equal(fs.existsSync(path.join(s.stateDir, 'skill-links')), false);
  assert.match(qaid(['undo'], { env: s.env }).stdout, /Nothing to undo/);
});

test('a different copy managed by another tool is reported and fails the check', (t) => {
  const { s } = setup({ FAKE_AGY_PLUGINS: '[]' }); t.after(s.cleanup);
  addSkill(path.join(s.home, '.agents', 'skills'), 'alpha', 'another tool');
  const r = qaid(['sync'], { env: s.env });
  assert.equal(r.code, 1);
  assert.match(r.stdout, /alpha differs from the Claude skill of the same name/);
  assert.match(r.stdout, /✗ Antigravity is missing 0 and reads 1 from other copies: alpha/);
});

test('skills.json that is not valid JSON stops sync with one line and stays unchanged', (t) => {
  const { s } = setup(); t.after(s.cleanup);
  fs.writeFileSync(skillsJson(s), '{ broken');
  const r = qaid(['sync'], { env: s.env });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /^qaid sync: .*not valid JSON/);
  assert.equal(fs.readFileSync(skillsJson(s), 'utf8'), '{ broken');
});

test('after setup, each session start follows a plugin update to its new folder, and touches nothing else', (t) => {
  const { s } = setup(); t.after(s.cleanup);
  qaid(['sync'], { env: s.env });
  const callsAfterSync = agyCalls(s.logFile).length;
  addSkill(path.join(s.home, '.gemini', 'skills'), 'alpha', 'a new copy');
  const updated = addPlugin(s.configDir, 'tools@market', { version: '2.0.0', skills: ['tool-skill'] });
  qaid(['hook', 'session-start'], { env: s.env });
  assert.deepEqual(readEntries(s), [path.join(s.configDir, 'skills'), path.join(s.stateDir, 'skill-links', 'tools')]);
  assert.equal(fs.realpathSync(path.join(s.stateDir, 'skill-links', 'tools')), fs.realpathSync(path.join(updated, 'skills')));
  assert.ok(fs.existsSync(copy(s, 'alpha')), 'the hook never moves copies');
  assert.ok(!agyCalls(s.logFile).slice(callsAfterSync).some((c) => c[0] === 'plugin'), 'the hook never changes plugins');
});

test('doctor reports whether skills are shared', (t) => {
  const { s } = setup(); t.after(s.cleanup);
  assert.match(qaid(['doctor'], { env: s.env }).stdout, /Skills: not shared with Antigravity yet \(run \/qaid:setup\)/);
  qaid(['sync'], { env: s.env });
  assert.match(qaid(['doctor'], { env: s.env }).stdout, /Skills: Antigravity reads 2 Claude folders in place/);
});

test('a ~/.gemini/skills folder that links to Claude never makes sync move Claude skills', (t) => {
  const s = sandbox({ FAKE_AGY_PLUGINS: '[]' }); t.after(s.cleanup);
  addSkill(path.join(s.configDir, 'skills'), 'alpha');
  fs.mkdirSync(path.join(s.home, '.gemini'), { recursive: true });
  fs.symlinkSync(path.join(s.configDir, 'skills'), path.join(s.home, '.gemini', 'skills'), 'junction');
  const r = qaid(['sync'], { env: s.env });
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.ok(fs.existsSync(path.join(s.configDir, 'skills', 'alpha', 'SKILL.md')), 'the Claude skill stays');
  assert.doesNotMatch(r.stdout, /Moved/);
});

test('before setup, a session start never shares skills', (t) => {
  const { s } = setup(); t.after(s.cleanup);
  qaid(['hook', 'session-start'], { env: s.env });
  assert.equal(fs.existsSync(skillsJson(s)), false);
  assert.match(qaid(['doctor'], { env: s.env }).stdout, /Skills: not shared with Antigravity yet/);
});

test('after undo, a session start does not share skills again', (t) => {
  const { s } = setup(); t.after(s.cleanup);
  qaid(['sync'], { env: s.env });
  qaid(['undo'], { env: s.env });
  qaid(['hook', 'session-start'], { env: s.env });
  assert.equal(fs.existsSync(skillsJson(s)), false);
});

test('undo keeps only what it could not undo, so a later undo finishes cleanly', (t) => {
  const { s } = setup({ FAKE_AGY_PLUGINS: '[]' }); t.after(s.cleanup);
  addSkill(path.join(s.configDir, 'skills'), 'beta');
  addSkill(path.join(s.home, '.gemini', 'skills'), 'beta', 'old beta');
  qaid(['sync'], { env: s.env });
  addSkill(path.join(s.home, '.gemini', 'skills'), 'alpha', 'made again by the user');
  const first = qaid(['undo'], { env: s.env });
  assert.equal(first.code, 1);
  assert.match(fs.readFileSync(path.join(copy(s, 'beta'), 'SKILL.md'), 'utf8'), /old beta/);
  fs.rmSync(copy(s, 'alpha'), { recursive: true });
  const second = qaid(['undo'], { env: s.env });
  assert.equal(second.code, 0, second.stderr);
  assert.match(fs.readFileSync(path.join(copy(s, 'alpha'), 'SKILL.md'), 'utf8'), /old copy/);
  assert.match(qaid(['undo'], { env: s.env }).stdout, /Nothing to undo/);
});

test('a failing plugin list is reported instead of silently skipping the disable step', (t) => {
  const { s } = setup({ FAKE_AGY_PLUGINS: 'not json' }); t.after(s.cleanup);
  const r = qaid(['sync'], { env: s.env });
  assert.equal(r.code, 1);
  assert.match(r.stdout, /could not list Antigravity's plugins/);
});

test('sync refuses to change anything when the Antigravity CLI is missing', (t) => {
  const { s } = setup({ QAID_AGY_CMD: undefined, PATH: path.dirname(process.execPath), Path: undefined }); t.after(s.cleanup);
  const r = qaid(['sync'], { env: s.env });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Antigravity CLI was not found/);
  assert.ok(fs.existsSync(copy(s, 'alpha')), 'nothing was moved');
});

test('the same skill name in two Claude folders is reported as a clash, not as missing', (t) => {
  const { s } = setup({ FAKE_AGY_PLUGINS: '[]' }); t.after(s.cleanup);
  addPlugin(s.configDir, 'more@market', { skills: ['alpha'] });
  const r = qaid(['sync'], { env: s.env });
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.stdout, /alpha is in more than one Claude folder/);
});
