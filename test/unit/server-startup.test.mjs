import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(new URL('../../server/index.mjs', import.meta.url));
const guard = new URL('../helpers/block-toolkit.mjs', import.meta.url).href;

// Use the real startup entry with an empty environment and an ephemeral loopback port. No requests are sent.
async function start(t, settings = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'castle-startup-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const child = spawn(process.execPath, ['--import', guard, entry], {
    env: { OUR_CASTLE_ENV_FILE: 'none', OUR_CASTLE_DATA_DIR: dataDir, HOST: '127.0.0.1', PORT: '0', ...settings },
    stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000, killSignal: 'SIGKILL',
  });
  let stdout = '', stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  child.stdout.on('data', chunk => {
    stdout += chunk;
    if (!child.killed && stdout.includes('Payments:')) child.kill('SIGTERM');
  });
  const [code, signal] = await once(child, 'close');
  assert.equal(signal, null, stderr);
  return { code, stdout, stderr, files: readdirSync(dataDir) };
}

test('only sandbox startup requires the Agent Toolkit, before opening household data', async (t) => {
  const example = await start(t);
  assert.equal(example.code, 0, example.stderr);
  assert.match(example.stdout, /Payments: EXAMPLE mode/);
  assert.doesNotMatch(example.stderr, /Fixture blocked/);
  assert.ok(example.files.includes('our-castle-example.sqlite'));

  // Positive control for the import guard. The unavailable module must stop sandbox startup, never downgrade it.
  const sandbox = await start(t, { PAYPAL_ENV: 'sandbox', PAYPAL_CLIENT_ID: 'fixture-client', PAYPAL_CLIENT_SECRET: 'fixture-secret' });
  assert.equal(sandbox.code, 1);
  assert.match(sandbox.stderr, /Fixture blocked @paypal\/agent-toolkit\/openai/);
  assert.doesNotMatch(sandbox.stdout, /Payments:/);
  assert.deepEqual(sandbox.files, []);
});
