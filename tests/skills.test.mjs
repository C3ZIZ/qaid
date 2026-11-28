import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pluginDir, sandbox, qaid } from './helpers.mjs';

const skillsDir = path.join(pluginDir, 'skills');

for (const name of ['antigravity-driven-development', 'writing-antigravity-briefs']) {
  test(`${name} has valid frontmatter whose description only says when to use it`, () => {
    const text = fs.readFileSync(path.join(skillsDir, name, 'SKILL.md'), 'utf8');
    const fm = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? '';
    assert.match(fm, new RegExp(`^name: ${name}$`, 'm'));
    const description = /^description: (.+)$/m.exec(fm)?.[1] ?? '';
    assert.match(description, /^Use when /);
    assert.ok(fm.length < 1024, 'frontmatter under 1024 characters');
  });
}

test('every qaid command the skills mention exists', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const help = qaid(['help'], { env: s.env }).stdout;
  const text = fs.readdirSync(skillsDir).map((d) => fs.readFileSync(path.join(skillsDir, d, 'SKILL.md'), 'utf8')).join('\n');
  const used = [...text.matchAll(/\$Q ([a-z][a-z-]+)/g)].map((m) => m[1]);
  assert.ok(used.length >= 5);
  for (const cmd of new Set(used)) assert.match(help, new RegExp(`qaid ${cmd}\\b`), `qaid ${cmd} is in the help`);
});
