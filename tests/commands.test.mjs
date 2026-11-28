import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pluginDir } from './helpers.mjs';

const LAUNCHER = 'node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/qaid/bin/qaid.mjs"';

for (const name of ['usage', 'doctor', 'statusline', 'setup', 'sync', 'undo']) {
  test(`/qaid:${name} has a description and runs qaid through the launcher`, () => {
    const text = fs.readFileSync(path.join(pluginDir, 'commands', `${name}.md`), 'utf8');
    const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? '';
    assert.match(frontmatter, /^description: .+$/m);
    assert.match(frontmatter, /^allowed-tools: Bash\(node:\*\)$/m);
    assert.ok(text.includes(LAUNCHER), 'uses the stable launcher path');
  });
}
