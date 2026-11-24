// Fingerprint-pin allow list — RULINGS 16:18:50Z item 3.
// The ruling's tests: the six refuted shapes refuse, a fixture key with a matching test pin
// admits, a mismatched key refuses, a missing pin refuses. The pin file is override-able
// (FLEET_PROOF_PIN_FILE) so the tests never touch the real ~/.config pin.
import { test, beforeEach, afterEach } from 'node:test';
import { beginIsolatedEnv, restoreIsolatedEnv } from './helpers/env-sandbox.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { callEmber, resolveMode, MODEL } from '../src/harness.mjs';

function freshPin() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-pin-'));
  return path.join(dir, 'allowed-key.sha256');
}

function cleanEnv() {
  const env = {};
  for (const k of ['FLEET_PROOF_LIVE', 'FLEET_PROOF_RECORDED', 'META_MODEL_API_KEY',
    'MUSE_CODE_OAUTH_TOKEN', 'MUSE_CODE_SESSION', 'MUSE_CODE_OAUTH']) delete env[k];
  return env;
}

// The six shapes deepseek2 measured as passing the old deny list (the ruling's own list).
const REFUTED_SHAPES = [
  'plainkey1234567890123456',
  'Bearer xyz',
  'sk-proj-0123456789abcdef',
  'gsk_0123456789abcdefghij',
  'xoxb-0123456789-abcdef',
  'sk-ant-oat01-abc123',
];

beforeEach(() => beginIsolatedEnv());
afterEach(() => restoreIsolatedEnv());

test('no pin file: refuse with reason, $0, no call', async () => {
  const ledger = tmpLedger_();
  const prev = { ...process.env };
  cleanEnv(process.env);
  process.env.FLEET_PROOF_LIVE = '1';
  process.env.FLEET_PROOF_PIN_FILE = freshPin(); // never written
  try {
    const m = resolveMode(process.env);
    assert.equal(m.mode, 'refused');
    assert.equal(m.reason, 'no-pin');
    assert.match(m.detail, /pin file/);
    await assert.rejects(
      async () => callEmber({ task: 't', prompt: 'x', ledgerPath: ledger }),
      /FLEET_PROOF_NO_PIN/,
    );
    const rows = fs.readFileSync(ledger, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(rows[0].refused, 'mode:no-pin');
    assert.equal(rows[0].costUsd, 0);
  } finally {
    restore(prev);
  }
});

test('a fixture key whose sha256 MATCHES the test pin admits (live, the one path)', async () => {
  const ledger = tmpLedger_();
  const pinFile = freshPin();
  const fixtureKey = 'fixture-key-0123456789abcdef012345';
  const hash = crypto.createHash('sha256').update(fixtureKey).digest('hex');
  fs.writeFileSync(pinFile, hash + '\n', { mode: 0o600 });
  const prev = { ...process.env };
  cleanEnv(process.env);
  process.env.FLEET_PROOF_LIVE = '1';
  process.env.META_MODEL_API_KEY = fixtureKey;
  process.env.FLEET_PROOF_PIN_FILE = pinFile;
  // No real network in tests: point the endpoint at a closed port so the live call cannot
  // succeed — but the MODE must be live, which is what this test asserts.
  process.env.META_MODEL_API_URL = 'http://127.0.0.1:9/v1/responses';
  try {
    const m = resolveMode(process.env);
    assert.equal(m.mode, 'live');
    assert.equal(m.reason, 'pinned-fingerprint-match');
    // callEmber proceeds past the mode gate and fails at the fetch (the port is closed) —
    // proving the guard admitted it rather than refusing.
    await assert.rejects(
      async () => callEmber({ task: 't', prompt: 'x', ledgerPath: ledger }),
      /FLEET_PROOF_API_/,
    );
  } finally {
    restore(prev);
  }
});

test('a mismatched key refuses (wrong key vs the pin)', async () => {
  const ledger = tmpLedger_();
  const pinFile = freshPin();
  const good = crypto.createHash('sha256').update('fixture-key-0123456789abcdef012345').digest('hex');
  fs.writeFileSync(pinFile, good + '\n', { mode: 0o600 });
  const prev = { ...process.env };
  cleanEnv(process.env);
  process.env.FLEET_PROOF_LIVE = '1';
  process.env.META_MODEL_API_KEY = 'sk-ant-oat01-abc123'; // a different key
  process.env.FLEET_PROOF_PIN_FILE = pinFile;
  try {
    const m = resolveMode(process.env);
    assert.equal(m.mode, 'refused');
    assert.equal(m.reason, 'key-mismatch');
    await assert.rejects(
      async () => callEmber({ task: 't', prompt: 'x', ledgerPath: ledger }),
      /FLEET_PROOF_NO_KEY/,
    );
  } finally {
    restore(prev);
  }
});

test('the six refuted shapes refuse against a pin of a DIFFERENT key (mismatch, not live)', () => {
  const pinFile = freshPin();
  const good = crypto.createHash('sha256').update('fixture-key-0123456789abcdef012345').digest('hex');
  fs.writeFileSync(pinFile, good + '\n', { mode: 0o600 });
  for (const key of REFUTED_SHAPES) {
    const env = cleanEnv();
    env.FLEET_PROOF_LIVE = '1';
    env.META_MODEL_API_KEY = key;
    env.FLEET_PROOF_PIN_FILE = pinFile;
    const m = resolveMode(env);
    assert.equal(m.mode, 'refused', `refuted shape admitted: ${key}`);
    assert.equal(m.reason, 'key-mismatch', `refuted shape wrong reason: ${key}`);
  }
});

test('a corrupt pin file (not a 64-hex sha256) refuses as bad-pin', () => {
  const pinFile = freshPin();
  fs.writeFileSync(pinFile, 'not-a-sha256\n', { mode: 0o600 });
  const env = cleanEnv();
  env.FLEET_PROOF_LIVE = '1';
  env.META_MODEL_API_KEY = 'fixture-key-0123456789abcdef012345';
  env.FLEET_PROOF_PIN_FILE = pinFile;
  const m = resolveMode(env);
  assert.equal(m.mode, 'refused');
  assert.equal(m.reason, 'bad-pin');
});

test('recorded mode stays the default: no pin needed, no refusal', async () => {
  const ledger = tmpLedger_();
  const prev = { ...process.env };
  cleanEnv(process.env);
  process.env.FLEET_PROOF_PIN_FILE = freshPin(); // exists but empty dir, no pin file
  try {
    const m = resolveMode(process.env);
    assert.equal(m.mode, 'recorded');
    const r = await callEmber({ task: 't', prompt: 'x', fixture: 'y', ledgerPath: ledger });
    assert.equal(r.recorded, true);
    assert.equal(r.row.costUsd, 0);
  } finally {
    restore(prev);
  }
});

function tmpLedger_() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-pin-ledger-'));
  return path.join(dir, 'spend-ledger.jsonl');
}
function restore(prev) {
  for (const k of Object.keys(process.env)) if (!(k in prev)) delete process.env[k];
  Object.assign(process.env, prev);
}
