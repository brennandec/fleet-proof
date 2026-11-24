// Live-mode refusal tests — RULINGS 15:02:12Z item 3, reaffirmed 15:11:39Z.
// 1) FLEET_PROOF_LIVE=1 with no key refuses (FLEET_PROOF_NO_KEY), refusal logged, $0.
// 2) FLEET_PROOF_LIVE=1 with a Muse Code OAuth marker refuses (FLEET_PROOF_OAUTH).
// 3) an OAuth-shaped API key refuses (FLEET_PROOF_OAUTH).
// 4) recorded stays the DEFAULT (no env -> recorded, no refusal).
// 5) the explicit FLEET_PROOF_RECORDED=1 pin still works.
// 6) an explicit live attempt no longer silently degrades to recorded.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { callEmber, resolveMode, MODEL } from '../src/harness.mjs';

function tmpLedger() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-live-'));
  return path.join(dir, 'spend-ledger.jsonl');
}

function cleanEnv(env = {}) {
  for (const k of ['FLEET_PROOF_LIVE', 'FLEET_PROOF_RECORDED', 'META_MODEL_API_KEY',
    'MUSE_CODE_OAUTH_TOKEN', 'MUSE_CODE_SESSION', 'MUSE_CODE_OAUTH']) delete env[k];
  return env;
}

test('recorded is the default: no env means recorded, no refusal', async () => {
  const ledger = tmpLedger();
  const env = cleanEnv();
  const m = resolveMode(env);
  assert.equal(m.mode, 'recorded');
  const r = await callEmber({ task: 't', prompt: 'x', fixture: 'y', ledgerPath: ledger });
  assert.equal(r.recorded, true);
  assert.equal(r.row.costUsd, 0);
});

test('FLEET_PROOF_RECORDED=1 still pins recorded mode explicitly', async () => {
  const env = cleanEnv();
  env.FLEET_PROOF_RECORDED = '1';
  const m = resolveMode(env);
  assert.equal(m.mode, 'recorded');
});

test('live with no key refuses: FLEET_PROOF_NO_KEY, refusal logged, $0', async () => {
  const ledger = tmpLedger();
  const prev = { ...process.env };
  cleanEnv(process.env);
  process.env.FLEET_PROOF_LIVE = '1';
  try {
    const m = resolveMode(process.env);
    assert.equal(m.mode, 'refused');
    assert.equal(m.reason, 'no-key');
    await assert.rejects(
      async () => callEmber({ task: 't', prompt: 'x', ledgerPath: ledger }),
      /FLEET_PROOF_NO_KEY/,
    );
    const rows = fs.readFileSync(ledger, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(rows[0].refused, 'mode:no-key');
    assert.equal(rows[0].costUsd, 0);
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in prev)) delete process.env[k];
    Object.assign(process.env, prev);
  }
});

test('live with a Muse Code OAuth marker refuses: FLEET_PROOF_OAUTH', async () => {
  const ledger = tmpLedger();
  const prev = { ...process.env };
  cleanEnv(process.env);
  process.env.FLEET_PROOF_LIVE = '1';
  process.env.META_MODEL_API_KEY = 'sk-test-123';
  process.env.MUSE_CODE_OAUTH_TOKEN = 'present';
  try {
    const m = resolveMode(process.env);
    assert.equal(m.mode, 'refused');
    assert.equal(m.reason, 'oauth');
    assert.match(m.detail, /subscription/);
    await assert.rejects(
      async () => callEmber({ task: 't', prompt: 'x', ledgerPath: ledger }),
      /FLEET_PROOF_OAUTH/,
    );
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in prev)) delete process.env[k];
    Object.assign(process.env, prev);
  }
});

test('an OAuth-shaped META_MODEL_API_KEY refuses: FLEET_PROOF_OAUTH', () => {
  const env = cleanEnv();
  env.FLEET_PROOF_LIVE = '1';
  env.META_MODEL_API_KEY = 'oauth:abc123';
  const m = resolveMode(env);
  assert.equal(m.mode, 'refused');
  assert.equal(m.reason, 'oauth-key');
});

test('live with a docs-shaped key resolves live (the one allowed path)', () => {
  const env = cleanEnv();
  env.FLEET_PROOF_LIVE = '1';
  env.META_MODEL_API_KEY = 'mmtk_0123456789abcdefghijklmnopqrstuvwx';
  const m = resolveMode(env);
  assert.equal(m.mode, 'live');
  assert.equal(m.reason, 'key+no-oauth');
});

test('ALLOW LIST (16:11:07Z item 1): every denied credential shape refuses as oauth-key', () => {
  const denied = [
    'sk-ant-oat01-abc123', 'sk-ant-ort01-abc123', 'sk-ant-api95-xyz',
    'oauth:xyz', 'muse-code:xyz',
    'sk-or-v1-0123456789abcdef', 'sk-proj-0123456789', 'sk-svcacct-0123456789',
    'AIzaSyA1234567890abcdefghijklmnopqrstuv', 'gsk_0123456789abcdefghij', 'nvapi-0123456789abcdef',
  ];
  for (const key of denied) {
    const env = cleanEnv();
    env.FLEET_PROOF_LIVE = '1';
    env.META_MODEL_API_KEY = key;
    const m = resolveMode(env);
    assert.equal(m.mode, 'refused', `denied shape admitted: ${key}`);
    assert.equal(m.reason, 'oauth-key', `denied shape wrong reason: ${key}`);
  }
});

test('ALLOW LIST: a docs-shaped Bearer token (20+ chars of [A-Za-z0-9_-]) resolves live', () => {
  const env = cleanEnv();
  env.FLEET_PROOF_LIVE = '1';
  env.META_MODEL_API_KEY = 'mm_team_key_0123456789abcdefghijkl';
  const m = resolveMode(env);
  assert.equal(m.mode, 'live');
  assert.equal(m.reason, 'key+no-oauth');
});

test('ALLOW LIST: a non-plausible key (too short / bad charset) refuses, never runs live', () => {
  for (const key of ['short', 'has spaces in it yes', 'tok-with-@-and-$-chars-long-enough-x']) {
    const env = cleanEnv();
    env.FLEET_PROOF_LIVE = '1';
    env.META_MODEL_API_KEY = key;
    const m = resolveMode(env);
    assert.equal(m.mode, 'refused', `non-plausible key admitted: ${key}`);
    assert.equal(m.reason, 'oauth-key');
  }
});

test('REFUTE 16:07:56Z: an Anthropic OAuth token (sk-ant-oat01-…) refuses as oauth-key', async () => {
  const ledger = tmpLedger();
  const prev = { ...process.env };
  cleanEnv(process.env);
  process.env.FLEET_PROOF_LIVE = '1';
  process.env.META_MODEL_API_KEY = 'sk-ant-oat01-abc123';
  try {
    const m = resolveMode(process.env);
    assert.equal(m.mode, 'refused');
    assert.equal(m.reason, 'oauth-key');
    await assert.rejects(
      async () => callEmber({ task: 't', prompt: 'x', ledgerPath: ledger }),
      /FLEET_PROOF_OAUTH/,
    );
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in prev)) delete process.env[k];
    Object.assign(process.env, prev);
  }
});

test('REFUTE 16:07:56Z: an Anthropic refresh token (sk-ant-ort01-…) refuses as oauth-key', () => {
  const env = cleanEnv();
  env.FLEET_PROOF_LIVE = '1';
  env.META_MODEL_API_KEY = 'sk-ant-ort01-abc123';
  const m = resolveMode(env);
  assert.equal(m.mode, 'refused');
  assert.equal(m.reason, 'oauth-key');
});

test('REFUTE 16:07:56Z: the two literal prefixes still refuse (no regression)', () => {
  for (const key of ['oauth:xyz', 'muse-code:xyz']) {
    const env = cleanEnv();
    env.FLEET_PROOF_LIVE = '1';
    env.META_MODEL_API_KEY = key;
    const m = resolveMode(env);
    assert.equal(m.mode, 'refused');
    assert.equal(m.reason, 'oauth-key');
  }
});

test('an explicit live attempt never silently degrades to recorded', async () => {
  const ledger = tmpLedger();
  const env = cleanEnv();
  env.FLEET_PROOF_LIVE = '1';
  // no key: the old code returned recorded:true with $0 — now it must refuse.
  const m = resolveMode(env);
  assert.equal(m.mode, 'refused');
  assert.equal(m.reason, 'no-key');
});
