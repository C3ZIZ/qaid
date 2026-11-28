import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sandbox, fakeAgy } from './helpers.mjs';
import { addSkill } from './claude-home.mjs';
import { checkSkills, listAgySkills } from '../plugins/qaid/lib/verify-skills.mjs';

test('every Claude skill must reach Antigravity from its own folder or an identical copy', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const claude = path.join(s.home, 'claude');
  const other = path.join(s.home, 'other');
  for (const n of ['a', 'b', 'c', 'd']) addSkill(claude, n, `claude ${n}`);
  addSkill(other, 'b', 'claude b');
  addSkill(other, 'c', 'changed');
  const index = new Map(['a', 'b', 'c', 'd'].map((n) => [n, fs.realpathSync(path.join(claude, n))]));
  const seen = [
    { name: 'a', path: path.join(claude, 'a', 'SKILL.md') },
    { name: 'b', path: path.join(other, 'b', 'SKILL.md') },
    { name: 'c', path: path.join(other, 'c', 'SKILL.md') },
  ];
  assert.deepEqual(checkSkills(index, seen), { ok: false, total: 4, missing: ['d'], elsewhere: [{ name: 'c', path: path.join(other, 'c', 'SKILL.md') }] });
  assert.equal(checkSkills(new Map([['a', index.get('a')]]), seen).ok, true);
});

test('listAgySkills reads agy -p /skills', async (t) => {
  const s = sandbox(); t.after(s.cleanup);
  addSkill(path.join(s.home, '.gemini', 'skills'), 'zz');
  const skills = await listAgySkills({ command: [process.execPath, fakeAgy] }, { env: s.env });
  assert.deepEqual(skills.map((x) => x.name), ['zz']);
});

test('listAgySkills throws a clear error when agy fails', async () => {
  await assert.rejects(listAgySkills({ command: [process.execPath, path.join(path.sep, 'no-such-dir', 'missing-agy.mjs')] }), /agy \/skills failed/);
});
