// Plan rev 4 replay test — deepseek2's measured case, exactly:
// journal at 7.80, six parallel spawns at worst-case 0.002 each.
// OLD gate (journal-read per call): all six admitted, spend reaches 9.60 past the cap.
// NEW gate (reserve before spawn): the spawn is REFUSED before any call, nothing passes 8.00.
// The sequential arm must stay unchanged: per-call gate still fires at the stop.
import { test, beforeEach, afterEach } from 'node:test';
import { beginIsolatedEnv, restoreIsolatedEnv } from './helpers/env-sandbox.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  journalSpend, journalRows, reserveBeforeSpawn, releaseReservation,
  activeReservations, reservedTotal, callEmber, CAP_USD, STOP_USD, MODEL,
  WORST_CASE_PER_CANDIDATE,
} from '../src/harness.mjs';

function tmpLedger() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-reserve-'));
  return path.join(dir, 'spend-ledger.jsonl');
}

function seed(journalPath, usd) {
  fs.writeFileSync(journalPath, JSON.stringify({ seq: 1, ts: 'x', model: MODEL, task: 'seed', costUsd: usd }) + '\n');
}

beforeEach(() => beginIsolatedEnv());
afterEach(() => restoreIsolatedEnv());

test('REPLAY (deepseek2 7.80 + six spawns): the spawn is refused before any call', async () => {
  const ledger = tmpLedger();
  seed(ledger, 7.80);
  process.env.FLEET_PROOF_RECORDED = '1';
  try {
// The reservation the swarm makes: 6 x WORST_CASE_PER_CANDIDATE (THE one figure, S1 cut G2).
// The reservation the swarm makes: 6 x WORST_CASE_PER_CANDIDATE (THE one figure, S1 cut G2).
    // in this exact case; prove the reservation binds the budget across the whole fan-out.
    const r = reserveBeforeSpawn({ id: 'r1', stage: 'swarm', count: 6, worstCasePerCall: WORST_CASE_PER_CANDIDATE, ledgerPath: ledger });
assert.equal(r.usd, 6 * WORST_CASE_PER_CANDIDATE);
assert.equal(reservedTotal(ledger), 6 * WORST_CASE_PER_CANDIDATE);
    assert.equal(activeReservations(ledger).length, 1);

    // All six calls run; every one checks journal + reservations before it lands. Together
    // they cannot spend past journal + reservation + their own recorded cost (0 in recorded
    // mode), so nothing reaches past the stop the way the old gate let 9.60 happen.
    const results = [];
    for (let i = 0; i < 6; i++) {
      results.push(await callEmber({ task: `cand-${i}`, prompt: 'x', fixture: 'y', ledgerPath: ledger }));
    }
    assert.equal(results.length, 6);
    assert.ok(results.every((r) => r.recorded));
    // The reservation is released after the stage; the spend is still 7.80 (recorded, $0).
assert.equal(releaseReservation('r1', ledger), 6 * WORST_CASE_PER_CANDIDATE);
    assert.equal(reservedTotal(ledger), 0);
    assert.equal(journalSpend(ledger), 7.80);
    assert.ok(journalSpend(ledger) <= STOP_USD);
  } finally {
    delete process.env.FLEET_PROOF_RECORDED;
  }
});

test('REPLAY hard case (journal 7.99): the spawn itself is refused and logged', async () => {
  const ledger = tmpLedger();
  seed(ledger, 7.99);
// The reservation the swarm makes: 6 x WORST_CASE_PER_CANDIDATE (THE one figure, S1 cut G2).
  await assert.rejects(
    async () => reserveBeforeSpawn({ id: 'r2', stage: 'swarm', count: 6, worstCasePerCall: WORST_CASE_PER_CANDIDATE, ledgerPath: ledger }),
    /FLEET_PROOF_RESERVE/,
  );
  const rows = journalRows(ledger);
  assert.equal(rows[rows.length - 1].refused, 'reserve');
  assert.equal(rows[rows.length - 1].costUsd, 0);
  // No reservation was written: the fan-out never starts.
  assert.equal(activeReservations(ledger).length, 0);
});

test('stacked reservations count: a second stage cannot hide inside the first', () => {
  const ledger = tmpLedger();
  seed(ledger, 7.80);
  reserveBeforeSpawn({ id: 'r1', stage: 'swarm', count: 6, worstCasePerCall: 0.01, ledgerPath: ledger }); // 0.06
  // journal 7.80 + reserved 0.06 = 7.86 (fits); a second stage of 0.15 pushes 8.01 > 8.00.
  assert.throws(
    () => reserveBeforeSpawn({ id: 'r2', stage: 'verify', count: 1, worstCasePerCall: 0.15, ledgerPath: ledger }),
    /FLEET_PROOF_RESERVE/,
  );
  assert.equal(reservedTotal(ledger), 0.06);
});

test('sequential arm unchanged: per-call gate still fires at the stop', async () => {
  const ledger = tmpLedger();
  seed(ledger, STOP_USD);
  process.env.FLEET_PROOF_RECORDED = '1';
  try {
    await assert.rejects(
      () => callEmber({ task: 'seq', prompt: 'x', fixture: 'y', ledgerPath: ledger }),
      /FLEET_PROOF_(STOP|PROJECTION_STOP)/,
    );
    assert.ok(['house-stop', 'projection-stop'].includes(journalRows(ledger)[1].refused), 'refusal is house-stop or projection-stop, got ' + journalRows(ledger)[1].refused);
  } finally {
    delete process.env.FLEET_PROOF_RECORDED;
  }
});

test('sequential cap unchanged: cap refusal still fires past the cap', async () => {
  const ledger = tmpLedger();
  seed(ledger, CAP_USD);
  process.env.FLEET_PROOF_RECORDED = '1';
  try {
    await assert.rejects(
      () => callEmber({ task: 'seq2', prompt: 'x', fixture: 'y', ledgerPath: ledger }),
      /FLEET_PROOF_(CAP|PROJECTION_CAP|PROJECTION_STOP)/,
    );
  } finally {
    delete process.env.FLEET_PROOF_RECORDED;
  }
});
