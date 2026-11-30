import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = process.cwd();
const scratch = path.join(root, '.scratch');

test('batch dry-run uses the overridden journal for both rows and dollars without writes', () => {
  fs.mkdirSync(scratch, { recursive: true });
  const dir = fs.mkdtempSync(path.join(scratch, 'batch-ledger-'));
  try {
    const ledger = path.join(dir, 'ledger.jsonl');
    const guard = path.join(dir, 'no-writes.cjs');
    const bytes = '{"costUsd":0.125}\n{"costUsd":0.25}\n';
    fs.writeFileSync(ledger, bytes);
    fs.writeFileSync(guard, `const fs = require('fs');
for (const name of ['writeFileSync', 'appendFileSync', 'mkdirSync', 'rmSync', 'renameSync', 'unlinkSync']) fs[name] = () => { throw Error('WRITE_FORBIDDEN'); };
const open = fs.openSync;
fs.openSync = (file, flags, ...args) => {
  if (typeof flags !== 'string' || flags !== 'r') throw Error('WRITE_FORBIDDEN');
  return open(file, flags, ...args);
};
`);
    const env = { ...process.env, FLEET_PROOF_LEDGER: ledger, FLEET_PROOF_LIVE: '1' };
    const run = spawnSync(process.execPath, ['--require', guard, 'scripts/run-batch.mjs', '--dry-run'], { cwd: root, env, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    const report = JSON.parse(run.stdout);
    assert.equal(report.mode, 'recorded');
    assert.equal(report.ledger, ledger);
    assert.equal(report.rows, 2);
    assert.equal(report.usd, 0.375);
    assert.equal(report.dryRun, true);
    assert.equal(fs.readFileSync(ledger, 'utf8'), bytes);
    assert.deepEqual(fs.readdirSync(dir).sort(), ['ledger.jsonl', 'no-writes.cjs']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('batch uses the supplied journal or defaults to the repository journal', () => {
  fs.mkdirSync(scratch, { recursive: true });
  const dir = fs.mkdtempSync(path.join(scratch, 'live-ledger-'));
  try {
    const ledger = path.join(dir, 'ledger.jsonl');
    fs.writeFileSync(ledger, '{"costUsd":0.25}\n');
    const env = { ...process.env, FLEET_PROOF_LEDGER: ledger };
    const run = spawnSync(process.execPath, ['scripts/run-batch.mjs', '--dry-run', '--live'], { cwd: root, env, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    const report = JSON.parse(run.stdout);
    assert.equal(report.ledger, ledger);
    assert.equal(report.usd, 0.25);
    assert.equal(report.mode, 'live');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const env = { ...process.env };
  delete env.FLEET_PROOF_LEDGER;
  const run = spawnSync(process.execPath, [path.join(root, 'scripts/run-batch.mjs'), '--dry-run'], { cwd: path.join(root, 'scripts'), env, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(JSON.parse(run.stdout).ledger, path.join(root, 'results', 'spend-ledger.jsonl'));
});
