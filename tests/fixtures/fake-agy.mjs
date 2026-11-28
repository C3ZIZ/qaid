#!/usr/bin/env node
// Replays recorded agy output. FAKE_AGY_MODE picks the scenario; FAKE_AGY_LOG records each call.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const mode = process.env.FAKE_AGY_MODE || 'account';
const args = process.argv.slice(2);
if (process.env.FAKE_AGY_LOG) fs.appendFileSync(process.env.FAKE_AGY_LOG, `${JSON.stringify(args)}\n`);

if (args[0] === '--version') {
  console.log(process.env.FAKE_AGY_VERSION || '1.5.19');
  process.exit(0);
}
if (args[0] === 'update') {
  console.log('Antigravity CLI is up to date.');
  process.exit(0);
}
if (args[0] === '-p' && args[1] === '/usage') {
  if (mode === 'api-key') { console.error('/usage is not available when connected with a GEMINI_API_KEY.'); process.exit(2); }
  if (mode === 'signed-out') { console.error('Error: not signed in. Run agy to sign in.'); process.exit(1); }
  if (mode === 'garbage') { console.log('this is not json'); process.exit(0); }
  if (mode === 'slow') { setTimeout(() => process.exit(0), 60_000); }
  else {
    process.stdout.write(fs.readFileSync(path.join(here, `usage-${mode}.json`), 'utf8'));
    process.exit(0);
  }
} else if (args.includes('--model') && !args.includes('-p')) {
  // A task or review run: the prompt arrives on stdin.
  const model = args[args.indexOf('--model') + 1];
  const conversation = args.includes('--conversation') ? args[args.indexOf('--conversation') + 1] : `conv-${model}-${Date.now()}`;
  const prompt = fs.readFileSync(0, 'utf8');
  if (process.env.FAKE_AGY_PROMPT_LOG) fs.appendFileSync(process.env.FAKE_AGY_PROMPT_LOG, `${JSON.stringify({ model, prompt })}\n`);
  const usage = { input_tokens: 1000, output_tokens: 200, thinking_tokens: 0, cache_read_tokens: 0, total_tokens: 1200 };
  if ((process.env.FAKE_AGY_QUOTA_MODELS || '').split(',').includes(model)) {
    console.log(JSON.stringify({ conversation_id: conversation, status: 'ERROR', error: 'You have exhausted your quota on this model.', usage }));
    process.exit(1);
  }
  if (prompt.includes('QAID-REVIEW') && process.env.FAKE_AGY_REVIEW_WRITES) {
    fs.writeFileSync(path.join(process.cwd(), 'reviewer-was-here.txt'), 'x');
    fs.appendFileSync(path.join(process.cwd(), 'fake-change.txt'), 'edited by reviewer\n');
  }
  if (prompt.includes('QAID-REVIEW')) {
    const verdict = process.env.FAKE_AGY_VERDICT || 'approve';
    const issues = verdict === 'approve' ? [] : [{ severity: 'important', file: 'fake-change.txt', line: 1, fix: 'say reviewed' }];
    console.log(JSON.stringify({ conversation_id: conversation, status: 'SUCCESS', response: 'reviewed', structured_output: { verdict, summary: 'fake review', issues }, usage }));
    process.exit(0);
  }
  const mode = process.env.FAKE_AGY_TASK || 'write';
  if (mode === 'crash') process.exit(3);
  if (mode === 'write') fs.appendFileSync(path.join(process.cwd(), 'fake-change.txt'), `${model}\n`);
  if (mode === 'main-write') fs.appendFileSync(process.env.FAKE_AGY_MAIN_FILE, 'written outside the worktree\n');
  if (mode === 'blocked') {
    console.log(JSON.stringify({ conversation_id: conversation, status: 'SUCCESS', response: 'blocked', structured_output: { status: 'blocked', summary: 'cannot continue: the API key is missing', files_changed: [], tests_run: [], concerns: [] }, usage }));
    process.exit(0);
  }
  console.log(JSON.stringify({ conversation_id: conversation, status: 'SUCCESS', response: 'done', structured_output: { status: 'done', summary: 'fake work', files_changed: ['fake-change.txt'], tests_run: [], concerns: [] }, usage }));
  process.exit(0);
} else if (args[0] === 'models') {
  console.log('Fetching available models...');
  const ids = (process.env.FAKE_AGY_MODELS || 'gemini-4-hydrogen-medium,gemini-4-hydrogen-high,gemini-4-neon-medium,gemini-4-neon-high,gemini-4-carbon-high,claude-opus-5-5-high,claude-sonnet-5-5-high').split(',');
  const names = { 'gemini-4-hydrogen-medium': 'Gemini 4 Hydrogen (Medium)', 'gemini-4-hydrogen-high': 'Gemini 4 Hydrogen (High)', 'gemini-4-neon-medium': 'Gemini 4 Neon (Medium)', 'gemini-4-neon-high': 'Gemini 4 Neon (High)', 'gemini-4-carbon-high': 'Gemini 4 Carbon (High)', 'claude-opus-5-5-high': 'Claude Opus 5.5 (High)', 'claude-sonnet-5-5-high': 'Claude Sonnet 5.5 (High)' };
  for (const id of ids) console.log(`${id}\t${names[id] ?? id}`);
  process.exit(0);
} else if (args[0] === 'plugin' && args[1] === 'list') {
  console.log(process.env.FAKE_AGY_PLUGINS || '[]');
  process.exit(0);
} else if (args[0] === 'plugin' && (args[1] === 'disable' || args[1] === 'enable')) {
  console.log(`Plugin ${args[2]} ${args[1]}d.`);
  process.exit(Number(process.env.FAKE_AGY_PLUGIN_EXIT || 0));
} else if (args[0] === '-p' && args[1] === '/skills') {
  // Antigravity's order: ~/.gemini/skills, ~/.agents/skills, then skills.json entries; the first name wins.
  const home = process.env.QAID_FAKE_HOME;
  const dirs = [path.join(home, '.gemini', 'skills'), path.join(home, '.agents', 'skills')];
  try {
    const config = JSON.parse(fs.readFileSync(path.join(home, '.gemini', 'config', 'skills.json'), 'utf8'));
    for (const e of config.entries ?? []) dirs.push(e.path);
  } catch { /* no skills.json */ }
  const seen = new Map();
  for (const dir of dirs) {
    let names = [];
    try { names = fs.readdirSync(dir); } catch { continue; }
    for (const name of names.sort()) {
      const file = path.join(dir, name, 'SKILL.md');
      if (!name.startsWith('.') && fs.existsSync(file) && !seen.has(name)) seen.set(name, { name, path: file });
    }
  }
  console.log(JSON.stringify({ status: 'SUCCESS', command: { name: 'skills', data: { skills: [...seen.values()] } } }));
  process.exit(0);
} else {
  console.error(`fake agy: unsupported arguments: ${args.join(' ')}`);
  process.exit(64);
}
