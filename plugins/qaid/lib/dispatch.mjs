import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from './platform.mjs';
import { readJson, writeJsonAtomic } from './state.mjs';
import { resolveAgy } from './locate.mjs';
import { loadConfig, refreshQuota } from './refresh.mjs';
import { loadQuota, ageMs } from './quota.mjs';
import { currentModels } from './models.mjs';
import { loadRouting, route } from './router.mjs';
import { createWorktree, repoRoot, taskPaths, squash, removeWorktree, validTaskId, snapshot, headOf } from './worktree.mjs';
import { gate0 } from './gates.mjs';
import { review } from './review.mjs';
import { runAgent, schemaPath } from './agent.mjs';
import { installGuard } from './guard.mjs';
import { appendLedger } from './ledger.mjs';
import { loadSyncState } from './agy-config.mjs';

const MAX_FIX_ROUNDS = 2;

function taskFile(env, repo, id) {
  return path.join(path.dirname(taskPaths(env, repo, id).dir), `${id}.task.json`);
}

async function freshQuota(env, dir) {
  const cache = loadQuota(dir);
  return ageMs(cache) > 2 * 60_000 ? refreshQuota({ env }) : cache;
}

function bucket(quota, group) {
  return quota?.groups?.find((g) => g.key === group)?.h5?.remaining ?? null;
}

export function implementerPrompt(brief) {
  return [
    brief,
    '',
    '## How to work',
    '- Work only inside the current folder, which is a git worktree made for this task. Do not change files anywhere else.',
    '- Never write to ~/.claude or ~/.agents: they hold skills and settings that must stay read-only.',
    '- Do not commit. Leave your changes in the working tree.',
    '- Use the skills the task names. Run the checks it names before you finish.',
    '- Finish with the structured report: status, summary, files_changed, tests_run, concerns.',
  ].join('\n');
}

function fixPrompt(title, items) {
  return [title, '', ...items.map((i) => `- ${i}`), '', 'Fix these in the same folder, run the checks again, and finish with the structured report.'].join('\n');
}

/** Gates 0 and 1 with up to two fix rounds in the implementer's conversation. */
async function gateLoop(ctx, state) {
  for (;;) {
    state.gate0 = await gate0({ dir: state.worktree, base: state.base, checks: state.task.checks ?? [], allow: state.task.allow ?? [], env: ctx.env });
    let problems = state.gate0.problems;
    if (state.gate0.ok) {
      const quota = await freshQuota(ctx.env, ctx.dir);
      const r = await review({ ...ctx, quota, brief: state.brief, dir: state.worktree, base: state.base, gate: state.gate0 });
      state.review = r;
      if (r.reviewerChanged?.length) state.notes.push(`the reviewer changed files (${r.reviewerChanged.join(', ')}); its edits were undone`);
      if (!r.ok) { state.notes.push(`Gate 1 could not run: ${r.error}`); return 'needs-claude'; }
      if (r.verdict === 'approve') return 'ready';
      problems = r.issues.map((i) => `${i.severity ?? 'issue'}: ${i.file ?? ''}${i.line ? `:${i.line}` : ''} ${i.fix ?? ''}`.trim());
      if (!problems.length) problems = [r.summary || 'the reviewer asked for changes without details'];
    }
    if (state.rounds >= MAX_FIX_ROUNDS) return 'needs-claude';
    state.rounds += 1;
    const title = state.gate0.ok ? 'The reviewer asked for these changes:' : 'The automatic checks found these problems:';
    const r = await runAgent({ ...ctx.run, model: state.model, conversationId: state.conversationId, prompt: fixPrompt(title, problems), cwd: state.worktree, timeoutMs: ctx.timeoutMs });
    if (!r.ok) { state.notes.push(`fix round ${state.rounds} failed: ${r.kind}: ${r.error}`); return 'needs-claude'; }
    state.conversationId = r.conversationId;
    state.usage.push(r.usage);
  }
}

async function context(env) {
  const dir = stateDir(env);
  fs.mkdirSync(dir, { recursive: true });
  const agy = resolveAgy({ env, config: loadConfig(env) });
  if (!agy) throw new Error('the Antigravity CLI was not found. Run /qaid:doctor');
  installGuard(env);
  const routing = loadRouting(env);
  const models = await currentModels({ agy, env, dir });
  const skipPermissions = loadConfig(env).dispatch?.skipPermissions === true;
  return { env, dir, agy, routing, models, run: { agy, env, skipPermissions, schemaFile: schemaPath('report') } };
}

async function finish(ctx, state, status, quotaBefore) {
  const quotaAfter = await refreshQuota({ env: ctx.env });
  const result = {
    id: state.task.id, status, model: state.model, group: state.group, branch: state.branch, worktree: state.worktree,
    conversationId: state.conversationId, files: state.gate0?.files ?? [], gate0: state.gate0 ?? null,
    review: state.review ? { ok: state.review.ok, model: state.review.model, verdict: state.review.verdict, summary: state.review.summary, issues: state.review.issues } : null,
    rounds: state.rounds, attempts: state.attempts, usage: state.usage, quota: { before: quotaBefore?.groups ?? null, after: quotaAfter?.groups ?? null }, notes: state.notes,
  };
  writeJsonAtomic(taskFile(ctx.env, state.repo, state.task.id), { ...state, status });
  if (state.model) {
    const before = bucket(quotaBefore, state.group);
    const after = bucket(quotaAfter, state.group);
    appendLedger(ctx.dir, { task: state.task.id, model: state.model, size: state.task.size ?? 'M', status, rounds: state.rounds, used5h: before != null && after != null ? Math.max(0, before - after) : null, tokens: state.usage.reduce((n, u) => n + (u?.total_tokens ?? 0), 0) });
  }
  return result;
}

/** Run one task: route, implement, Gate 0, Gate 1, fix rounds, move up a model, or fall back to Claude. */
export async function dispatch({ env = process.env, repo, task, brief }) {
  if (!validTaskId(task?.id)) throw new Error(`task id "${task?.id}" must be 1-40 lowercase letters, digits or dashes`);
  const ctx = await context(env);
  const root = repoRoot(repo);
  const w = createWorktree({ env, repo: root, id: task.id });
  const timeoutMs = (ctx.routing.timeoutMinutes?.[task.size ?? 'M'] ?? 20) * 60_000;
  ctx.timeoutMs = timeoutMs;
  const state = { repo: root, task, brief, worktree: w.dir, branch: w.branch, base: w.base, model: null, group: null, conversationId: null, rounds: 0, attempts: [], usage: [], notes: [], gate0: null, review: null };
  if (w.reused) state.notes.push('continued in the existing worktree for this task');
  const quotaBefore = await freshQuota(env, ctx.dir);
  const tried = [];
  for (;;) {
    const quota = await freshQuota(env, ctx.dir);
    const pick = route(task, { routing: ctx.routing, models: ctx.models, quota, exclude: tried });
    if (!pick.model) {
      if (pick.wait) state.notes.push(`${pick.wait.model} frees up at ${pick.wait.until}; waiting is an option`);
      state.notes.push('no Antigravity model is available for this task within the quota reserves; implement it with a Claude subagent');
      for (const sk of pick.skipped) state.notes.push(`skipped ${sk.id}: ${sk.reason}`);
      return finish(ctx, state, 'fallback', quotaBefore);
    }
    tried.push(pick.model);
    state.model = pick.model;
    state.group = pick.group;
    let r = await runAgent({ ...ctx.run, model: pick.model, prompt: implementerPrompt(brief), cwd: w.dir, timeoutMs });
    if (!r.ok && r.kind === 'timeout' && r.conversationId) {
      r = await runAgent({ ...ctx.run, model: pick.model, conversationId: r.conversationId, prompt: 'Continue the task and finish with the structured report.', cwd: w.dir, timeoutMs });
    }
    state.attempts.push({ model: pick.model, outcome: r.ok ? 'done' : r.kind, error: r.ok ? undefined : r.error });
    if (!r.ok) {
      snapshot(w.dir);
      if (r.kind === 'quota') await refreshQuota({ env });
      continue;
    }
    state.conversationId = r.conversationId;
    state.usage.push(r.usage);
    if (r.report?.concerns?.length) state.notes.push(...r.report.concerns.map((c) => `implementer concern: ${c}`));
    const outcome = await gateLoop(ctx, state);
    return finish(ctx, state, outcome, quotaBefore);
  }
}

function loadTask(env, repo, id) {
  if (!validTaskId(id)) throw new Error(`task id "${id}" must be 1-40 lowercase letters, digits or dashes`);
  const saved = readJson(taskFile(env, repoRoot(repo), id));
  if (!saved) throw new Error(`no dispatched task "${id}" for this repository`);
  return saved;
}

/** Gate 2 follow-up: Claude's notes go to the implementer's conversation, then Gates 0 and 1 run again. */
export async function fix({ env = process.env, repo, id, notes }) {
  const ctx = await context(env);
  const saved = loadTask(env, repo, id);
  ctx.timeoutMs = (ctx.routing.timeoutMinutes?.[saved.task.size ?? 'M'] ?? 20) * 60_000;
  const state = { ...saved, rounds: 0, notes: [], attempts: saved.attempts ?? [], usage: saved.usage ?? [] };
  const quotaBefore = await freshQuota(env, ctx.dir);
  const r = await runAgent({ ...ctx.run, model: state.model, conversationId: state.conversationId, prompt: fixPrompt('Claude reviewed your work and asks for these changes:', [notes]), cwd: state.worktree, timeoutMs: ctx.timeoutMs });
  if (!r.ok) {
    state.notes.push(`the fix run failed: ${r.kind}: ${r.error}`);
    return finish(ctx, state, 'needs-claude', quotaBefore);
  }
  state.conversationId = r.conversationId;
  state.usage.push(r.usage);
  return finish(ctx, state, await gateLoop(ctx, state), quotaBefore);
}

/** After Claude approves: the task branch becomes one commit with Claude's message, ready to merge. */
export function accept({ env = process.env, repo, id, message }) {
  const saved = loadTask(env, repo, id);
  squash(saved.worktree, saved.base, message);
  const commit = headOf(saved.worktree);
  removeWorktree({ repo: saved.repo, dir: saved.worktree, branch: saved.branch, keepBranch: true });
  fs.rmSync(taskFile(env, saved.repo, id), { force: true });
  return { branch: saved.branch, commit };
}

export function discard({ env = process.env, repo, id }) {
  const saved = loadTask(env, repo, id);
  removeWorktree({ repo: saved.repo, dir: saved.worktree, branch: saved.branch });
  fs.rmSync(taskFile(env, saved.repo, id), { force: true });
  return { discarded: id };
}

export async function preflight({ env = process.env } = {}) {
  const dir = stateDir(env);
  fs.mkdirSync(dir, { recursive: true });
  const agy = resolveAgy({ env, config: loadConfig(env) });
  const problems = [];
  if (!agy) problems.push('the Antigravity CLI was not found');
  const quota = agy ? await freshQuota(env, dir) : null;
  if (agy && !quota?.groups?.length) problems.push(`quota could not be read: ${quota?.lastError?.message ?? 'unknown error'}`);
  const models = agy ? await currentModels({ agy, env, dir }) : [];
  if (agy && !models.length) problems.push('the model list could not be read');
  const skillsShared = loadSyncState(env).shared === true;
  if (!skillsShared) problems.push("Claude's skills are not shared with Antigravity yet (run /qaid:setup)");
  return { ok: !problems.length, agy: Boolean(agy), quota: quota?.groups ?? [], models: models.length, skillsShared, problems };
}

export function routeOnly({ env = process.env, task, quota, models }) {
  return route(task, { routing: loadRouting(env), models, quota });
}
