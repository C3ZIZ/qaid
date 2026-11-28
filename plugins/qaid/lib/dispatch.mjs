import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from './platform.mjs';
import { readJson, writeJsonAtomic } from './state.mjs';
import { resolveAgy } from './locate.mjs';
import { loadConfig, refreshQuota } from './refresh.mjs';
import { loadQuota, ageMs } from './quota.mjs';
import { currentModels } from './models.mjs';
import { loadRouting, route } from './router.mjs';
import { createWorktree, repoRoot, taskPaths, squash, removeWorktree, validTaskId, snapshot, headOf, mainStatus, newChanges } from './worktree.mjs';
import { gate0 } from './gates.mjs';
import { review } from './review.mjs';
import { runAgent, schemaPath } from './agent.mjs';
import { installGuard } from './guard.mjs';
import { appendLedger, startRun, endRun } from './ledger.mjs';
import { loadSyncState } from './agy-config.mjs';

const MAX_FIX_ROUNDS = 2;

function checkId(id) {
  if (!validTaskId(id)) throw new Error(`task id "${id}" must be 1-40 lowercase letters, digits or dashes`);
}

/** The saved task: the single record of a task's base, branch and worktree. */
function taskFile(env, repo, id) {
  return path.join(path.dirname(taskPaths(env, repo, id).dir), `${id}.task.json`);
}

function saveState(env, state) {
  writeJsonAtomic(taskFile(env, state.repo, state.task.id), state);
}

async function freshQuota(env, dir) {
  const cache = loadQuota(dir);
  return ageMs(cache) > 2 * 60_000 ? refreshQuota({ env }) : cache;
}

const remaining5h = (quota, group) => quota?.groups?.find((g) => g.key === group)?.h5?.remaining ?? null;

export function implementerPrompt(brief, previousModel) {
  const lines = [
    brief,
    '',
    '## How to work',
    '- Work only inside the current folder, which is a git worktree made for this task. Do not change files anywhere else, including the main checkout of this repository.',
    '- Never write to ~/.claude, ~/.agents or ~/.ssh: they must stay read-only.',
    '- Never print, copy or commit secret values such as keys, tokens or the contents of .env files.',
    '- Do not commit. Leave your changes in the working tree.',
    '- Use the skills the task names. Run the checks it names before you finish.',
    '- Finish with the structured report: status (blocked only when you cannot go on), summary, files_changed, tests_run, concerns.',
  ];
  if (previousModel) {
    lines.push('', '## Earlier work', `Another model (${previousModel}) already worked on this task. Its partial work is in this folder (see git diff against the task base). Continue from it instead of starting over.`);
  }
  return lines.join('\n');
}

function fixPrompt(title, items) {
  return [title, '', ...items.map((i) => `- ${i}`), '', 'Fix these in the same folder, run the checks again, and finish with the structured report.'].join('\n');
}

/** One implementer turn. A timeout with a known conversation is resumed once. */
async function implement(ctx, state, prompt, conversationId) {
  const env = { ...ctx.env, QAID_REPO: state.repo, QAID_WORKTREE: state.worktree };
  const base = { ...ctx.run, env, model: state.model, cwd: state.worktree, timeoutMs: ctx.timeoutMs };
  let r = await runAgent({ ...base, conversationId, prompt });
  if (!r.ok && r.kind === 'timeout' && r.conversationId) {
    r = await runAgent({ ...base, conversationId: r.conversationId, prompt: 'Continue the task and finish with the structured report.' });
  }
  if (r.ok) {
    state.conversationId = r.conversationId;
    state.usage.push(r.usage);
    if (r.report) state.report = r.report;
  }
  return r;
}

/** Gates 0 and 1 with up to two fix rounds in the implementer's conversation. */
async function gateLoop(ctx, state) {
  for (;;) {
    if (state.report?.status === 'blocked') {
      state.notes.push(`the implementer is blocked: ${state.report.summary}`);
      return 'needs-claude';
    }
    const g = await gate0({ dir: state.worktree, base: state.base, checks: state.task.checks ?? [], allow: state.task.allow ?? [], env: ctx.env });
    const outside = newChanges(state.mainBefore, mainStatus(state.repo));
    if (outside.length) {
      g.problems.push(`changed files in the main checkout: ${outside.join(', ')}`);
      g.ok = false;
    }
    if (g.ok && (state.task.checks ?? []).length && !(state.report?.tests_run ?? []).length) {
      state.notes.push('the implementer reported no tests run, although the task names checks');
    }
    state.gate0 = g;
    let problems = g.problems;
    if (g.ok) {
      const quota = await freshQuota(ctx.env, ctx.dir);
      const r = await review({ ...ctx, quota, brief: state.brief, dir: state.worktree, base: state.base, gate: g, implementer: { model: state.model, group: state.group } });
      state.review = r;
      if (r.ok) state.reviews.push({ model: r.model, group: r.group, tokens: r.usage?.total_tokens ?? 0 });
      if (r.reviewerChanged?.length) state.notes.push(`the reviewer changed files (${r.reviewerChanged.join(', ')}); its edits were undone`);
      if (!r.ok) { state.notes.push(`Gate 1 could not run: ${r.error}`); return 'needs-claude'; }
      if (r.verdict === 'approve') return 'ready';
      problems = r.issues.map((i) => `${i.severity ?? 'issue'}: ${i.file ?? ''}${i.line ? `:${i.line}` : ''} ${i.fix ?? ''}`.trim());
      if (!problems.length) problems = [r.summary || 'the reviewer asked for changes without details'];
    }
    if (state.rounds >= MAX_FIX_ROUNDS) return 'rounds-exhausted';
    state.rounds += 1;
    const title = g.ok ? 'The reviewer asked for these changes:' : 'The automatic checks found these problems:';
    const r = await implement(ctx, state, fixPrompt(title, problems), state.conversationId);
    if (!r.ok) { state.notes.push(`fix round ${state.rounds} failed: ${r.kind}: ${r.error}`); return 'needs-claude'; }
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

/** Record costs. A group's quota drop is split between the implementer and the reviews that used the same group. */
async function finish(ctx, state, status, quotaBefore) {
  const quotaAfter = await refreshQuota({ env: ctx.env });
  const parallel = ctx.runMarker ? endRun(ctx.runMarker) : false;
  saveState(ctx.env, { ...state, status });
  const used = (group) => {
    const before = remaining5h(quotaBefore, group);
    const after = remaining5h(quotaAfter, group);
    return before != null && after != null ? Math.max(0, before - after) : null;
  };
  const size = state.task.size ?? 'M';
  const sharedWithReview = state.reviews.some((r) => r.group === state.group);
  if (state.model) {
    appendLedger(ctx.dir, {
      role: 'implementer', task: state.task.id, model: state.model, group: state.group, size, status, rounds: state.rounds,
      used5h: used(state.group), overlap: parallel || sharedWithReview || state.attempts.length > 1, phase: state.phase ?? 'dispatch',
      tokens: state.usage.reduce((n, u) => n + (u?.total_tokens ?? 0), 0),
    });
  }
  const byGroup = new Map();
  for (const r of state.reviews) byGroup.set(r.group, [...(byGroup.get(r.group) ?? []), r]);
  for (const [group, reviews] of byGroup) {
    const total = group === state.group ? null : used(group);
    for (const r of reviews) {
      appendLedger(ctx.dir, { role: 'reviewer', task: state.task.id, model: r.model, group, size, used5h: total == null ? null : total / reviews.length, overlap: parallel || group === state.group, tokens: r.tokens });
    }
  }
  return {
    id: state.task.id, status, model: state.model, group: state.group, branch: state.branch, worktree: state.worktree, base: state.base,
    conversationId: state.conversationId, files: state.gate0?.files ?? [], gate0: state.gate0 ?? null, report: state.report ?? null,
    review: state.review ? { ok: state.review.ok, model: state.review.model, verdict: state.review.verdict, summary: state.review.summary, issues: state.review.issues } : null,
    rounds: state.rounds, attempts: state.attempts, usage: state.usage,
    quota: { before: quotaBefore?.groups ?? null, after: quotaAfter?.groups ?? null }, notes: state.notes,
  };
}

/** Run one task: route, implement, Gate 0, Gate 1, fix rounds, move up one model, or fall back to Claude. */
export async function dispatch({ env = process.env, repo, task, brief }) {
  checkId(task?.id);
  const root = repoRoot(repo);
  const ctx = await context(env);
  const saved = readJson(taskFile(env, root, task.id));
  const w = createWorktree({ env, repo: root, id: task.id, base: saved?.base });
  ctx.timeoutMs = (ctx.routing.timeoutMinutes?.[task.size ?? 'M'] ?? 20) * 60_000;
  const state = {
    repo: root, task, brief, worktree: w.dir, branch: w.branch, base: w.base, model: null, group: null, conversationId: null,
    rounds: 0, attempts: [], usage: [], reviews: [], notes: [], gate0: null, review: null, report: null, mainBefore: mainStatus(root),
  };
  if (w.reused) state.notes.push('continued in the existing worktree for this task');
  if (state.mainBefore) state.notes.push('the main checkout has uncommitted changes; the task works from the last commit and cannot see them');
  saveState(env, state);
  ctx.runMarker = startRun(ctx.dir);
  const quotaBefore = await freshQuota(env, ctx.dir);
  const tried = [];
  let previous = null;
  let movedUp = false;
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
    Object.assign(state, { model: pick.model, group: pick.group, conversationId: null, rounds: 0, report: null });
    const r = await implement(ctx, state, implementerPrompt(brief, previous), null);
    state.attempts.push({ model: pick.model, outcome: r.ok ? 'done' : r.kind, error: r.ok ? undefined : r.error });
    if (!r.ok) {
      snapshot(w.dir);
      previous = pick.model;
      if (r.kind === 'quota') await refreshQuota({ env });
      saveState(env, state);
      continue;
    }
    if (r.report?.concerns?.length) state.notes.push(...r.report.concerns.map((c) => `implementer concern: ${c}`));
    const outcome = await gateLoop(ctx, state);
    if (outcome === 'rounds-exhausted' && !movedUp) {
      movedUp = true;
      appendLedger(ctx.dir, { role: 'implementer', task: task.id, model: pick.model, group: pick.group, size: task.size ?? 'M', status: 'moved-up', rounds: state.rounds, used5h: null, overlap: true, phase: 'dispatch' });
      snapshot(w.dir);
      previous = pick.model;
      state.notes.push(`${pick.model} did not pass in ${MAX_FIX_ROUNDS} fix rounds; moving up one model`);
      continue;
    }
    return finish(ctx, state, outcome === 'rounds-exhausted' ? 'needs-claude' : outcome, quotaBefore);
  }
}

function loadTask(env, repo, id) {
  checkId(id);
  const saved = readJson(taskFile(env, repoRoot(repo), id));
  if (!saved) throw new Error(`no dispatched task "${id}" for this repository`);
  return saved;
}

/** Gate 2 follow-up: Claude's notes go to the implementer's conversation, then Gates 0 and 1 run again. */
export async function fix({ env = process.env, repo, id, notes }) {
  const saved = loadTask(env, repo, id);
  const ctx = await context(env);
  ctx.timeoutMs = (ctx.routing.timeoutMinutes?.[saved.task.size ?? 'M'] ?? 20) * 60_000;
  const state = { ...saved, rounds: 0, notes: [], usage: [], reviews: [], attempts: saved.attempts ?? [], phase: 'fix' };
  ctx.runMarker = startRun(ctx.dir);
  const quotaBefore = await freshQuota(env, ctx.dir);
  const prompt = state.conversationId
    ? fixPrompt('Claude reviewed your work and asks for these changes:', [notes])
    : `${implementerPrompt(state.brief, state.model)}\n\n${fixPrompt('Claude reviewed the work so far and asks for these changes:', [notes])}`;
  const r = await implement(ctx, state, prompt, state.conversationId);
  if (!r.ok) {
    state.notes.push(`the fix run failed: ${r.kind}: ${r.error}`);
    return finish(ctx, state, 'needs-claude', quotaBefore);
  }
  const outcome = await gateLoop(ctx, state);
  return finish(ctx, state, outcome === 'rounds-exhausted' ? 'needs-claude' : outcome, quotaBefore);
}

/** After Claude approves: the task branch becomes one commit with Claude's message, ready to merge. */
export function accept({ env = process.env, repo, id, message }) {
  if (!String(message ?? '').trim()) throw new Error('the commit message is empty');
  const saved = loadTask(env, repo, id);
  squash(saved.worktree, saved.base, message);
  const commit = headOf(saved.worktree);
  removeWorktree({ repo: saved.repo, dir: saved.worktree, branch: saved.branch, keepBranch: true });
  fs.rmSync(taskFile(env, saved.repo, id), { force: true });
  return { status: 'accepted', branch: saved.branch, commit };
}

/** Remove a task's worktree and branch, even when its saved record is missing. */
export function discard({ env = process.env, repo, id }) {
  checkId(id);
  const root = repoRoot(repo);
  const saved = readJson(taskFile(env, root, id));
  const { dir, branch } = saved ? { dir: saved.worktree, branch: saved.branch } : taskPaths(env, root, id);
  removeWorktree({ repo: root, dir, branch });
  fs.rmSync(taskFile(env, root, id), { force: true });
  return { status: 'discarded', id };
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
