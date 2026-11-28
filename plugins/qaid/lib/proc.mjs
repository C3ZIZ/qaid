import { spawn } from 'node:child_process';

/**
 * Run a program without a shell. `command` is [program, ...fixedArgs].
 * Never throws: resolves { code, stdout, stderr, timedOut, error? }.
 */
export function runCommand(command, args = [], options = {}) {
  return run(command[0], [...command.slice(1), ...args], { ...options, shell: false });
}

/** Run a shell command line. Only for the user's own status line command. */
export function runShell(line, options = {}) {
  return run(line, [], { timeoutMs: 1500, ...options, shell: true });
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
      child = spawn(program, args, { cwd, env, shell, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (error) {
      finish({ code: null, error, stderr: String(error.message) });
      return;
    }
    timer = setTimeout(() => {
      timedOut = true;
      child.kill();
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
