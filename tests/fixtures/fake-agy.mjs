#!/usr/bin/env node
// Replays recorded agy output. FAKE_AGY_MODE picks the scenario; FAKE_AGY_LOG records each call.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const mode = process.env.FAKE_AGY_MODE || 'account';
const args = process.argv.slice(2);
if (process.env.FAKE_AGY_LOG) fs.appendFileSync(process.env.FAKE_AGY_LOG, `${JSON.stringify(args)}\n`);

if (args[0] === '--version') {
  console.log(process.env.FAKE_AGY_VERSION || '1.5.19');
  process.exit(0);
}
if (args[0] === 'update') {
  console.log('Antigravity CLI is up to date.');
  process.exit(0);
}
if (args[0] === '-p' && args[1] === '/usage') {
  if (mode === 'api-key') { console.error('/usage is not available when connected with a GEMINI_API_KEY.'); process.exit(2); }
  if (mode === 'signed-out') { console.error('Error: not signed in. Run agy to sign in.'); process.exit(1); }
  if (mode === 'garbage') { console.log('this is not json'); process.exit(0); }
  if (mode === 'slow') { setTimeout(() => process.exit(0), 60_000); }
  else {
    process.stdout.write(fs.readFileSync(path.join(here, `usage-${mode}.json`), 'utf8'));
    process.exit(0);
  }
} else {
  console.error(`fake agy: unsupported arguments: ${args.join(' ')}`);
  process.exit(64);
}
