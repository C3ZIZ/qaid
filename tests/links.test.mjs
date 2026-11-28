import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sandbox } from './helpers.mjs';
import { addPlugin } from './claude-home.mjs';
import { collectSources } from '../plugins/qaid/lib/sources.mjs';
import { linkPaths, ensureLinks, removeLinks, linksDir } from '../plugins/qaid/lib/links.mjs';

test('each plugin skills folder gets a link whose path has no plugins folder in it', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const p = addPlugin(s.configDir, 'tools@market', { skills: ['one'] });
  const sources = collectSources({ env: s.env });
  const [link] = linkPaths(s.env, sources.plugins);
  assert.equal(link, path.join(linksDir(s.env), 'tools'));
  assert.doesNotMatch(path.relative(s.stateDir, link), /plugins/);
  ensureLinks(s.env, sources.plugins);
  assert.equal(fs.realpathSync(link), fs.realpathSync(path.join(p, 'skills')));
  assert.ok(fs.existsSync(path.join(link, 'one', 'SKILL.md')));
});

test('a plugin update re-points its link, and links for removed plugins are deleted', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  addPlugin(s.configDir, 'tools@market', { skills: ['one'] });
  addPlugin(s.configDir, 'gone@market', { skills: ['two'] });
  ensureLinks(s.env, collectSources({ env: s.env }).plugins);
  const updated = addPlugin(s.configDir, 'tools@market', { version: '2.0.0', skills: ['one'] });
  const installed = path.join(s.configDir, 'plugins', 'installed_plugins.json');
  const data = JSON.parse(fs.readFileSync(installed, 'utf8'));
  delete data.plugins['gone@market'];
  fs.writeFileSync(installed, JSON.stringify(data));
  ensureLinks(s.env, collectSources({ env: s.env }).plugins);
  assert.equal(fs.realpathSync(path.join(linksDir(s.env), 'tools')), fs.realpathSync(path.join(updated, 'skills')));
  assert.equal(fs.existsSync(path.join(linksDir(s.env), 'gone')), false);
});

test('a second skills folder of the same plugin gets its own numbered link, and removeLinks clears them all', (t) => {
  const s = sandbox(); t.after(s.cleanup);
  const p = addPlugin(s.configDir, 'ui@market', { skillsField: './extra', skills: ['a'] });
  fs.mkdirSync(path.join(p, 'extra', 'b'), { recursive: true });
  fs.writeFileSync(path.join(p, 'extra', 'b', 'SKILL.md'), 'x');
  const plugins = collectSources({ env: s.env }).plugins;
  assert.deepEqual(linkPaths(s.env, plugins).map((x) => path.basename(x)), ['ui', 'ui-2']);
  ensureLinks(s.env, plugins);
  removeLinks(s.env);
  assert.equal(fs.existsSync(linksDir(s.env)), false);
  assert.ok(fs.existsSync(path.join(p, 'skills', 'a', 'SKILL.md')), 'the Claude folders are untouched');
});
