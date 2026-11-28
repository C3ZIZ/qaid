import fs from 'node:fs';
import path from 'node:path';

export function readText(file) {
  try { return fs.readFileSync(file, 'utf8'); }
  catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}

/** Parsed JSON, or `fallback` when the file is missing or is not valid JSON. */
export function readJson(file, fallback = null) {
  const text = readText(file);
  if (text == null) return fallback;
  try { return JSON.parse(text.replace(/^\uFEFF/, '')); }
  catch { return fallback; }
}

function pause(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Write through a temporary file and a rename, so readers never see half a file.
 * A symlink is followed, so the file it points to is updated and the link stays,
 * and an existing file keeps its permissions.
 */
export function writeTextAtomic(file, text) {
  let target = file;
  let mode;
  try {
    target = fs.realpathSync(file);
    mode = fs.statSync(target).mode & 0o777;
  } catch { /* a new file */ }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = `${target}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  fs.writeFileSync(tmp, text, mode === undefined ? undefined : { mode });
  if (mode !== undefined) fs.chmodSync(tmp, mode);
  for (let attempt = 0; ; attempt++) {
    try { fs.renameSync(tmp, target); return; }
    catch (e) {
      // Windows refuses to replace a file another process has open; retry briefly.
      if (attempt >= 5 || (e.code !== 'EPERM' && e.code !== 'EBUSY')) {
        fs.rmSync(tmp, { force: true });
        throw e;
      }
      pause(50);
    }
  }
}

export function writeJsonAtomic(file, value) {
  writeTextAtomic(file, `${JSON.stringify(value, null, 2)}\n`);
}

/** Take a lock file. Returns false while another holder's lock is younger than staleMs. */
export function tryLock(file, staleMs) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(file, String(process.pid), { flag: 'wx' });
      return true;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let age;
      try { age = Date.now() - fs.statSync(file).mtimeMs; } catch { continue; }
      if (age <= staleMs) return false;
      // Rename before removing, so two processes never both break the same stale lock.
      const stale = `${file}.stale.${process.pid}.${Math.random().toString(36).slice(2)}`;
      try { fs.renameSync(file, stale); } catch { continue; }
      fs.rmSync(stale, { force: true });
    }
  }
  return false;
}

export function unlock(file) {
  fs.rmSync(file, { force: true });
}

/** Save a file's old contents under backups/<timestamp>/<name>, readable only by the user. Returns the backup path. */
export function backupText(dir, name, text, now = new Date()) {
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const file = path.join(dir, 'backups', stamp, name);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  // Backups can hold secrets from settings.json, so only the user may read them.
  fs.writeFileSync(file, text, { mode: 0o600 });
  return file;
}

/** Mark a lock as just used, so its age measures time since the last attempt. */
export function touchLock(file) {
  const now = new Date();
  try { fs.utimesSync(file, now, now); } catch { fs.writeFileSync(file, String(process.pid)); }
}
