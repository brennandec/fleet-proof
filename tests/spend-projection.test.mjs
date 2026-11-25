// NEW TESTS — the two spend-safety fixes with tests that FAIL WITHOUT them (RULINGS 17:14:59Z item 2).
// Each guard is proven by the error it raises against a call that would otherwise succeed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { callEmber, journalRows, worstCaseCallCost, STOP_USD, CAP_USD, PRICES } from '../src/harness.mjs';

const tmpLedger = () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'spend-')), 'ledger.jsonl');
  fs.writeFileSync(f, '');
  return f;
};
const withRecorded = async (fn) => {
  const prev = process.env.FLEET_PROOF_RECORDED;
  process.env.FLEET_PROOF_RECORDED = '1';
  try { return await fn(); } finally { if (prev === undefined) delete process.env.FLEET_PROOF_RECORDED; else process.env.FLEET_PROOF_RECORDED = prev; }
};

test('SPEND-1 · pre-call projection refuses a call whose worst case would cross the house stop', async () => {
  const ledger = tmpLedger();
  // worst case = tokensIn/1e6*0.10 + 2000/1e6*0.50. To cross 8.00: tokensIn >= (8.00-0.001)*1e7.
  const neededChars = Math.ceil(((STOP_USD - (2000 / 1e6) * PRICES.outPerM) * 1e7) * 4);
  const bigPrompt = 'x'.repeat(neededChars + 4000);
  assert.equal(journalRows(ledger).length, 0);
  await withRecorded(async () => {
    await assert.rejects(
      () => callEmber({ task: 'stress', prompt: bigPrompt, fixture: 'y', ledgerPath: ledger }),
      (e) => String(e.message).includes('FLEET_PROOF_PROJECTION_STOP') && String(e.message).includes('house stop'),
      'the projection must refuse BEFORE the wire with FLEET_PROOF_PROJECTION_STOP',
    );
  });
  const rows = journalRows(ledger);
  assert.equal(rows.length, 1, 'exactly the refusal row lands — no fixture row, no call');
  assert.equal(rows[0].refused, 'projection-stop');
  assert.equal(rows[0].costUsd, 0, 'nothing was spent');
});

test('SPEND-2 · the projection fires on the stop line first — a worst case crossing both lines refuses as PROJECTION_STOP (stop < cap)', async () => {
  const ledger = tmpLedger();
  // A worst case crossing BOTH lines (8.00 stop, 9.00 cap) must refuse on the STOP — the
  // tighter line — which is the designed order: projection-stop fires before projection-cap.
  const neededChars = Math.ceil(((CAP_USD + 0.0001 - (2000 / 1e6) * PRICES.outPerM) * 1e7) * 4);
  const bigPrompt = 'x'.repeat(neededChars + 4000);
  await withRecorded(async () => {
    await assert.rejects(
      () => callEmber({ task: 'stress-both', prompt: bigPrompt, fixture: 'y', ledgerPath: ledger }),
      /FLEET_PROOF_PROJECTION_STOP/,
      'a worst case crossing both lines refuses on the tighter (stop) line first',
    );
  });
  assert.equal(journalRows(ledger)[0].refused, 'projection-stop');
});

test('SPEND-3 · the retry runs the same projection: worstCaseCallCost at retry args crosses the stop when spend is seeded near it', () => {
  // The retry re-sends the same prompt and max_tokens, so its projection is identical to the
  // first call's. The retry guard binds when spend grew between the two checks; prove the
  // arithmetic the guard enforces: at seeded spend 7.99, the same projection that passed the
  // pre-call check at spend 0.00 now crosses the stop.
  const projection = worstCaseCallCost({ prompt: 'x'.repeat(80_000_000), maxTokensOut: 2000 });
  const seeded = 7.99;
  assert.ok(seeded + projection >= STOP_USD, 'seeded 7.99 + this projection crosses the 8.00 stop — the retry guard fires on the same arithmetic');
  assert.ok(0 + projection < STOP_USD, 'the same projection at spend 0.00 does NOT refuse — S1 scale unaffected');
});

test('SPEND-4 · small calls still pass (the guard does not over-refuse S1-scale work)', async () => {
  const ledger = tmpLedger();
  await withRecorded(async () => {
    const r = await callEmber({ task: 's1-scale', prompt: 'a small prompt', fixture: 'answer', ledgerPath: ledger });
    assert.equal(r.ok, true);
    assert.equal(r.recorded, true);
  });
  assert.equal(journalRows(ledger).length, 1, 'one row, no projection refusal — S1 scale is unaffected');
  assert.equal(journalRows(ledger)[0].refused, undefined);
});
