import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { callEmber, journalRows, MODEL, REASONING_EFFORT } from '../src/harness.mjs';
import { beginIsolatedEnv, restoreIsolatedEnv } from './helpers/env-sandbox.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const body = (prompt, maxTokensOut, reasoning = true) => JSON.stringify({
  model: MODEL, input: prompt, ...(reasoning ? { reasoning: { effort: REASONING_EFFORT } } : {}), max_output_tokens: maxTokensOut,
});
let directory;
beforeEach(() => { beginIsolatedEnv(); directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-request-digest-')); });
afterEach(() => { restoreIsolatedEnv(); fs.rmSync(directory, { recursive: true, force: true }); });

test('recorded mode hashes the exact would-send body without a call', async () => {
  process.env.FLEET_PROOF_RECORDED = '1';
  const ledger = path.join(directory, 'ledger.jsonl');
  const result = await callEmber({ task: 'reproduce', prompt: 'alpha', fixture: 'ok', maxTokensOut: 100, ledgerPath: ledger, fetchImpl: () => { throw Error('network forbidden'); } });
  assert.equal(result.row.requestSha256, digest(body('alpha', 100)));
  assert.equal(result.row.costUsd, 0);
  assert.equal(journalRows(ledger)[0].requestSha256, result.row.requestSha256);
});

test('live and retry rows hash their own exact stubbed request bytes', async () => {
  const ledger = path.join(directory, 'ledger.jsonl');
  process.env.FLEET_PROOF_LIVE = '1';
  process.env.META_MODEL_API_KEY = 'fixture-only-key';
  fs.writeFileSync(process.env.FLEET_PROOF_PIN_FILE, digest(process.env.META_MODEL_API_KEY));
  const bodies = [];
  const fetchImpl = async (_url, options) => {
    bodies.push(options.body);
    if (bodies.length === 1) return { ok: false, status: 400, text: async () => 'reasoning unsupported' };
    return { ok: true, status: 200, text: async () => JSON.stringify({ output: [{ content: [{ text: 'answer' }] }], usage: { input_tokens: 10, output_tokens: 5 } }) };
  };
  const result = await callEmber({ task: 'candidate-1', prompt: 'alpha', maxTokensOut: 100, ledgerPath: ledger, fetchImpl });
  assert.deepEqual(bodies, [body('alpha', 100), body('alpha', 100, false)]);
  const rows = journalRows(ledger).filter(row => row.kind === 'live-call');
  assert.deepEqual(rows.map(row => row.requestSha256), [digest(bodies[0]), digest(bodies[1]), digest(bodies[1])]);
  assert.equal(result.row.requestSha256, digest(bodies[1]));
  assert.notEqual(digest(bodies[0]), digest(bodies[1]));
});
