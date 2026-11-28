import fs from 'node:fs';
import { spawn } from 'node:child_process';

const GIT_BASH = 'C:\\Program Files\\Git\\bin\\bash.exe';

/**
 * Run a program without a shell. `command` is [program, ...fixedArgs].
 * Never throws: resolves { code, stdout, stderr, timedOut, error? }.
 */
export function runCommand(command, args = [], options = {}) {
  return run(command[0], [...command.slice(1), ...args], { ...options, shell: false });
}

/**
 * The bash to run the user's status line with on Windows, where Claude Code uses Git Bash.
 * null means: use the platform shell (/bin/sh, or cmd.exe when Windows has no Git Bash).
 */
export function shellFor(platform = process.platform, env = process.env, exists = fs.existsSync) {
  if (platform !== 'win32') return null;
  for (const candidate of [env.CLAUDE_CODE_GIT_BASH_PATH, GIT_BASH]) {
    if (candidate && exists(candidate)) return candidate;
  }
  return null;
}

/** Run a shell command line. Only for the user's own status line command. */
export function runShell(line, options = {}) {
  const bash = shellFor(process.platform, options.env ?? process.env);
  if (bash) return run(bash, ['-c', line], { timeoutMs: 1500, ...options, shell: false });
  return run(line, [], { timeoutMs: 1500, ...options, shell: true });
}

/** Stop a program and everything it started: a shell's children outlive a plain kill. */
function killTree(child) {
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => {});
    } else {
      process.kill(-child.pid, 'SIGKILL');
    }
  } catch {
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
  }
}

function run(program, args, { timeoutMs = 60_000, input, cwd, env, shell }) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;
    let timer = null;
    let child;
    const finish = (extra) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve({ stdout, stderr, timedOut, ...extra });
    };
    try {
      // On POSIX the child leads its own process group, so a timeout can stop the whole tree.
      child = spawn(program, args, { cwd, env, shell, windowsHide: true, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (error) {
      finish({ code: null, error, stderr: String(error.message) });
      return;
    }
    timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
      child.stdout.destroy();
      child.stderr.destroy();
      finish({ code: null });
    }, timeoutMs);
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (error) => finish({ code: null, error, stderr: stderr || String(error.message) }));
    child.on('close', (code) => finish({ code }));
    child.stdin.on('error', () => {});
    child.stdin.end(input ?? '');
  });
}
