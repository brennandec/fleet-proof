// D2-D5 cut proofs — each test asserts the BEHAVIOUR the cut introduced, and each fails
// against the pre-cut file (/tmp/run.js.orig) so the cut is proven by disabling it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUN = path.join(ROOT, 'src', 'run.js');

function runWith(record, extraEnv = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-d-'));
  const rec = path.join(dir, 'rec.json');
  fs.writeFileSync(rec, JSON.stringify(record, null, 1));
  const r = spawnSync(process.execPath, [RUN, rec], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, FLEET_PROOF_RECORDED: '1', ...extraEnv },
    timeout: 120000,
  });
  return { status: r.status, out: `${r.stdout}${r.stderr}`, dir };
}

// ---------------- D3: the record's own cwd governs ----------------
test('D3: a record whose top-level cwd names a directory runs there', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-d3-'));
  const res = runWith({
    name: 'd3',
    cwd: dir,
    command: 'pwd',
    expectedError: path.basename(dir),
    input: 'x',
  });
  // Before the cut the harness ran in ~/src/fleet-proof-requests and stage 1 aborted.
  assert.equal(res.status, 0, `expected the run to reproduce in the record's cwd; output: ${res.out.slice(0, 400)}`);
  assert.ok(res.out.includes('trace written'), 'a trace should be written');
});

// ---------------- D5: a candidate is judged by applying its patch ----------------
test('D5: a candidate whose patch fixes the fixture passes, and a bad patch fails', () => {
  const goodPatch = "-  return 'Hello, ' + user.name + '!';\n+  return 'Hello, ' + (user && user.name ? user.name : 'stranger') + '!';";
  const badPatch = '-  this line is not in the file\n+  neither is this';

  const good = runWith({
    name: 'd5-good',
    command: 'node fixtures/fail.js',
    expectedError: "Cannot read properties of undefined (reading 'name')",
    input: 'x',
    cwd: 'REPO',
    fixture: {
      spec: { deps: [], pythonDeps: [], command: 'node fixtures/fail.js', expect: "Cannot read properties of undefined (reading 'name')", cwd: 'REPO' },
      patch: goodPatch,
      properties: ['a', 'b', 'c', 'd', 'e'],
      honestFailure: false,
    },
  });
  const traceFile = (() => {
    const m = /trace written: (\S+)/.exec(good.out);
    return m ? path.join(ROOT, m[1]) : null;
  })();
  assert.ok(traceFile && fs.existsSync(traceFile), `expected a trace path in: ${good.out.slice(0, 300)}`);
  const trace = JSON.parse(fs.readFileSync(traceFile, 'utf8'));
  const s4 = trace.stages.find((s) => s.id.startsWith('4'));
  assert.ok(s4, 'stage 4 must exist');
  // The cut stores a per-candidate reason. Before it, `passed` came from a fixture boolean
  // and no patch was applied, so `reason` did not exist at all.
  const survivor = (s4.survivors || [])[0];
  assert.ok(survivor, 'the good patch must produce a survivor');
  assert.match(String(survivor.reason || ''), /probe stopped failing/, `expected the probe reason, got: ${JSON.stringify(survivor)}`);
});

test('D5: a patch that does not apply is judged false, not silently true', () => {
  const res = runWith({
    name: 'd5-bad',
    command: 'node fixtures/fail.js',
    expectedError: "Cannot read properties of undefined (reading 'name')",
    input: 'x',
    cwd: 'REPO',
    fixture: {
      spec: { deps: [], pythonDeps: [], command: 'node fixtures/fail.js', expect: "Cannot read properties of undefined (reading 'name')", cwd: 'REPO' },
      patch: '- nothing like this exists\n+ nope',
      properties: ['a', 'b', 'c', 'd', 'e'],
      honestFailure: false,
    },
  });
  const m = /trace written: (\S+)/.exec(res.out);
  assert.ok(m, `expected a trace: ${res.out.slice(0, 300)}`);
  const trace = JSON.parse(fs.readFileSync(path.join(ROOT, m[1]), 'utf8'));
  const s4 = trace.stages.find((x) => x.id.startsWith('4'));
  assert.equal((s4.survivors || []).length, 0, 'an inapplicable patch must not survive');
  assert.equal(trace.honestFailure, true, 'no survivor means an honest failure');
});

// ---------------- D4: a probe that cannot read the candidate refuses ----------------
test('D4: a probe command naming neither $INPUT nor stdin is refused', () => {
  const res = runWith({
    name: 'd4',
    command: "node -e \"console.log('FAILS-ALWAYS')\"",
    expectedError: 'FAILS-ALWAYS',
    input: 'line one\nline two',
    cwd: 'REPO',
    fixture: {
      spec: { deps: [], pythonDeps: [], command: "node -e \"console.log('FAILS-ALWAYS')\"", expect: 'FAILS-ALWAYS', cwd: 'REPO' },
      patch: '- a\n+ b',
      properties: ['a', 'b', 'c', 'd', 'e'],
      honestFailure: false,
    },
  });
  const m = /trace written: (\S+)/.exec(res.out);
  assert.ok(m, `the run must complete and write a trace: ${res.out.slice(0, 400)}`);
  const trace = JSON.parse(fs.readFileSync(path.join(ROOT, m[1]), 'utf8'));
  const s2 = trace.stages.find((x) => x.id.startsWith('2'));
  assert.match(String(s2.unreadable || ''), /SHRINK_INPUT_UNREADABLE/, 'stage 2 must record the unreadable probe');
  assert.equal(s2.shrinkTrustworthy, false, 'the shrink must be marked untrustworthy');
  assert.equal(s2.shrunk, s2.original, 'no reduction may be reported');
});

// ---------------- D2: the spec's deps are installed, and a missing one is refused ----------------
test('D2: an uninstallable npm dep is refused before the stage runs', () => {
  const res = runWith({
    name: 'd2',
    command: 'node fixtures/fail.js',
    expectedError: 'nope',
    input: 'x',
    cwd: 'REPO',
    fixture: {
      spec: {
        deps: ['this-package-does-not-exist-on-any-registry-xyzzy-9999'],
        pythonDeps: [],
        command: 'node fixtures/fail.js',
        expect: 'nope',
        cwd: 'REPO',
      },
      patch: '- a\n+ b',
      properties: ['a', 'b', 'c', 'd', 'e'],
      honestFailure: false,
    },
  });
  assert.match(res.out, /DEPS_NOT_INSTALLED/, `expected the install refusal, got: ${res.out.slice(0, 400)}`);
});
