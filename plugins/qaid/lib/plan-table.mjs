import { route } from './router.mjs';
import { estimate } from './ledger.mjs';
import { pct, statusSegment } from './format.mjs';

/** The routing table Claude shows before a run: model, estimate and group per task, and the projected quota. */
export function planTable({ tasks, routing, models, quota, ledger }) {
  const projected = new Map((quota?.groups ?? []).map((g) => [g.key, g.h5?.remaining ?? null]));
  const rows = tasks.map((task) => {
    const r = route(task, { routing, models, quota });
    const est = r.model ? estimate(ledger, r.model, task.size ?? 'M') : null;
    if (r.model && est != null && projected.get(r.group) != null) projected.set(r.group, Math.max(0, projected.get(r.group) - est));
    return { id: task.id, title: task.title ?? '', size: task.size ?? 'M', risk: task.risk ?? 'low', model: r.model ?? 'Claude subagent', group: r.group ?? null, est };
  });
  const reviewer = route({ kind: 'review' }, { routing, models, quota }).model;
  return { rows, reviewer, projected };
}

export function formatPlanTable(table, quota) {
  const label = (key) => quota?.groups?.find((g) => g.key === key)?.label ?? '-';
  const lines = [`${'#'.padEnd(6)}${'Task'.padEnd(28)}${'Size'.padEnd(6)}${'Risk'.padEnd(6)}${'Model'.padEnd(30)}${'Est'.padEnd(6)}Group`];
  for (const r of table.rows) {
    const est = r.est == null ? '~?' : `~${pct(r.est)}`;
    lines.push(`${r.id.padEnd(6)}${r.title.slice(0, 26).padEnd(28)}${r.size.padEnd(6)}${r.risk.padEnd(6)}${r.model.padEnd(30)}${est.padEnd(6)}${label(r.group)}`);
  }
  lines.push(`Reviewer: ${table.reviewer ?? 'none available (Claude reviews alone)'}`);
  lines.push(`Quota now: ${statusSegment(quota, Date.now(), { color: false }).replace(/^AG /, '')}`);
  const projected = [...table.projected].filter(([, v]) => v != null).map(([key, v]) => `${label(key)} 5h ${pct(v)}`);
  if (projected.length) lines.push(`Projected after the run: ${projected.join(' | ')} (tasks marked ~? have no estimate yet)`);
  return lines.join('\n');
}
