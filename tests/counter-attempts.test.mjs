import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { callEmber, journalRows } from '../src/harness.mjs';

test('counter callback reports failed and retried attempts from their ledger rows', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'counter-attempt-'));
  const ledger = path.join(dir, 'ledger.jsonl');
  const pin = path.join(dir, 'synthetic-fingerprint');
  const key = 'synthetic-test-key';
  fs.writeFileSync(pin, crypto.createHash('sha256').update(key).digest('hex'));
  const previous = { ...process.env };
  const observed = [];
  const calls = [];
  try {
    process.env.FLEET_PROOF_LIVE = '1';
    delete process.env.FLEET_PROOF_RECORDED;
    process.env.FLEET_PROOF_PIN_FILE = pin;
    process.env.META_MODEL_API_KEY = key;
    process.env.FLEET_PROOF_BATCH_STOP_USD = '2';
    const result = await callEmber({
      task: 'retry-probe', prompt: 'synthetic', fixture: '', ledgerPath: ledger,
      onAttempt: (event) => observed.push(event),
      fetchImpl: async (url, options) => {
        calls.push(options.body);
        if (calls.length === 1) return { ok: false, status: 400, text: async () => 'reasoning effort unsupported' };
        return { ok: true, status: 200, text: async () => JSON.stringify({ usage: { input_tokens: 10, output_tokens: 4 }, output: [] }) };
      },
    });
    assert.equal(result.ok, true);
    assert.equal(calls.length, 2);
    assert.equal(observed.length, 2);
    const rows = journalRows(ledger).filter((row) => row.kind === 'live-call');
    assert.equal(observed[0].row.status, 400);
    assert.deepEqual(observed[0].row, rows[0]);
    assert.deepEqual(observed[1].row, rows.at(-1));
    assert.equal(observed[1].row.tokensIn, 10);
    assert.equal(observed[1].row.tokensOut, 4);
    assert.equal(observed[0].httpStatus, 400);
    assert.equal(observed[1].httpStatus, 200);
    assert.equal(rows[0].requestSha256, crypto.createHash('sha256').update(calls[0]).digest('hex'));
    assert.equal(rows.at(-1).requestSha256, crypto.createHash('sha256').update(calls[1]).digest('hex'));
    const failures = [];
    const errorLedger = path.join(dir, 'errors.jsonl');
    await assert.rejects(callEmber({
      task: 'offline-error', prompt: 'synthetic', ledgerPath: errorLedger,
      onAttempt: (event) => failures.push(event),
      fetchImpl: async () => { throw new TypeError('offline stub failure'); },
    }), /FLEET_PROOF_API_UNREACHABLE/);
    assert.equal(failures.length, 1);
    assert.equal(failures[0].errorClass, 'TypeError');
    assert.equal(failures[0].row.costUsd, 0);
    assert.deepEqual(failures[0].row, journalRows(errorLedger).find((row) => row.kind === 'live-call'));
    const malformed = [];
    const malformedLedger = path.join(dir, 'malformed.jsonl');
    await assert.rejects(callEmber({
      task: 'malformed-response', prompt: 'synthetic', ledgerPath: malformedLedger,
      onAttempt: (event) => malformed.push(event),
      fetchImpl: async () => ({ ok: true, status: 200, json: async () => null }),
    }), TypeError);
    assert.equal(malformed.length, 1);
    assert.equal(malformed[0].httpStatus, 200);
    assert.equal(malformed[0].status, 'error');
    assert.equal(malformed[0].errorClass, 'TypeError');
    assert.deepEqual(malformed[0].row, journalRows(malformedLedger).find((row) => row.kind === 'live-call'));
  } finally {
    for (const keyName of Object.keys(process.env)) if (!(keyName in previous)) delete process.env[keyName];
    Object.assign(process.env, previous);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('runner prints both stubbed 400 and retry attempts', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'counter-runner-'));
  try {
    const key = 'synthetic-test-key';
    const pin = path.join(dir, 'synthetic-fingerprint');
    const preload = path.join(dir, 'preload.mjs');
    fs.writeFileSync(pin, crypto.createHash('sha256').update(key).digest('hex'));
    fs.writeFileSync(preload, `let calls = 0; globalThis.fetch = async () => { calls++; if (calls === 1) return { ok: false, status: 400, text: async () => 'reasoning unsupported' }; if (calls === 2) return { ok: true, status: 200, text: async () => JSON.stringify({ usage: { input_tokens: 10, output_tokens: 4 }, output: [{content:[{text: JSON.stringify({deps:[],command:'node -e "console.error(\\"Error\\")"',expect:'Error'})}]}] }) }; return { ok: false, status: 503, text: async () => 'stub unavailable' }; };`);
    const ledger = path.join(dir, 'ledger');
    const result = spawnSync(process.execPath, ['--import', preload, 'src/run.js', '--counters', 'fixtures/recorded-bug.json'], {
      encoding: 'utf8', timeout: 60000,
      env: { PATH: process.env.PATH, HOME: dir, FLEET_PROOF_LIVE: '1', META_MODEL_API_KEY: key, FLEET_PROOF_PIN_FILE: pin, FLEET_PROOF_LEDGER: ledger, FLEET_PROOF_BATCH_STOP_USD: '2' },
    });
    const counters = result.stdout.split('\n').filter((line) => line.startsWith('counter ')).map((line) => JSON.parse(line.slice(8)));
    assert.ok(counters.length >= 2, result.stderr);
    assert.equal(counters[0].httpStatus, 400);
    assert.equal(counters[0].tokensIn, null);
    assert.equal(counters[1].httpStatus, 200);
    assert.equal(counters[1].tokensIn, 10);
    assert.equal(counters[1].tokensOut, 4);
    assert.ok(counters.every((row) => row.cap === 2));
    const rows = journalRows(ledger).filter((row) => row.kind === 'live-call');
    assert.equal(rows[0].status, 400);
    assert.equal(rows.find((row) => row.tokensIn === 10).costUsd, counters[1].costUsd);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('recorded counters display the enforced batch stop, not the fixed cap', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'counter-cap-'));
  try {
    const result = spawnSync(process.execPath, ['src/run.js', '--counters', 'fixtures/recorded-bug.json'], {
      encoding: 'utf8', timeout: 60000,
      env: { PATH: process.env.PATH, HOME: dir, FLEET_PROOF_RECORDED: '1', FLEET_PROOF_LEDGER: path.join(dir, 'ledger'), FLEET_PROOF_BATCH_STOP_USD: '2' },
    });
    assert.equal(result.status, 0, result.stderr);
    const rows = result.stdout.split('\n').filter((line) => line.startsWith('counter ')).map((line) => JSON.parse(line.slice(8)));
    assert.equal(rows.length, 8);
    assert.ok(rows.every((row) => row.cap === 2));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
