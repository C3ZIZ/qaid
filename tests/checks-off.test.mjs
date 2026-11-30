import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sandbox, qaid, agyCalls } from './helpers.mjs';
import { addSkill } from './claude-home.mjs';

/** A sandbox as a new user has it: automatic checks off. */
function off() {
  const s = sandbox();
  fs.writeFileSync(path.join(s.stateDir, 'config.json'), '{}');
  return s;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('with automatic checks off, a session start never runs agy and says so', (t) => {
  const s = off(); t.after(s.cleanup);
  const r = qaid(['hook', 'session-start'], { env: s.env });
  const output = JSON.parse(r.stdout);
  assert.match(output.systemMessage, /Automatic Antigravity checks are off/);
  assert.deepEqual(agyCalls(s.logFile), []);
});

test('with automatic checks off, the status line never starts a refresh', async (t) => {
  const s = off(); t.after(s.cleanup);
  const r = qaid(['statusline'], { env: s.env, input: '{}' });
  assert.match(r.stdout, /^AG checks off/);
  assert.equal(qaid(['refresh'], { env: s.env }).code, 0);
  await sleep(800);
  assert.deepEqual(agyCalls(s.logFile), []);
});

test('with automatic checks off, usage --refresh and doctor do not run agy for quota', (t) => {
  const s = off(); t.after(s.cleanup);
  const u = qaid(['usage', '--refresh'], { env: s.env });
  assert.match(u.stdout, /type \/usage in Antigravity/);
  const d = qaid(['doctor'], { env: s.env });
  assert.equal(d.code, 0, d.stdout);
  assert.match(d.stdout, /Automatic checks: off/);
  assert.ok(!agyCalls(s.logFile).some((c) => c.includes('/usage')), 'no quota read');
});

test('with automatic checks off, sync shares skills but does not ask agy which skills it sees', (t) => {
  const s = off(); t.after(s.cleanup);
  addSkill(path.join(s.configDir, 'skills'), 'alpha');
  const r = qaid(['sync'], { env: s.env });
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /type \/skills in Antigravity/);
  assert.ok(!agyCalls(s.logFile).some((c) => c.includes('/skills')));
});
