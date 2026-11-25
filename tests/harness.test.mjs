// The harness's own tests — no network, no spend, no model but Muse Ember.
import { test, beforeEach, afterEach } from 'node:test';
import { beginIsolatedEnv, restoreIsolatedEnv } from './helpers/env-sandbox.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { journalSpend, journalRows, callEmber, CAP_USD, STOP_USD, MODEL, ENDPOINT } from '../src/harness.mjs';
import { tmpdir } from 'node:os';

function tmpLedger() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-test-'));
  return path.join(dir, 'spend-ledger.jsonl');
}

beforeEach(() => beginIsolatedEnv());
afterEach(() => restoreIsolatedEnv());

test('no other model is ever named, configured or called', () => {
  const src = fs.readFileSync(new URL('../src/harness.mjs', import.meta.url), 'utf8');
  assert.equal(MODEL, 'muse-ember-1.0'); // Meta's documented id (RULINGS 2026-11-25T06:11:52Z item 4)
  assert.match(ENDPOINT, /api\.meta\.ai/);
  // The refuter's grep: no second model name or second endpoint anywhere in the transport.
  for (const banned of ['openai', 'anthropic', 'claude', 'gpt', 'gemini', 'deepseek', 'qwen', 'nvidia', 'ollama', 'hive']) {
    assert.ok(!src.toLowerCase().includes(banned), `transport names a forbidden model: ${banned}`);
  }
  assert.ok(!/https?:\/\/(?!api\.meta\.ai)/.test(src.replace(/dev\.meta\.ai/g, '')), 'a second endpoint is constructed');
});

test('recorded mode makes no network call and costs nothing', async () => {
  const ledger = tmpLedger();
  const prev = process.env.FLEET_PROOF_RECORDED;
  process.env.FLEET_PROOF_RECORDED = '1';
  delete process.env.META_MODEL_API_KEY;
  try {
    const r = await callEmber({ task: 'test', prompt: 'hello', fixture: 'fixture-answer', ledgerPath: ledger });
    assert.equal(r.recorded, true);
    assert.equal(r.text, 'fixture-answer');
    assert.equal(r.row.costUsd, 0);
    assert.equal(journalSpend(ledger), 0);
    assert.equal(journalRows(ledger).length, 1);
    assert.equal(journalRows(ledger)[0].model, 'muse-ember-1.0');
  } finally {
    if (prev === undefined) delete process.env.FLEET_PROOF_RECORDED; else process.env.FLEET_PROOF_RECORDED = prev;
  }
});

test('the cap refuses the call BEFORE it is made and logs the refusal', async () => {
  const ledger = tmpLedger();
  const over = { seq: 1, ts: 'x', model: MODEL, task: 'seed', costUsd: CAP_USD };
  fs.writeFileSync(ledger, JSON.stringify(over) + '\n');
  const prev = process.env.FLEET_PROOF_RECORDED;
  process.env.FLEET_PROOF_RECORDED = '1';
  try {
    await assert.rejects(
      () => callEmber({ task: 'test', prompt: 'x', fixture: 'y', ledgerPath: ledger }),
      /FLEET_PROOF_CAP/,
    );
    const rows = journalRows(ledger);
    assert.equal(rows.length, 2);
    assert.equal(rows[1].refused, 'cap');
    assert.equal(rows[1].costUsd, 0);
  } finally {
    if (prev === undefined) delete process.env.FLEET_PROOF_RECORDED; else process.env.FLEET_PROOF_RECORDED = prev;
  }
});

test('the house stop fires at 8.00 and the reserve stays untouched', async () => {
  const ledger = tmpLedger();
  fs.writeFileSync(ledger, JSON.stringify({ seq: 1, ts: 'x', model: MODEL, task: 'seed', costUsd: STOP_USD }) + '\n');
  process.env.FLEET_PROOF_RECORDED = '1';
  try {
    await assert.rejects(
      () => callEmber({ task: 'test', prompt: 'x', fixture: 'y', ledgerPath: ledger }),
      /FLEET_PROOF_STOP/,
    );
    assert.equal(journalRows(ledger)[1].refused, 'house-stop');
  } finally {
    delete process.env.FLEET_PROOF_RECORDED;
  }
});

test('live mode without an API key falls back to recorded, never to another model', async () => {
  const ledger = tmpLedger();
  delete process.env.FLEET_PROOF_RECORDED;
  delete process.env.META_MODEL_API_KEY;
  const r = await callEmber({ task: 'test', prompt: 'x', fixture: 'y', ledgerPath: ledger });
  assert.equal(r.recorded, true, 'no key must mean recorded mode, never a different provider');
});
