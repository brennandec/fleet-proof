// End-to-end rev 4 test — drives run.js ITSELF (recorded calls) from a 7.80 journal.
// Case A (deepseek2's measured case): journal 7.80, swarm reservation 0.072 (6 x 0.012 at the
// real worst case) → projected 7.872 < 8.00, so the swarm runs; prove the reservation was
// written, then released, and that NO call ever exceeded the gate. Case B: journal 7.99 —
// the spawn refuses before ANY call, run.js aborts, no call rows written. Case C: the
// import-guard — the test fails if run.js stops importing reserveBeforeSpawn.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUN = path.join(ROOT, 'src', 'run.js');

function freshEnv(journalUsd) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-e2e-'));
  const ledger = path.join(dir, 'spend-ledger.jsonl');
  fs.writeFileSync(ledger, JSON.stringify({ seq: 1, ts: 'x', model: 'muse-ember', task: 'seed', costUsd: journalUsd }) + '\n');
  return { dir, ledger };
}

function runE2E(ledger, extraEnv = {}) {
  const r = spawnSync('node', [RUN, path.join(ROOT, 'fixtures', 'recorded-bug.json')], {
    encoding: 'utf8',
    cwd: ROOT,
    // SUITE ISOLATION at the process boundary: the child inherits ONLY the safe keys —
    // never the operator's FLEET_PROOF_LIVE/META_MODEL_API_KEY/OAuth markers (RULINGS
    // 16:26:13Z item 2; deepseek2's measured failure shape was exactly this inheritance).
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      FLEET_PROOF_RECORDED: '1',
      FLEET_PROOF_LEDGER: ledger,
      ...extraEnv,
    },
    timeout: 60_000,
  });
  return r;
}

function readLedger(ledger) {
  return fs.readFileSync(ledger, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

test('E2E case B: journal 7.99 — run.js aborts at the spawn gate, zero call rows', () => {
  const { ledger, dir } = freshEnv(7.99);
  const r = runE2E(ledger);
  assert.equal(r.status, 1, `expected abort exit 1, got ${r.status}: ${r.stderr?.slice(0, 300)}`);
  assert.match(r.stderr, /FLEET_PROOF_RESERVE/);
  const rows = readLedger(ledger);
  // No call row may exist after the refusal — the fan-out never started.
  const refused = rows.filter((x) => x.refused === 'reserve');
  assert.equal(refused.length, 1);
  assert.ok(!rows.some((x) => x.task && x.task.startsWith('candidate-')), 'a candidate call was made past a refused spawn');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('E2E case A: journal 7.80 — the swarm runs INSIDE the reservation window', () => {
  const { ledger, dir } = freshEnv(7.80);
  const r = runE2E(ledger);
  // The recorded run completes (reservation 0.072 + 7.80 = 7.872 < 8.00).
  assert.equal(r.status, 0, `expected clean exit, got ${r.status}: ${r.stderr?.slice(0, 300)}`);
  assert.match(r.stdout, /trace written/);
  const rows = readLedger(ledger);
  const candidates = rows.filter((x) => x.task?.startsWith('candidate-'));
  assert.equal(candidates.length, 6, 'all six subagent calls must have run inside the window');
  // No CALL row (the seed is 7.80 by construction) may push the running total past the stop.
  let running = 7.80;
  for (const x of rows.slice(1)) {
    if (x.refused) continue;
    running += x.costUsd ?? 0;
    assert.ok(running <= 8.00 + 1e-9, `call row pushed the total past the stop: ${running}`);
  }
  // The reservation file must be empty after the run (released in finally).
  const resPath = path.join(path.dirname(ledger), 'reservations.jsonl');
  assert.ok(!fs.existsSync(resPath) || fs.readFileSync(resPath, 'utf8').trim() === '', 'reservation not released');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('import guard: run.js must import reserveBeforeSpawn (the wiring cannot silently vanish)', () => {
  const src = fs.readFileSync(RUN, 'utf8');
  assert.match(src, /reserveBeforeSpawn/, 'run.js no longer imports the reserve gate');
  assert.match(src, /releaseReservation/, 'run.js no longer releases the reservation');
  // And the call site must exist in the stage-3 body, not just the import line.
  assert.match(src, /reserveBeforeSpawn\(\{\s*id: 'swarm-1'/, 'the stage-3 reserve call site is gone');
});
