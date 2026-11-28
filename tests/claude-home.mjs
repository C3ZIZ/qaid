// Builds a fake ~/.claude for tests: user skills, installed plugins, enabled flags.
import fs from 'node:fs';
import path from 'node:path';

export function addSkill(dir, name, body = 'x') {
  fs.mkdirSync(path.join(dir, name), { recursive: true });
  fs.writeFileSync(path.join(dir, name, 'SKILL.md'), `---\nname: ${name}\ndescription: test skill ${name}\n---\n${body}\n`);
}

export function addPlugin(configDir, id, { version = '1.0.0', scope = 'user', skillsField, skills = [], skillsDir = 'skills', enabled } = {}) {
  const [name, market] = id.split('@');
  const installPath = path.join(configDir, 'plugins', 'cache', market, name, version);
  fs.mkdirSync(path.join(installPath, '.claude-plugin'), { recursive: true });
  const manifest = { name, version };
  if (skillsField !== undefined) manifest.skills = skillsField;
  fs.writeFileSync(path.join(installPath, '.claude-plugin', 'plugin.json'), JSON.stringify(manifest));
  for (const skill of skills) addSkill(path.join(installPath, skillsDir), skill);
  const file = path.join(configDir, 'plugins', 'installed_plugins.json');
  const data = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { version: 2, plugins: {} };
  data.plugins[id] = [{ scope, installPath, version, ...(scope === 'project' ? { projectPath: '/some/project' } : {}) }];
  fs.writeFileSync(file, JSON.stringify(data));
  if (enabled !== undefined) {
    const settingsFile = path.join(configDir, 'settings.json');
    const settings = fs.existsSync(settingsFile) ? JSON.parse(fs.readFileSync(settingsFile, 'utf8')) : {};
    settings.enabledPlugins = { ...settings.enabledPlugins, [id]: enabled };
    fs.writeFileSync(settingsFile, JSON.stringify(settings));
  }
  return installPath;
}
