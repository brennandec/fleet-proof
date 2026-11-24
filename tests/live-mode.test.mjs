// Live mode under the FINGERPRINT PIN allow list — RULINGS 16:18:50Z item 3.
// Recorded is the default; live requires FLEET_PROOF_LIVE=1 + META_MODEL_API_KEY whose
// sha256 equals the pinned fingerprint (FLEET_PROOF_PIN_FILE override for tests).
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
function tmpLedger() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-live-'));
  return path.join(dir, 'spend-ledger.jsonl');
}
function cleanEnv(env = {}) {
  for (const k of ['FLEET_PROOF_LIVE', 'FLEET_PROOF_RECORDED', 'META_MODEL_API_KEY',
    'MUSE_CODE_OAUTH_TOKEN', 'MUSE_CODE_SESSION', 'MUSE_CODE_OAUTH', 'FLEET_PROOF_PIN_FILE',
    'META_MODEL_API_URL']) delete env[k];
  return env;
}
function restore(prev) {
  for (const k of Object.keys(process.env)) if (!(k in prev)) delete process.env[k];
  Object.assign(process.env, prev);
}

beforeEach(() => beginIsolatedEnv());
afterEach(() => restoreIsolatedEnv());

test('recorded is the default: no env means recorded, no pin needed', async () => {
  const ledger = tmpLedger();
  const prev = { ...process.env };
  cleanEnv(process.env);
  try {
    const m = resolveMode(process.env);
    assert.equal(m.mode, 'recorded');
    const r = await callEmber({ task: 't', prompt: 'x', fixture: 'y', ledgerPath: ledger });
    assert.equal(r.recorded, true);
    assert.equal(r.row.costUsd, 0);
  } finally { restore(prev); }
});

test('FLEET_PROOF_RECORDED=1 still pins recorded mode explicitly', () => {
  const prev = { ...process.env };
  cleanEnv(process.env);
  process.env.FLEET_PROOF_RECORDED = '1';
  try { assert.equal(resolveMode(process.env).mode, 'recorded'); } finally { restore(prev); }
});

test('live with no pin file refuses: FLEET_PROOF_NO_PIN', async () => {
  const ledger = tmpLedger();
  const prev = { ...process.env };
  cleanEnv(process.env);
  process.env.FLEET_PROOF_LIVE = '1';
  process.env.META_MODEL_API_KEY = 'some-key-0123456789abcdef012345';
  process.env.FLEET_PROOF_PIN_FILE = freshPin(); // never written
  try {
    const m = resolveMode(process.env);
    assert.equal(m.mode, 'refused');
    assert.equal(m.reason, 'no-pin');
    await assert.rejects(
      async () => callEmber({ task: 't', prompt: 'x', ledgerPath: ledger }),
      /FLEET_PROOF_NO_PIN/,
    );
    const rows = fs.readFileSync(ledger, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(rows[0].refused, 'mode:no-pin');
    assert.equal(rows[0].costUsd, 0);
  } finally { restore(prev); }
});

test('live with a PIN-MATCHING key resolves live (the one allowed path)', async () => {
  const ledger = tmpLedger();
  const pinFile = freshPin();
  const key = 'fixture-key-0123456789abcdef012345';
  fs.writeFileSync(pinFile, crypto.createHash('sha256').update(key).digest('hex') + '\n', { mode: 0o600 });
  const prev = { ...process.env };
  cleanEnv(process.env);
  process.env.FLEET_PROOF_LIVE = '1';
  process.env.META_MODEL_API_KEY = key;
  process.env.FLEET_PROOF_PIN_FILE = pinFile;
  process.env.META_MODEL_API_URL = 'http://127.0.0.1:9/v1/responses'; // closed port: cannot succeed
  try {
    const m = resolveMode(process.env);
    assert.equal(m.mode, 'live');
    assert.equal(m.reason, 'pinned-fingerprint-match');
    await assert.rejects(
      async () => callEmber({ task: 't', prompt: 'x', ledgerPath: ledger }),
      /FLEET_PROOF_API_/, // the guard admitted it; the closed port is the failure
    );
  } finally { restore(prev); }
});

test('live with a MISMATCHED key refuses: FLEET_PROOF_NO_KEY (wrong key vs the pin)', async () => {
  const ledger = tmpLedger();
  const pinFile = freshPin();
  const good = crypto.createHash('sha256').update('fixture-key-0123456789abcdef012345').digest('hex');
  fs.writeFileSync(pinFile, good + '\n', { mode: 0o600 });
  const prev = { ...process.env };
  cleanEnv(process.env);
  process.env.FLEET_PROOF_LIVE = '1';
  process.env.META_MODEL_API_KEY = 'sk-ant-oat01-abc123';
  process.env.FLEET_PROOF_PIN_FILE = pinFile;
  try {
    const m = resolveMode(process.env);
    assert.equal(m.mode, 'refused');
    assert.equal(m.reason, 'key-mismatch');
  } finally { restore(prev); }
});

test('live with a CORRUPT pin refuses: FLEET_PROOF_BAD_PIN', () => {
  const pinFile = freshPin();
  fs.writeFileSync(pinFile, 'not-a-sha256\n', { mode: 0o600 });
  const prev = { ...process.env };
  cleanEnv(process.env);
  process.env.FLEET_PROOF_LIVE = '1';
  process.env.META_MODEL_API_KEY = 'fixture-key-0123456789abcdef012345';
  process.env.FLEET_PROOF_PIN_FILE = pinFile;
  try {
    const m = resolveMode(process.env);
    assert.equal(m.mode, 'refused');
    assert.equal(m.reason, 'bad-pin');
  } finally { restore(prev); }
});

test('the six refuted shapes refuse by MISMATCH against a pin of a different key', () => {
  const pinFile = freshPin();
  const good = crypto.createHash('sha256').update('fixture-key-0123456789abcdef012345').digest('hex');
  fs.writeFileSync(pinFile, good + '\n', { mode: 0o600 });
  for (const key of ['plainkey1234567890123456', 'Bearer xyz', 'sk-proj-0123456789abcdef',
    'gsk_0123456789abcdefghij', 'xoxb-0123456789-abcdef', 'sk-ant-oat01-abc123']) {
    const env = cleanEnv();
    env.FLEET_PROOF_LIVE = '1';
    env.META_MODEL_API_KEY = key;
    env.FLEET_PROOF_PIN_FILE = pinFile;
    const m = resolveMode(env);
    assert.equal(m.mode, 'refused', `refuted shape admitted: ${key}`);
    assert.equal(m.reason, 'key-mismatch', `refuted shape wrong reason: ${key}`);
  }
});
