import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sandbox, fakeAgy, root } from './helpers.mjs';
import { parseModels, currentModels, groupOf } from '../plugins/qaid/lib/models.mjs';
import { loadRouting, profileFor, route } from '../plugins/qaid/lib/router.mjs';
import { parseUsage } from '../plugins/qaid/lib/quota.mjs';

const agy = { command: [process.execPath, fakeAgy] };
const fixtureGroups = (name) => parseUsage(JSON.parse(fs.readFileSync(path.join(root, 'tests', 'fixtures', name), 'utf8')));
const models = parseModels('Fetching available models...\ngemini-4-hydrogen-high\tGemini 4 Hydrogen (High)\ngemini-4-neon-high\tGemini 4 Neon (High)\ngemini-4-carbon-high\tGemini 4 Carbon (High)\nclaude-sonnet-5-5-high\tClaude Sonnet 5.5 (High)\nclaude-opus-5-5-high\tClaude Opus 5.5 (High)\ngemini-pro-orchestrator-neon\tOrchestrator (Neon)\n');

test('agy models output is parsed and the Fetching line is skipped', () => {
  assert.equal(models.length, 6);
  assert.deepEqual(models[0], { id: 'gemini-4-hydrogen-high', name: 'Gemini 4 Hydrogen (High)' });
});

test('each model maps to its quota group by display name', () => {
  const groups = fixtureGroups('usage-account.json');
  assert.equal(groupOf(models[1], groups), 'gemini');
  assert.equal(groupOf(models[3], groups), '3p');
  assert.equal(groupOf(models[5], groups), 'gemini');
  assert.equal(groupOf({ id: 'x', name: 'Unknown Model' }, groups), null);
});

test('the model list is cached for a day', async (t) => {
  const s = sandbox(); t.after(s.cleanup);
  fs.mkdirSync(s.stateDir, { recursive: true });
  const first = await currentModels({ agy, env: s.env, dir: s.stateDir });
  assert.ok(first.some((m) => m.id === 'gemini-4-neon-high'));
  const again = await currentModels({ agy: null, env: s.env, dir: s.stateDir });
  assert.deepEqual(again, first);
});

test('profiles follow size, risk and kind', () => {
  assert.equal(profileFor({ kind: 'docs' }), 'mechanical');
  assert.equal(profileFor({ size: 'S' }), 'small');
  assert.equal(profileFor({ size: 'M' }), 'feature');
  assert.equal(profileFor({ size: 'L' }), 'large');
  assert.equal(profileFor({ size: 'S', risk: 'high' }), 'hard');
  assert.equal(profileFor({ kind: 'review' }), 'reviewer');
});

test('the first available candidate above the reserve is chosen', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const routing = loadRouting(s.env);
  const r = route({ size: 'M' }, { routing, models, quota: { groups: fixtureGroups('usage-account.json') } });
  assert.equal(r.model, 'gemini-4-neon-high');
  assert.equal(r.group, 'gemini');
});

test('missing, retired and tried models are skipped with a reason', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const routing = { ...loadRouting(s.env), retires: { 'gemini-4-neon-high': '2026-11-01' } };
  const r = route({ size: 'M' }, { routing, models, quota: { groups: [] }, now: Date.parse('2026-11-28T00:00:00Z'), exclude: ['claude-sonnet-5-5-high'] });
  assert.deepEqual(r.skipped.map((x) => x.reason), ['retired on 2026-11-01', 'not available on this account', 'already tried']);
  assert.equal(r.model, null);
});

test('a group below its reserve moves the task to the other group', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const r = route({ size: 'M' }, { routing: loadRouting(s.env), models, quota: { groups: fixtureGroups('usage-low.json') } });
  assert.equal(r.model, 'claude-sonnet-5-5-high');
  assert.match(r.skipped[0].reason, /Gemini weekly quota is below the reserve/);
});

test('when only a 5-hour reset blocks a model and it is close, route says to wait', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const groups = fixtureGroups('usage-account.json');
  groups[0].h5 = { remaining: 0.02, resetAt: '2026-11-28T10:10:00.000Z' };
  const r = route({ size: 'M', model: 'gemini-4-neon-high' }, { routing: loadRouting(s.env), models, quota: { groups }, now: Date.parse('2026-11-28T10:00:00Z') });
  assert.equal(r.model, null);
  assert.deepEqual(r.wait, { model: 'gemini-4-neon-high', until: '2026-11-28T10:10:00.000Z' });
});

test('user overrides in config.json replace a profile', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  fs.mkdirSync(s.stateDir, { recursive: true });
  fs.writeFileSync(path.join(s.stateDir, 'config.json'), JSON.stringify({ routing: { profiles: { feature: ['gemini-4-carbon-high'] } } }));
  assert.deepEqual(loadRouting(s.env).profiles.feature, ['gemini-4-carbon-high']);
  assert.ok(loadRouting(s.env).profiles.small.length > 0, 'other profiles stay');
});
