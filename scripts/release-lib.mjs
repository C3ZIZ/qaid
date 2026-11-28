// Release names: the moment of the release in Riyadh time (UTC+3, no daylight saving),
// as a tag vYY.MM.DD.HH.MM and as a semver plugin version YY.M.DDHHMM that Claude Code can compare.
const RIYADH_OFFSET_MS = 3 * 60 * 60 * 1000;
const pad = (n) => String(n).padStart(2, '0');

export function releaseVersion(date = new Date()) {
  const t = new Date(date.getTime() + RIYADH_OFFSET_MS);
  const yy = pad(t.getUTCFullYear() % 100);
  const mm = pad(t.getUTCMonth() + 1);
  const dd = pad(t.getUTCDate());
  const hh = pad(t.getUTCHours());
  const mi = pad(t.getUTCMinutes());
  const calver = `${yy}.${mm}.${dd}.${hh}.${mi}`;
  return { calver, tag: `v${calver}`, semver: `${Number(yy)}.${Number(mm)}.${Number(`${dd}${hh}${mi}`)}` };
}

/** The release name behind a plugin version, or null when the version is not a release version. */
export function calverFromSemver(semver) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(semver));
  if (!m) return null;
  const [, yy, month, rest] = m;
  const digits = rest.padStart(6, '0');
  if (digits.length !== 6) return null;
  const [dd, hh, mi] = [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4, 6)].map(Number);
  const mo = Number(month);
  if (mo < 1 || mo > 12 || dd < 1 || dd > 31 || hh > 23 || mi > 59) return null;
  return `${pad(Number(yy))}.${pad(mo)}.${pad(dd)}.${pad(hh)}.${pad(mi)}`;
}

/** Release tags have fixed-width parts, so text order is time order. */
export function isNewerTag(tag, latest) {
  return !latest || tag > latest;
}
