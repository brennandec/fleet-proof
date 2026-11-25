// The harness's own tests — no network, no spend, no model but Muse Ember.
import { test, beforeEach, afterEach } from 'node:test';
import { beginIsolatedEnv, restoreIsolatedEnv } from './helpers/env-sandbox.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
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
  const srcNoComments = src.replace(/^\/\/.*$/gm, '');
  assert.ok(!/https?:\/\/(?!api\.meta\.ai)/.test(srcNoComments), 'a second endpoint is constructed in code');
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
    // With spend already AT the cap, the strictest guard is the projection (spent + worst case
    // >= cap fires first, RULINGS 17:14:59Z item 2a) and it refuses with PROJECTION_CAP; the
    // journaled cap check remains for the already-over case with a zero-cost prompt.
    await assert.rejects(
      () => callEmber({ task: 'test', prompt: '', fixture: 'y', ledgerPath: ledger }),
      /FLEET_PROOF_(CAP|PROJECTION_CAP|PROJECTION_STOP)/,
    );
    const rows = journalRows(ledger);
    assert.equal(rows.length, 2);
    assert.ok(['cap', 'projection-cap', 'projection-stop'].includes(rows[1].refused), 'refusal is cap or projection (stop first at cap-level spend), got ' + rows[1].refused);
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
    // Same: at spend == stop the projection fires first with PROJECTION_STOP; the journaled
    // stop remains for the already-over case with a zero-cost prompt.
    await assert.rejects(
      () => callEmber({ task: 'test', prompt: '', fixture: 'y', ledgerPath: ledger }),
      /FLEET_PROOF_(STOP|PROJECTION_STOP)/,
    );
    const refused = journalRows(ledger)[1].refused;
    assert.ok(['house-stop', 'projection-stop'].includes(refused), 'refusal is house-stop or projection-stop, got ' + refused);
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

test('a 400 naming the reasoning field retries ONCE without it; both attempts land in the ledger', async () => {
  const ledger = tmpLedger();
  delete process.env.FLEET_PROOF_RECORDED;
  process.env.FLEET_PROOF_LIVE = '1';
  process.env.META_MODEL_API_KEY = 'test-key';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-pin-'));
  process.env.FLEET_PROOF_PIN_FILE = path.join(dir, 'allowed-key.sha256');
  fs.writeFileSync(process.env.FLEET_PROOF_PIN_FILE, createHash('sha256').update('test-key').digest('hex') + '\n');
  let calls = 0;
  const bodies = [];
  const fakeFetch = async (url, opts) => {
    calls++;
    bodies.push(JSON.parse(opts.body));
    if (calls === 1) {
      // first attempt: 400 naming the reasoning field
      return { ok: false, status: 400, text: async () => JSON.stringify({ error: { message: "Unknown parameter: 'reasoning'" } }) };
    }
    // retry: succeed
    return { ok: true, status: 200, text: async () => JSON.stringify({ output: [{ content: [{ type: 'output_text', text: 'ok-after-retry' }] }], usage: { input_tokens: 10, output_tokens: 5 } }) };
  };
  try {
    const r = await callEmber({ task: 'test', prompt: 'x', ledgerPath: ledger, fetchImpl: fakeFetch });
    assert.equal(calls, 2, 'exactly ONE retry, not a loop');
    assert.equal(r.effortDropped, true);
    assert.equal('reasoning' in bodies[0], true, 'first attempt carries the effort field');
    assert.equal('reasoning' in bodies[1], false, 'the retry carries NO reasoning field');
    assert.equal(bodies[0].model, bodies[1].model, 'the model never changes');
    const rows = journalRows(ledger);
    const attemptRows = rows.filter(x => x.status !== undefined);
    assert.equal(attemptRows.length, 2, 'both attempts are in the ledger');
    assert.equal(attemptRows[0].status, 400);
    assert.equal(attemptRows[0].retried, undefined);
    assert.equal(attemptRows[1].retried, 'without-reasoning-effort');
    assert.equal(attemptRows[1].firstAttemptStatus, 400);
    assert.equal(attemptRows[1].status, 200);
    assert.equal(r.text, 'ok-after-retry');
  } finally {
    delete process.env.META_MODEL_API_KEY;
    delete process.env.FLEET_PROOF_LIVE;
    delete process.env.FLEET_PROOF_PIN_FILE;
  }
});

test('a 400 that does NOT name the reasoning field does NOT retry', async () => {
  const ledger = tmpLedger();
  delete process.env.FLEET_PROOF_RECORDED;
  process.env.FLEET_PROOF_LIVE = '1';
  process.env.META_MODEL_API_KEY = 'test-key';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-pin-'));
  process.env.FLEET_PROOF_PIN_FILE = path.join(dir, 'allowed-key.sha256');
  fs.writeFileSync(process.env.FLEET_PROOF_PIN_FILE, createHash('sha256').update('test-key').digest('hex') + '\n');
  let calls = 0;
  const fakeFetch = async () => {
    calls++;
    return { ok: false, status: 400, text: async () => JSON.stringify({ error: { message: 'bad request: input too long' } }) };
  };
  try {
    await assert.rejects(() => callEmber({ task: 'test', prompt: 'x', ledgerPath: ledger, fetchImpl: fakeFetch }), /FLEET_PROOF_API_400/);
    assert.equal(calls, 1, 'no retry when the body names nothing about reasoning');
  } finally {
    delete process.env.META_MODEL_API_KEY;
    delete process.env.FLEET_PROOF_LIVE;
    delete process.env.FLEET_PROOF_PIN_FILE;
  }
});
