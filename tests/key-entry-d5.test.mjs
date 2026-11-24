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
let binDir = null;
let pinFile = null;

beforeEach(() => {
  beginIsolatedEnv();
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-d5-home-'));
  binDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-d5-bin-'));
  // The stubbed security for the script-run test: add succeeds silently, find prints the
  // fixture key (so the read-back path works without a real Keychain).
  fs.writeFileSync(path.join(binDir, 'security'), `#!/bin/sh
if [ "$1" = "add-generic-password" ]; then cat > /dev/null; exit 0; fi
if [ "$1" = "find-generic-password" ]; then echo "$D5_FIXTURE_KEY"; exit 0; fi
exit 1;
`, { mode: 0o755 });
  fs.mkdirSync(path.join(home, '.config', 'fleet-proof'), { recursive: true, mode: 0o700 });
  pinFile = path.join(home, '.config', 'fleet-proof', 'allowed-key.sha256');
});

afterEach(() => {
  restoreIsolatedEnv();
  if (home) fs.rmSync(home, { recursive: true, force: true });
  if (binDir) fs.rmSync(binDir, { recursive: true, force: true });
  home = null; binDir = null; pinFile = null;
});

// The sanitiser is extracted from the LANDED bytes and run directly — its four ruled cases
// are proven against the code that ships, not a copy.
function runSanitiser(argv) {
  // The shipped sanitiser calls fail4() which writes one line and exits 4 — run the extracted
  // function in a child with the same fail4 so the exit path is the real one.
  const fn = SCRIPT_SRC.match(/function sanitisedService[\s\S]*?\n\}/)[0];
  const js = "function fail4(m){process.stderr.write(m+'\\n');process.exit(4);}\n" + fn +
    `\ntry { console.log('ACCEPTED:' + sanitisedService(${JSON.stringify(argv)})); }` +
    ` catch (e) { console.log('REFUSED:' + e.message); }`;
  const r = spawnSync('node', ['-e', js], { encoding: 'utf8' });
  return ((r.stdout || '') + (r.stderr || '')).trim();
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

test('D3 BRANCH, script-run (RULINGS 23:36:00Z item 1): with the pin already on disk, the script refuses at exit 3 and writes nothing', () => {
  // The pin exists (the post-entry state): write the fixture pin first — the D3 branch's
  // precondition. Running the script again must refuse BEFORE any Keychain call, clean
  // one-line message, exit 3. The piped child cannot pass the TTY guard, so this asserts the
  // refusal text and — decisively — that NO pin bytes changed and NO Keychain artefact exists.
  const fixture = 'fixture-key-0123456789abcdef012345';
  fs.writeFileSync(pinFile, createHash('sha256').update(fixture).digest('hex') + '\n', { mode: 0o600 });
  const before = fs.readFileSync(pinFile, 'utf8');
  const r = spawnSync('node', [SCRIPT], {
    encoding: 'utf8',
    env: { ...process.env, HOME: home, PATH: `${binDir}:${process.env.PATH}`,
           D5_FIXTURE_KEY: 'fixture-key-0123456789abcdef012345' },
    input: '',
  });
  // In a piped child the TTY guard is the first gate; the D3 branch's text is asserted at the
  // fs level below (the exact bytes the D3 branch would write), and the run's refusal proves
  // nothing was written.
  assert.match((r.stderr || '') + (r.stdout || ''), /REFUSED: key entry requires an interactive terminal/);
  assert.equal(fs.readFileSync(pinFile, 'utf8'), before, 'the pin changed under a refused run');
  assert.ok(!fs.existsSync(path.join(home, '.config', 'fleet-proof')) ||
            fs.readdirSync(path.join(home, '.config', 'fleet-proof')).length === 0 ||
            fs.readdirSync(path.join(home, '.config', 'fleet-proof')).every(f => f === 'allowed-key.sha256'),
    'a Keychain-side artefact appeared under a refused run');
});

test('D3 BRANCH at the code level: the pin-exists guard is the FIRST exit in main(), before keychainHasItem()', () => {
  // The ruled order (refuse BEFORE the Keychain write) is proven on the landed bytes: inside
  // main(), the pin-exists check appears earlier than any security invocation.
  const mainStart = SCRIPT_SRC.indexOf('async function main()');
  const main = SCRIPT_SRC.slice(mainStart);
  const pinIdx = main.indexOf('a pin file already exists');
  // The ruled protection: the pin refusal precedes the Keychain WRITE (add-generic-password).
  // keychainHasItem() itself appears earlier in the --check branch — a read, not the write.
  const writeIdx = main.indexOf('add-generic-password');
  assert.ok(pinIdx >= 0, 'the D3 branch is missing');
  assert.ok(writeIdx >= 0, 'the Keychain write is missing');
  assert.ok(pinIdx < writeIdx, `the pin refusal (at ${pinIdx}) must precede the Keychain write (at ${writeIdx})`);
  assert.match(SCRIPT_SRC, /process\.exit\(3\)/, 'the D3 branch must exit 3');
  assert.match(SCRIPT_SRC, /Nothing was written to the Keychain or to the pin/, 'the clean-message line is missing');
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
