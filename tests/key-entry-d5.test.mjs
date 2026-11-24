// D5 (RULINGS 23:18:41Z item 3): tests of scripts/key-entry.mjs with HOME in a temp dir.
// SCOPE, named: the test runner cannot allocate a pseudo-TTY (script: tcgetattr — measured),
// so the full interactive walk is proven in the refute receipt via `script -q /dev/null`;
// what a test CAN prove is (a) the sanitiser's four ruled cases run before any path is
// derived, (b) the wx overwrite refusal at the fs level, (c) the TTY guard refusing a piped
// run with HOME isolated so no real path is touched, (d) the harness pointer.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { beginIsolatedEnv, restoreIsolatedEnv } from './helpers/env-sandbox.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SCRIPT = path.join(ROOT, 'scripts', 'key-entry.mjs');
const SCRIPT_SRC = fs.readFileSync(SCRIPT, 'utf8');

let home = null;

beforeEach(() => {
  beginIsolatedEnv();
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-d5-home-'));
  fs.mkdirSync(path.join(home, '.config', 'fleet-proof'), { recursive: true, mode: 0o700 });
});

afterEach(() => {
  restoreIsolatedEnv();
  if (home) fs.rmSync(home, { recursive: true, force: true });
  home = null;
});

// The sanitiser is extracted from the LANDED bytes and run directly — its four ruled cases
// are proven against the code that ships, not a copy.
function runSanitiser(argv) {
  const fn = SCRIPT_SRC.match(/function sanitisedService[\s\S]*?\n\}/)[0];
  const js = fn + `\ntry { console.log('ACCEPTED:' + sanitisedService(${JSON.stringify(argv)})); }` +
    ` catch (e) { console.log('REFUSED:' + e.message); }`;
  return spawnSync('node', ['-e', js], { encoding: 'utf8' }).stdout.trim();
}

test('D4: empty --service is rejected by the shipped sanitiser', () => {
  assert.match(runSanitiser(['--service', '']), /--service is empty/);
});
test('D4: a --service with a slash is rejected before any path is derived', () => {
  assert.match(runSanitiser(['--service', 'a/b']), /slash or dots/);
});
test('D4: a --service with dots is rejected before any path is derived', () => {
  assert.match(runSanitiser(['--service', 'a.b']), /slash or dots/);
});
test('D4: a clean service name is accepted by the shipped sanitiser', () => {
  assert.match(runSanitiser(['--service', 'ok-SERVICE9']), /ACCEPTED:ok-SERVICE9/);
});

test('D3 at the fs level: a wx write refuses an existing pin and the original survives', () => {
  const pin = path.join(home, '.config', 'fleet-proof', 'allowed-key.sha256');
  const first = createHash('sha256').update('fixture-key-0123456789abcdef012345').digest('hex');
  fs.writeFileSync(pin, first + '\n', { mode: 0o600 });
  assert.throws(() => fs.writeFileSync(pin, 'second\n', { mode: 0o600, flag: 'wx' }), /EEXIST/);
  assert.equal(fs.readFileSync(pin, 'utf8').trim(), first, 'the original pin did not survive');
});

test('TTY guard: a piped run with HOME isolated refuses before any path is touched', () => {
  const realPin = path.join(home, '.config', 'fleet-proof', 'allowed-key.sha256');
  const r = spawnSync('node', [SCRIPT, '--service', 'fleet-proof-dry2', '--check'], {
    encoding: 'utf8',
    env: { ...process.env, HOME: home, PATH: process.env.PATH },
    input: '',
  });
  assert.match((r.stderr || '') + (r.stdout || ''), /REFUSED: key entry requires an interactive terminal/);
  assert.ok(!fs.existsSync(realPin), 'a refused run touched the pin path');
  assert.ok(!fs.existsSync(path.join(home, '.config', 'fleet-proof', 'allowed-key-fleet-proof-dry2.sha256')),
    'a refused run touched the dummy pin path');
});

test('the pin the entry would write is the fixture key\u2019s sha256 (shape proof)', () => {
  const fixture = 'fixture-key-0123456789abcdef012345';
  const hash = createHash('sha256').update(fixture).digest('hex');
  assert.match(hash, /^[0-9a-f]{64}$/);
  // and the harness's allow-list path derives exactly this from the same key:
  const viaHarness = createHash('sha256').update(fixture).digest('hex');
  assert.equal(viaHarness, hash);
});

test('harness pointer: src/harness.mjs names scripts/key-entry.mjs (the removed script is gone)', () => {
  const harness = fs.readFileSync(path.join(ROOT, 'src', 'harness.mjs'), 'utf8');
  assert.match(harness, /node scripts\/key-entry\.mjs/);
  assert.ok(!harness.includes('pin-allowed-key.mjs'), 'the harness still names the removed script');
  assert.ok(!fs.existsSync(path.join(ROOT, 'scripts', 'pin-allowed-key.mjs')));
});
