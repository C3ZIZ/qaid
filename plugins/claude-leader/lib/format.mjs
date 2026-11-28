const RED = '\x1b[31m';
const YELLOW = '\x1b[33m';
const RESET = '\x1b[0m';
const WINDOW_NAMES = { h5: '5-hour', weekly: 'weekly' };

/** At or above this fraction a bucket counts as full. */
export const FULL = 0.999;

export function pct(x) {
  return x == null ? '?' : `${Math.floor(Math.round(x * 10000) / 100)}%`;
}

export function countdown(resetAt, now = Date.now()) {
  if (!resetAt) return null;
  const mins = Math.ceil((Date.parse(resetAt) - now) / 60_000);
  if (!(mins > 0)) return 'now';
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${m}m`;
}

export function ago(iso, now = Date.now()) {
  const t = Date.parse(iso ?? '');
  if (!Number.isFinite(t)) return 'never';
  const mins = Math.floor((now - t) / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const h = Math.floor(mins / 60);
  return h < 48 ? `${h}h ago` : `${Math.floor(h / 24)}d ago`;
}

export function bar(x) {
  const filled = x == null ? 0 : Math.round(x * 10);
  return '█'.repeat(filled) + '░'.repeat(10 - filled);
}

function paint(text, x, color) {
  if (!color || x == null) return text;
  if (x < 0.15) return RED + text + RESET;
  if (x < 0.3) return YELLOW + text + RESET;
  return text;
}

const bucketsOf = (g) => [['h5', g.h5], ['weekly', g.weekly]].filter(([, b]) => b);

function isFull(g) {
  const bs = bucketsOf(g);
  return bs.length > 0 && bs.every(([, b]) => b.remaining != null && b.remaining >= FULL);
}

function lowest(g) {
  return bucketsOf(g).map(([, b]) => b).filter((b) => b.remaining != null).sort((a, b) => a.remaining - b.remaining)[0] ?? null;
}

export function groupSummary(g, now, color) {
  if (isFull(g)) return `${g.short} full`;
  const short = { h5: '5h', weekly: 'wk' };
  const parts = bucketsOf(g).map(([w, b]) => `${short[w]} ${paint(pct(b.remaining), b.remaining, color)}`);
  const low = lowest(g);
  const cd = low && low.remaining < FULL ? countdown(low.resetAt, now) : null;
  return `${g.short} ${parts.join(' ')}${cd ? ` ↻${cd}` : ''}`;
}

/** The text after "AG" in the status line. */
export function statusSegment(cache, now = Date.now(), { color = true } = {}) {
  if (!cache) return 'AG …';
  if (cache.mode === 'api-key') return 'AG api-key';
  if (!cache.groups?.length) return cache.lastError ? 'AG ⚠ /claude-leader:doctor' : 'AG …';
  let text = `AG ${cache.groups.map((g) => groupSummary(g, now, color)).join(' │ ')}`;
  const readAt = Date.parse(cache.readAt ?? '');
  if (Number.isFinite(readAt) && now - readAt > 30 * 60_000) text += ' (old)';
  if (cache.lastError && !(Date.parse(cache.lastError.at) <= readAt)) text += ' ⚠';
  return text;
}

export function usageReport(cache, now = Date.now()) {
  if (!cache) return 'No Antigravity quota has been read yet. Run /claude-leader:doctor to check the setup.';
  if (cache.mode === 'api-key') return "Antigravity is connected with a Gemini API key, which has no account quota to show. Check the key's usage in Google AI Studio.";
  const lines = [cache.readAt ? `Antigravity quota · read ${ago(cache.readAt, now)}` : 'Antigravity quota'];
  const width = Math.max(6, ...cache.groups.map((g) => g.label.length)) + 2;
  for (const g of cache.groups) {
    bucketsOf(g).forEach(([w, b], i) => {
      const head = (i === 0 ? g.label : '').padEnd(width);
      const when = b.resetAt ? `resets in ${countdown(b.resetAt, now)}` : (b.remaining != null && b.remaining >= FULL ? 'full' : '');
      lines.push(`${head}${WINDOW_NAMES[w].padEnd(8)}${bar(b.remaining)} ${pct(b.remaining).padEnd(5)} ${when}`.trimEnd());
    });
  }
  if (cache.lastError) lines.push(`Last refresh failed ${ago(cache.lastError.at, now)}: ${cache.lastError.message}`);
  return lines.join('\n');
}

export function lowWarnings(cache, now = Date.now(), threshold = 0.2) {
  const out = [];
  for (const g of cache?.groups ?? []) {
    for (const [w, b] of bucketsOf(g)) {
      if (b.remaining != null && b.remaining < threshold) {
        const cd = countdown(b.resetAt, now);
        out.push(`${g.label} ${WINDOW_NAMES[w]} quota is at ${pct(b.remaining)}${cd ? `, resets in ${cd}` : ''}`);
      }
    }
  }
  return out;
}

export function sessionNotice(cache, now = Date.now()) {
  if (cache?.mode === 'api-key') return { line: 'Antigravity quota: not available with a Gemini API key.', warnings: [] };
  if (!cache?.groups?.length) {
    const why = cache?.lastError?.message ?? 'not read yet';
    return { line: `Antigravity quota: unavailable (${why}). Run /claude-leader:doctor.`, warnings: [] };
  }
  const warnings = lowWarnings(cache, now);
  const summary = statusSegment(cache, now, { color: false }).replace(/^AG /, '');
  return { line: `Antigravity quota: ${summary}${warnings.length ? ` · Low: ${warnings.join('; ')}` : ''}`, warnings };
}
