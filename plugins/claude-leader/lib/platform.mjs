import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The home folder. Tests point it at a temporary folder with CLAUDE_LEADER_FAKE_HOME. */
export function homeDir(env = process.env) {
  return env.CLAUDE_LEADER_FAKE_HOME || os.homedir();
}

/** Claude Code's config folder: CLAUDE_CONFIG_DIR, or ~/.claude. */
export function claudeConfigDir(env = process.env) {
  return env.CLAUDE_CONFIG_DIR || path.join(homeDir(env), '.claude');
}

/** Where Claude Leader keeps everything that must survive plugin updates. */
export function stateDir(env = process.env) {
  return env.CLAUDE_LEADER_HOME || path.join(claudeConfigDir(env), 'claude-leader');
}

/** The plugin folder this code runs from (plugins/claude-leader). */
export function pluginRoot() {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
}

/** A path with forward slashes, safe inside a shell command on every OS. */
export function shellPath(p) {
  return p.split(path.sep).join('/');
}
