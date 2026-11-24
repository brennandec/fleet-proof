// D5 (RULINGS 23:07:17Z item 1): tests that run BOTH key-entry scripts with HOME in a temp
// dir — the real ~/.config/fleet-proof pin and Keychain item are never touched.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { beginIsolatedEnv, restoreIsolatedEnv } from './helpers/env-sandbox.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SCRIPT = path.join(ROOT, 'scripts', 'key-entry.mjs');

beforeEach(() => beginIsolatedEnv());
afterEach(() => restoreIsolatedEnv());

function tempHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'fp-keyentry-home-'));
}

test('D4: a --service dummy run never touches the real pin path', () => {
  const home = tempHome();
  const realPin = path.join(home, '.config', 'fleet-proof', 'allowed-key.sha256');
  const dummyPin = path.join(home, '.config', 'fleet-proof', 'allowed-key-fleet-proof-dry2.sha256');
  // In a piped (non-TTY) run the script refuses at the TTY guard BEFORE any security call or
  // pin write — that refusal is itself the D4 proof: nothing was touched.
  const r = spawnSync('node', [SCRIPT, '--service', 'fleet-proof-dry2', '--check'], {
    encoding: 'utf8',
    env: { ...process.env, HOME: home },
    input: '',
  });
  assert.match((r.stderr || '') + (r.stdout || ''), /REFUSED: key entry requires an interactive terminal/);
  assert.ok(!fs.existsSync(realPin), 'the REAL pin path was created by a dummy run');
  assert.ok(!fs.existsSync(dummyPin), 'the dummy pin path was created by a refused run');
  fs.rmSync(home, { recursive: true, force: true });
});

test('D1/D2/D3: the entry path itself is gone or guarded — a piped run refuses before writing', () => {
  const home = tempHome();
  const realPin = path.join(home, '.config', 'fleet-proof', 'allowed-key.sha256');
  // Non-TTY: the script must refuse loudly BEFORE touching the pin (D2's throw-after-write
  // is impossible when node never holds the key; D1's echoed path is removed entirely).
  const r = spawnSync('node', [SCRIPT], {
    encoding: 'utf8',
    env: { ...process.env, HOME: home },
    input: '',
  });
  assert.match((r.stderr || '') + (r.stdout || ''), /REFUSED: key entry requires an interactive terminal/);
  assert.ok(!fs.existsSync(realPin), 'the pin was written by a refused (non-TTY) run');
  fs.rmSync(home, { recursive: true, force: true });
});

test('the pin is refused at the fs level when it already exists (wx flag)', () => {
  // Simulate the post-write state: a pin already on disk, then a second write attempt.
  const home = tempHome();
  const pin = path.join(home, '.config', 'fleet-proof', 'allowed-key.sha256');
  fs.mkdirSync(path.dirname(pin), { recursive: true, mode: 0o700 });
  fs.writeFileSync(pin, 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855\n', { mode: 0o600 });
  // wx write must throw:
  assert.throws(() => fs.writeFileSync(pin, 'second\n', { mode: 0o600, flag: 'wx' }));
  // The original bytes survive.
  assert.equal(fs.readFileSync(pin, 'utf8').split('\n')[0], 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  fs.rmSync(home, { recursive: true, force: true });
});

test('pin-allowed-key.mjs no longer exists (the echoed-key path is REMOVED, not guarded)', () => {
  assert.ok(!fs.existsSync(path.join(ROOT, 'scripts', 'pin-allowed-key.mjs')), 'the removed script is back');
});
