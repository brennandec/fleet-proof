import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { serializeEmberRequest } from '../src/harness.mjs';

test('runner replays request hashes only in recorded mode', () => {
  const root = process.cwd();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-prompt-replay-'));
  try {
    const body = JSON.parse(serializeEmberRequest('fixture prompt', 100));
    const requestSha256 = createHash('sha256').update(JSON.stringify(body)).digest('hex');
    const source = path.join(dir, 'requests.json');
    const ledger = path.join(dir, 'ledger.jsonl');
    fs.writeFileSync(source, JSON.stringify([{ runId: '0123456789abcdef0123456789abcdef', requests: [{ task: 'reproduce', body, requestSha256 }] }]));
    const env = { PATH: process.env.PATH, HOME: dir, FLEET_PROOF_RECORDED: '1', FLEET_PROOF_LEDGER: ledger };
    const run = spawnSync(process.execPath, ['src/run.js', '--recorded-request-hashes', source], { cwd: root, env, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(JSON.parse(run.stdout).verified, 1);
    assert.equal(JSON.parse(fs.readFileSync(ledger, 'utf8').trim()).requestSha256, requestSha256);
    body.input = 'tampered';
    fs.writeFileSync(source, JSON.stringify([{ runId: '0123456789abcdef0123456789abcdef', requests: [{ task: 'reproduce', body, requestSha256 }] }]));
    const tampered = spawnSync(process.execPath, ['src/run.js', '--recorded-request-hashes', source], { cwd: root, env, encoding: 'utf8' });
    assert.notEqual(tampered.status, 0);
    assert.match(tampered.stderr, /replay body mismatch/);
    assert.equal(fs.readFileSync(ledger, 'utf8').trim().split('\n').length, 1);
    const refused = spawnSync(process.execPath, ['src/run.js', '--recorded-request-hashes', source], { cwd: root, env: { PATH: process.env.PATH, HOME: dir }, encoding: 'utf8' });
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /recorded mode required/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
