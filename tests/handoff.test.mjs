import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { sandbox, qaid, agyCalls } from './helpers.mjs';

const git = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8' });
const ok = `"${process.execPath}" -e "process.exit(0)"`;
const fail = `"${process.execPath}" -e "process.exit(1)"`;

function setup(extra = {}) {
  const s = sandbox({ GEMINI_API_KEY: undefined, AGY_ADC_AUTH: undefined, ...extra });
  const repo = path.join(s.home, 'project');
  fs.mkdirSync(repo, { recursive: true });
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.email', 'test@example.com');
  git(repo, 'config', 'user.name', 'Test');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'init');
  const files = (task, brief = 'Change something.') => {
    fs.writeFileSync(path.join(s.home, 'task.json'), JSON.stringify(task));
    fs.writeFileSync(path.join(s.home, 'brief.md'), brief);
    return ['--task', path.join(s.home, 'task.json'), '--brief', path.join(s.home, 'brief.md'), '--repo', repo];
  };
  const run = (args) => {
    const r = qaid(args, { env: s.env });
    let json = null;
    try { json = JSON.parse(r.stdout); } catch { /* shown in the assertion */ }
    return { ...r, json };
  };
  return { s, repo, files, run };
}

test('dispatch refuses to run without a mode chosen for this run, and runs nothing', (t) => {
  const { s, files, run } = setup(); t.after(s.cleanup);
  const r = run(['dispatch', ...files({ id: 't1', size: 'S' })]);
  assert.equal(r.json.status, 'failed');
  assert.match(r.json.error, /--mode must be one of api, handoff, full/);
  assert.deepEqual(agyCalls(s.logFile), []);
});

test('api mode is refused under a personal sign-in, before anything runs', (t) => {
  const { s, files, run } = setup(); t.after(s.cleanup);
  const r = run(['dispatch', '--mode', 'api', ...files({ id: 't1', size: 'S' })]);
  assert.equal(r.json.status, 'failed');
  assert.match(r.json.error, /Gemini API key/);
  assert.deepEqual(agyCalls(s.logFile), []);
});

test('api mode runs the task when Antigravity uses a Gemini API key', (t) => {
  const { s, files, run } = setup({ GEMINI_API_KEY: 'test-key', FAKE_AGY_MODE: 'api-key' }); t.after(s.cleanup);
  fs.mkdirSync(path.join(s.home, '.gemini', 'antigravity-cli'), { recursive: true });
  fs.writeFileSync(path.join(s.home, '.gemini', 'antigravity-cli', 'settings.json'), JSON.stringify({ modelProvider: 'gemini' }));
  const r = run(['dispatch', '--mode', 'api', ...files({ id: 't1', size: 'S', checks: [ok] })]);
  assert.equal(r.json.status, 'ready', r.stdout);
  assert.ok(r.json.model);
});

test('handoff prepares the worktree and brief for the user, and never runs agy', (t) => {
  const { s, files, run } = setup(); t.after(s.cleanup);
  const r = run(['dispatch', '--mode', 'handoff', ...files({ id: 't1', size: 'S', checks: [ok] }, 'Add b.txt.')]);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.equal(r.json.status, 'handoff');
  assert.ok(fs.existsSync(r.json.worktree));
  assert.match(fs.readFileSync(r.json.briefFile, 'utf8'), /Add b\.txt\./);
  assert.ok(path.relative(r.json.worktree, r.json.briefFile).startsWith('..'), 'the brief is not part of the change');
  assert.ok(r.json.model, 'a suggested model');
  assert.match(r.json.instructions, /qaid collect/);
  assert.deepEqual(agyCalls(s.logFile), []);
});

test('collect checks the user’s work in the worktree and hands it to Claude, without agy', (t) => {
  const { s, files, run, repo } = setup(); t.after(s.cleanup);
  const h = run(['dispatch', '--mode', 'handoff', ...files({ id: 't1', size: 'S', checks: [ok], allow: ['b.txt'] })]);
  const empty = run(['collect', '--id', 't1', '--repo', repo]);
  assert.equal(empty.json.status, 'checks-failed');
  assert.match(empty.json.gate0.problems.join(), /changed no files/);
  fs.writeFileSync(path.join(h.json.worktree, 'b.txt'), 'two\n');
  const r = run(['collect', '--id', 't1', '--repo', repo]);
  assert.equal(r.json.status, 'ready', r.stdout);
  assert.deepEqual(r.json.files, ['b.txt']);
  assert.equal(r.json.base, h.json.base);
  assert.equal(r.json.review, null, 'no Antigravity review in handoff');
  const accepted = run(['accept', '--id', 't1', '--message', path.join(s.home, 'brief.md'), '--repo', repo]);
  assert.equal(accepted.json.status, 'accepted');
  assert.deepEqual(agyCalls(s.logFile), []);
});

test('collect reports failing checks; fix in handoff writes the notes for the user', (t) => {
  const { s, files, run, repo } = setup(); t.after(s.cleanup);
  const h = run(['dispatch', '--mode', 'handoff', ...files({ id: 't1', size: 'S', checks: [fail] })]);
  fs.writeFileSync(path.join(h.json.worktree, 'b.txt'), 'two\n');
  assert.equal(run(['collect', '--id', 't1', '--repo', repo]).json.status, 'checks-failed');
  fs.writeFileSync(path.join(s.home, 'notes.md'), 'Rename b.txt to c.txt.');
  const f = run(['fix', '--mode', 'handoff', '--id', 't1', '--notes', path.join(s.home, 'notes.md'), '--repo', repo]);
  assert.equal(f.json.status, 'handoff', f.stdout);
  assert.match(fs.readFileSync(f.json.briefFile, 'utf8'), /Rename b\.txt to c\.txt\./);
  assert.deepEqual(agyCalls(s.logFile), []);
});

test('preflight and plan-table in handoff mode never run agy, even with no agy installed', (t) => {
  const { s, run } = setup({ QAID_AGY_CMD: JSON.stringify([path.join('/nonexistent', 'agy')]) }); t.after(s.cleanup);
  fs.writeFileSync(path.join(s.stateDir, 'config.json'), '{}');
  const pre = run(['preflight', '--mode', 'handoff']);
  assert.equal(pre.json.mode, 'handoff');
  assert.ok(!pre.json.problems.some((p) => /CLI|quota|model list/.test(p)), pre.stdout);
  fs.writeFileSync(path.join(s.home, 'tasks.json'), JSON.stringify([{ id: 'a', size: 'S' }]));
  const table = qaid(['plan-table', '--mode', 'handoff', '--tasks', path.join(s.home, 'tasks.json')], { env: s.env });
  assert.equal(table.code, 0, table.stderr);
  assert.match(table.stdout, /gemini-4/);
});

test('api mode under a personal sign-in never runs agy, not even for the model list', (t) => {
  const { s, run } = setup(); t.after(s.cleanup);
  fs.writeFileSync(path.join(s.home, 'tasks.json'), JSON.stringify([{ id: 'a', size: 'S' }]));
  qaid(['plan-table', '--mode', 'api', '--tasks', path.join(s.home, 'tasks.json')], { env: s.env });
  fs.writeFileSync(path.join(s.home, 'task.json'), JSON.stringify({ id: 'a', size: 'S' }));
  run(['route', '--mode', 'api', '--task', path.join(s.home, 'task.json')]);
  const pre = run(['preflight', '--mode', 'api']);
  assert.equal(pre.json.ok, false);
  assert.deepEqual(agyCalls(s.logFile), []);
});

test('collect only takes handed-off tasks', (t) => {
  const { s, files, run, repo } = setup(); t.after(s.cleanup);
  run(['dispatch', '--mode', 'full', ...files({ id: 't1', size: 'S' })]);
  const r = run(['collect', '--id', 't1', '--repo', repo]);
  assert.equal(r.json.status, 'failed');
  assert.match(r.json.error, /not handed off/);
});

test('every round of handoff fix notes stays in the brief, and a dirty main checkout is noted', (t) => {
  const { s, files, run, repo } = setup(); t.after(s.cleanup);
  fs.writeFileSync(path.join(repo, 'a.txt'), 'changed\n');
  const h = run(['dispatch', '--mode', 'handoff', ...files({ id: 't1', size: 'S' })]);
  assert.match(h.json.notes.join(), /uncommitted changes/);
  for (const n of ['First note.', 'Second note.']) {
    fs.writeFileSync(path.join(s.home, 'notes.md'), n);
    run(['fix', '--mode', 'handoff', '--id', 't1', '--notes', path.join(s.home, 'notes.md'), '--repo', repo]);
  }
  const brief = fs.readFileSync(h.json.briefFile, 'utf8');
  assert.match(brief, /First note\.[\s\S]*Second note\./);
});

test('a fix in full mode on a handed-off task routes to a model the account has', (t) => {
  const { s, files, run, repo } = setup({ FAKE_AGY_MODELS: 'gemini-4-hydrogen-high,claude-sonnet-5-5-high,claude-opus-5-5-high' }); t.after(s.cleanup);
  fs.writeFileSync(path.join(s.stateDir, 'config.json'), '{}');
  const h = run(['dispatch', '--mode', 'handoff', ...files({ id: 't1', size: 'M' })]);
  assert.equal(h.json.model, 'gemini-4-neon-high', 'suggested from the table, unchecked');
  fs.writeFileSync(path.join(s.home, 'notes.md'), 'Do it.');
  const f = run(['fix', '--mode', 'full', '--id', 't1', '--notes', path.join(s.home, 'notes.md'), '--repo', repo]);
  assert.notEqual(f.json.model, 'gemini-4-neon-high', f.stdout);
  assert.ok(['ready', 'needs-claude'].includes(f.json.status), f.stdout);
  assert.ok(agyCalls(s.logFile).some((c) => c.includes('--model') && c.includes(f.json.model)));
});
