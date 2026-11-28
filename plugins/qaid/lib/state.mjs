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

/** Write through a temporary file and a rename, so readers never see half a file. */
export function writeTextAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  fs.writeFileSync(tmp, text);
  for (let attempt = 0; ; attempt++) {
    try { fs.renameSync(tmp, file); return; }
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
      fs.rmSync(file, { force: true });
    }
  }
  return false;
}

export function unlock(file) {
  fs.rmSync(file, { force: true });
}

/** Save a file's old contents under backups/<timestamp>/<name>. Returns the backup path. */
export function backupText(dir, name, text, now = new Date()) {
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const file = path.join(dir, 'backups', stamp, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}
