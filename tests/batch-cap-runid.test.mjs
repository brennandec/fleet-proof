import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { callEmber, journalRows, reserveBeforeSpawn, effectiveStopUsd } from '../src/harness.mjs';

const root = process.cwd();

test('item exceeding remaining batch reserve refuses before any call', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'batch-reserve-'));
  const ledger = path.join(dir, 'ledger.jsonl');
  const result = spawnSync(process.execPath, ['src/run.js', 'fixtures/recorded-bug.json'], {
    cwd: root,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: dir, FLEET_PROOF_RECORDED: '1', FLEET_PROOF_LEDGER: ledger, FLEET_PROOF_BATCH_STOP_USD: '0.1' },
    timeout: 30000,
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /FLEET_PROOF_RESERVE/);
  const rows = journalRows(ledger);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].refused, 'reserve');
  assert.equal(rows[0].task, 'reserve:item');
  assert.ok(rows[0].runId);
  assert.equal(rows[0].costUsd, 0);
});

test('min gate and mutation witness reject dropping the batch ceiling', async () => {
  assert.equal(effectiveStopUsd({ FLEET_PROOF_BATCH_STOP_USD: '0.1' }), 0.1);
  assert.equal(effectiveStopUsd({ FLEET_PROOF_BATCH_STOP_USD: '9' }), 8);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'batch-mutant-'));
  const source = fs.readFileSync(path.join(root, 'src/harness.mjs'), 'utf8');
  const needle = 'Math.min(STOP_USD, batchStop)';
  assert.equal(source.split(needle).length, 2);
  const mutant = path.join(dir, 'harness.mjs');
  fs.writeFileSync(mutant, source.replace(needle, 'STOP_USD'));
  const mutated = await import(pathToFileURL(mutant));
  assert.throws(() => assert.equal(mutated.effectiveStopUsd({ FLEET_PROOF_BATCH_STOP_USD: '0.1' }), 0.1), assert.AssertionError);
});

test('stubbed batch item completes with its reservation released and one runId', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'batch-admit-'));
  const ledger = path.join(dir, 'ledger.jsonl');
  const pin = path.join(dir, 'pin');
  fs.writeFileSync(pin, createHash('sha256').update('test-key').digest('hex'));
  const result = spawnSync(process.execPath, ['--require', path.join(root, 'tests/helpers/stub-fetch.cjs'), 'src/run.js', 'fixtures/recorded-bug.json'], {
    cwd: root,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: dir, FLEET_PROOF_LIVE: '1', META_MODEL_API_KEY: 'test-key', FLEET_PROOF_PIN_FILE: pin, FLEET_PROOF_LEDGER: ledger, FLEET_PROOF_BATCH_STOP_USD: '2' },
    timeout: 60000,
  });
  assert.equal(result.status, 0, result.stderr);
  const rows = journalRows(ledger);
  assert.ok(rows.some((row) => row.kind === 'live-call'));
  assert.ok(rows.every((row) => row.runId && row.runId === rows[0].runId));
  assert.ok(rows.reduce((sum, row) => sum + (row.costUsd || 0), 0) <= 2);
  assert.equal(fs.readFileSync(path.join(dir, 'reservations.jsonl'), 'utf8'), '');
});

test('mode, projection, reserve and oversize refusal rows have the runId', async () => {
  const old = { ...process.env };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'refusal-runid-'));
  try {
    process.env.FLEET_PROOF_LIVE = '1';
    process.env.FLEET_PROOF_PIN_FILE = path.join(dir, 'absent');
    delete process.env.META_MODEL_API_KEY;
    delete process.env.FLEET_PROOF_BATCH_STOP_USD;
    const mode = path.join(dir, 'mode.jsonl');
    await assert.rejects(callEmber({ task: 'mode', prompt: '', ledgerPath: mode, runId: 'run-mode', fetchImpl: () => { throw Error('wire'); } }), /NO_PIN/);
    assert.equal(journalRows(mode)[0].runId, 'run-mode');
    delete process.env.FLEET_PROOF_LIVE;
    process.env.FLEET_PROOF_BATCH_STOP_USD = '0.001';
    const projection = path.join(dir, 'projection.jsonl');
    await assert.rejects(callEmber({ task: 'projection', prompt: '', ledgerPath: projection, runId: 'run-projection' }), /PROJECTION_STOP/);
    assert.equal(journalRows(projection)[0].runId, 'run-projection');
    const reserve = path.join(dir, 'reserve.jsonl');
    assert.throws(() => reserveBeforeSpawn({ id: 'test', stage: 'item', count: 1, worstCasePerCall: 1, ledgerPath: reserve, runId: 'run-reserve' }), /RESERVE/);
    assert.equal(journalRows(reserve)[0].runId, 'run-reserve');
    process.env.FLEET_PROOF_BATCH_STOP_USD = '2';
    const oversize = path.join(dir, 'oversize.jsonl');
    await assert.rejects(callEmber({ task: 'oversize', prompt: 'x'.repeat(200000), ledgerPath: oversize, runId: 'run-oversize' }), /BATCH_CALL_RESERVE/);
    assert.equal(journalRows(oversize)[0].runId, 'run-oversize');
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in old)) delete process.env[key];
    Object.assign(process.env, old);
  }
});
