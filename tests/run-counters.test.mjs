// --counters prints one line per model call from the ledger row that call wrote.
// Default stdout stays the three summary lines. RED until run.js honours the flag.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUN = path.join(ROOT, 'src', 'run.js');
const FIXTURE = path.join(ROOT, 'fixtures', 'recorded-bug.json');

function spawnRun(args, ledger) {
  return spawnSync(process.execPath, [RUN, ...args], {
    encoding: 'utf8',
    cwd: ROOT,
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      FLEET_PROOF_LEDGER: ledger,
    },
    timeout: 60_000,
  });
}

function freshLedger() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-counters-'));
  return { dir, ledger: path.join(dir, 'spend-ledger.jsonl') };
}

function counterRows(stdout) {
  return stdout.split('\n').filter((line) => line.startsWith('counter ')).map((line) => JSON.parse(line.slice('counter '.length)));
}

function callRows(ledger) {
  return fs.readFileSync(ledger, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)).filter((row) => row.tokensIn != null);
}

test('counters flag prints one line per recorded call from that ledger row', () => {
  const { dir, ledger } = freshLedger();
  const r = spawnRun(['--counters', FIXTURE], ledger);
  assert.equal(r.status, 0, r.stderr?.slice(0, 400));
  const printed = counterRows(r.stdout);
  const rows = callRows(ledger);
  assert.equal(printed.length, rows.length);
  assert.ok(rows.length >= 8, `expected at least 8 calls, got ${rows.length}`);
  for (const row of rows) {
    const hit = printed.find((line) => line.task === row.task);
    assert.ok(hit, `no counter line for ${row.task}`);
    assert.equal(hit.model, row.model);
    assert.equal(hit.tokensIn, row.tokensIn);
    assert.equal(hit.tokensOut, row.tokensOut);
    assert.equal(hit.costUsd, row.costUsd);
    assert.equal(hit.total, 0);
    assert.equal(hit.cap, 8);
    if (row.task === 'reproduce') assert.equal(hit.stage, '1 reproduce');
    else if (row.task === 'verify-suite-generate') assert.equal(hit.stage, '4 verify');
    else assert.equal(hit.stage, '3 swarm');
  }
  const first = r.stdout.indexOf('counter ');
  const summary = r.stdout.indexOf('trace written');
  assert.ok(first >= 0 && summary > first);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('default run prints no counter lines', () => {
  const { dir, ledger } = freshLedger();
  const r = spawnRun([FIXTURE], ledger);
  assert.equal(r.status, 0, r.stderr?.slice(0, 400));
  assert.equal(r.stdout.includes('counter '), false);
  assert.match(r.stdout, /trace written/);
  assert.match(r.stdout, /honest failure: false/);
  assert.match(r.stdout, /spend: \$0\.0000 of \$9/);
  fs.rmSync(dir, { recursive: true, force: true });
});
