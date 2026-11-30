#!/usr/bin/env node
/**
 * FLEET-PROOF — recorded-call harness.
 *
 * The build's own model transport: every generative call goes through recordCall(), which
 * appends one row to results/spend-ledger.jsonl (the append-only journal the Trajectory
 * export maps onto) and refuses the call when the journaled spend reaches the cap.
 *
 * Two hard rules from the plan (REV 3):
 *  - every model call is a Muse Ember call through the Meta Model API; no other model is
 *    ever imported, configured or called (the refuter greps for this);
 *  - the cap is enforced by the harness itself — the call is refused BEFORE it is made
 *    once journal spend >= CAP_USD — with S1's stop-and-log if the credits are not there.
 *
 * RECORDED MODE (the S1 stop): with FLEET_PROOF_RECORDED=1 no network call is made at all;
 * the harness replays a fixture and marks every ledger row recorded:true. A recorded run
 * is a real exercise of the pipeline that never touches the API and never costs a cent.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
// The ledger path is overridable so the end-to-end test can drive run.js against its own
// journal without touching the repo's results.
const LEDGER = process.env.FLEET_PROOF_LEDGER || path.join(ROOT, 'results', 'spend-ledger.jsonl');

// The only model this product may call. Grep target for the refuter: no other model name
// appears in this file, and no other endpoint is ever constructed.
// Model id "muse-ember-1.0" is Meta's documented id for Muse Ember on the Model API —
// verified verbatim on https://dev.meta.ai/docs/models (HTTP 200, 2026-11-25T07:14Z):
// the page prints "Model ID ... muse-ember-1.0". The API takes the versioned id, not the
// short marketing name. RULINGS 2026-11-25T06:11:52Z item 4.
export const MODEL = 'muse-ember-1.0';
export const ENDPOINT = process.env.META_MODEL_API_URL || 'https://api.meta.ai/v1/responses';
// Call time, not import time. A test that sets META_MODEL_API_URL after this
// module loads must not keep the provider host captured above.
export function resolveEndpoint(env = process.env) {
  return env.META_MODEL_API_URL || 'https://api.meta.ai/v1/responses';
}
export const CAP_USD = 9.0;
export const STOP_USD = 8.0; // house stop: post before the cap, reserve stays untouched
export const BATCH_CALL_RESERVE_USD = 0.02;
export function effectiveStopUsd(env = process.env) {
  if (env.FLEET_PROOF_BATCH_STOP_USD === undefined) return STOP_USD;
  const batchStop = Number(env.FLEET_PROOF_BATCH_STOP_USD);
  if (!Number.isFinite(batchStop) || batchStop < 0) throw new Error('invalid batch stop');
  return Math.min(STOP_USD, batchStop);
}
// One extra repository file a candidate may read between its two turns.
export const REPO_FILE_READ_CAP_BYTES = 32768;
// Reasoning effort is sent EXPLICITLY on every call. UNPROVEN against the API (EMBER-73D4C79-CHECK.md,
// EMBER-73D4C79-CHECK.md, ACCEPTED 07:16:25Z): Meta's page says Muse Ember "runs in
// Standard mode only" and never mentions an effort parameter. If a live call returns 400
// and the body names this field, callEmber retries ONCE without it (EFFORT_FALLBACK below)
// and writes BOTH attempts to the ledger with their statuses — never silent, the model and
// provider never change (RULINGS 2026-11-25T07:16:25Z item 2b).
export const REASONING_EFFORT = 'low';

export const PRICES = { inPerM: 0.10, outPerM: 0.50, cachedPerM: 0.004 }; // MUSE-EMBER-API-COST.md, read 2026-11-24

/** SPEND PROJECTION (RULINGS 17:14:59Z item 2a): the worst case a call can bill is
 *  its input tokens at the input price plus max_output_tokens at the output price. Refusing
 *  on this projection is what keeps a stress test from billing 60 USD past the cap: the cap
 *  on JOURNALED spend alone only fires after the money is spent. */
export function worstCaseCallCost({ prompt, maxTokensOut = 8000, prices = PRICES }) {
  const tokensIn = approxTokens(prompt);
  return (tokensIn / 1e6) * prices.inPerM + (maxTokensOut / 1e6) * prices.outPerM;
}


export function journalSpend(ledgerPath = LEDGER) {
  if (!fs.existsSync(ledgerPath)) return 0;
  let total = 0;
  for (const line of fs.readFileSync(ledgerPath, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { total += JSON.parse(line).costUsd || 0; } catch { /* skip bad line, count on */ }
  }
  return total;
}

export function ledgerAppend(row, ledgerPath = LEDGER) {
  fs.mkdirSync(path.dirname(ledgerPath), { recursive: true });
  fs.appendFileSync(ledgerPath, JSON.stringify(row) + '\n');
}

/**
 * One model call. In recorded mode nothing leaves the machine; otherwise it is the one
 * Ember call the plan allows. Returns { ok, text, recorded, row }.
 */
/**
 * Mode resolution (RULINGS 15:02:12Z item 3): recorded is the DEFAULT. An explicit live run
 * (FLEET_PROOF_LIVE=1) must carry the key in env META_MODEL_API_KEY — nothing else, and no
 * Muse Code OAuth marker anywhere — or it refuses BEFORE any call. The old silent fallback
 * (live attempt without a key quietly degrading to recorded) is gone: it hid a misconfigured
 * live run behind a free answer.
 */
export function resolveMode(env = process.env) {
  const liveRequested = env.FLEET_PROOF_LIVE === '1';
  if (!liveRequested) return { mode: 'recorded', reason: 'default' };
  const oauthMarkers = ['MUSE_CODE_OAUTH_TOKEN', 'MUSE_CODE_SESSION', 'MUSE_CODE_OAUTH'];
  const oauthPresent = oauthMarkers.filter((k) => env[k]);
  if (oauthPresent.length) {
    return { mode: 'refused', reason: 'oauth', detail: `Muse Code OAuth marker(s) present: ${oauthPresent.join(', ')} — OAuth draws on the subscription, not the credits` };
  }
  // FINGERPRINT PIN ALLOW LIST (RULINGS 16:18:50Z item 3; muse2 plate 133 accepted: Meta
  // documents no key prefix or shape, so a shape allow list is impossible). Live mode admits
  // ONLY a key from META_MODEL_API_KEY whose sha256 equals the ONE fingerprint pinned in
  // ~/.config/fleet-proof/allowed-key.sha256 (mode 600; the file holds the hash, never the
  // key). No pin file, or any other key: refuse with reason. The pin is written only after
  // his credit claim, from the key as he enters it, by `node scripts/key-entry.mjs` which
  // reads the key at a hidden prompt and writes the hash (scripts/key-entry.mjs).
  const k = env.META_MODEL_API_KEY;
  const pinPath = env.FLEET_PROOF_PIN_FILE || path.join(os.homedir(), '.config', 'fleet-proof', 'allowed-key.sha256');
  let pin = '';
  try {
    pin = fs.readFileSync(pinPath, 'utf8').trim().toLowerCase();
  } catch {
    return { mode: 'refused', reason: 'no-pin', detail: `no allowed-key pin file at ${pinPath} — live mode admits only the pinned fingerprint (RULINGS 16:18:50Z item 3); enter the key once with 'node scripts/key-entry.mjs' after the credit claim` };
  }
  if (!/^[0-9a-f]{64}$/.test(pin)) {
    return { mode: 'refused', reason: 'bad-pin', detail: `the pin file at ${pinPath} does not hold a sha256 fingerprint` };
  }
  if (!env.META_MODEL_API_KEY) {
    // KEYCHAIN READ (RULINGS 16:26:13Z item 3): the key lives in the login Keychain
    // (service fleet-proof, account meta-model-api-key), written once by key-entry.mjs.
    // Read into THIS process's env only — never a file, the repo, chat or the bus.
    try {
      const key = execFileSync('security',
        ['find-generic-password', '-s', 'fleet-proof', '-a', 'meta-model-api-key', '-w'],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).replace(/\n$/, '');
      if (key) env.META_MODEL_API_KEY = key;
    } catch { /* no Keychain item: fall through to the no-key refusal */ }
  }
  if (!env.META_MODEL_API_KEY) {
    return { mode: 'refused', reason: 'no-key', detail: 'FLEET_PROOF_LIVE=1 requires META_MODEL_API_KEY (the Meta Model API key on pay-as-you-go, which draws on the credits) — the pin is present, waiting for the matching key; enter the key once with scripts/key-entry.mjs' };
  }
  const actual = crypto.createHash('sha256').update(env.META_MODEL_API_KEY).digest('hex');
  if (actual !== pin) {
    return { mode: 'refused', reason: 'key-mismatch', detail: 'META_MODEL_API_KEY does not match the pinned fingerprint — refusing (never logs or echoes the key)' };
  }
  return { mode: 'live', reason: 'pinned-fingerprint-match' };
  return { mode: 'live', reason: 'key+no-oauth' };
}

/**
 * One model call. In recorded mode nothing leaves the machine; in live mode it is the one
 * Ember call the plan allows; an explicit live run that cannot run refuses loudly.
 * Returns { ok, text, recorded, row }.
 */
export function serializeEmberRequest(prompt, maxTokensOut = 8000, reasoning = true) {
  return JSON.stringify({
    model: MODEL,
    input: prompt,
    ...(reasoning ? { reasoning: { effort: REASONING_EFFORT } } : {}),
    max_output_tokens: maxTokensOut,
  });
}

function responseFields(data) {
  const usage = data.usage || {};
  const tokensIn = usage.input_tokens ?? 0;
  const tokensOut = usage.output_tokens ?? 0;
  const cost = (tokensIn / 1e6) * PRICES.inPerM + (tokensOut / 1e6) * PRICES.outPerM;
  const text = data.output?.map((item) => item.content?.map((content) => content.text ?? '').join('')).join('') ?? '';
  return { tokensIn, tokensOut, costUsd: round(cost), text };
}

export async function callEmber({ task, prompt, fixture, maxTokensOut = 8000, ledgerPath = LEDGER, fetchImpl = null, runId = null, onAttempt = null }) {
  const doFetch = fetchImpl || ((url, opts) => fetch(url, opts));
  const seq = journalRows().length + 1;
  const currentRunId = suppliedRunId(runId) || crypto.randomBytes(16).toString('hex');
  const stopUsd = effectiveStopUsd();
  const reportAttempt = (row, status, httpStatus = null, errorClass = null) => {
    if (onAttempt) onAttempt({ row, status, httpStatus, errorClass, total: journalSpend(ledgerPath), cap: stopUsd });
  };
  const mode = resolveMode();
  if (mode.mode === 'refused') {
    const row = {
      seq, ts: new Date().toISOString(), model: MODEL, task, runId: currentRunId,
      refused: `mode:${mode.reason}`, detail: mode.detail, costUsd: 0,
    };
    ledgerAppend(row, ledgerPath);
    const tag = { oauth: 'OAUTH', 'oauth-key': 'OAUTH', 'no-pin': 'NO_PIN', 'bad-pin': 'BAD_PIN', 'no-key': 'NO_KEY' }[mode.reason] || 'NO_KEY';
    throw new Error(`FLEET_PROOF_${tag}: ${mode.detail}`);
  }
  const recorded = mode.mode === 'recorded';

  const spent = journalSpend(ledgerPath);

  /* SPEND PROJECTION (RULINGS 17:14:59Z item 2a): refuse BEFORE the wire when recorded spend
   * plus this call's worst case would cross the house stop or the cap. The journaled-spend
   * checks below stay (they catch the already-spent case); this one catches the call that
   * would push past the line. */
  const projection = worstCaseCallCost({ prompt, maxTokensOut });
  const batchProjection = (Buffer.byteLength(prompt || '', 'utf8') / 1e6) * PRICES.inPerM + (maxTokensOut / 1e6) * PRICES.outPerM;
  if (process.env.FLEET_PROOF_BATCH_STOP_USD !== undefined && batchProjection > BATCH_CALL_RESERVE_USD) {
    ledgerAppend({ seq, ts: new Date().toISOString(), model: MODEL, task, runId: currentRunId, refused: 'batch-call-reserve', projectedWorstCase: batchProjection, costUsd: 0 }, ledgerPath);
    throw new Error('FLEET_PROOF_BATCH_CALL_RESERVE: call exceeds its batch reservation');
  }
  if (spent + projection >= stopUsd) {
    const row = {
      seq, ts: new Date().toISOString(), model: MODEL, task, runId: currentRunId,
      refused: 'projection-stop', spentBefore: round(spent), projectedWorstCase: round(projection),
      projectedTotal: round(spent + projection), stop: stopUsd, costUsd: 0,
    };
    ledgerAppend(row, ledgerPath);
    throw new Error(`FLEET_PROOF_PROJECTION_STOP: journaled spend ${round(spent)} + worst case ${round(projection)} would reach the ${stopUsd} house stop; call refused and logged.`);
  }
  if (spent + projection >= CAP_USD) {
    const row = {
      seq, ts: new Date().toISOString(), model: MODEL, task, runId: currentRunId,
      refused: 'projection-cap', spentBefore: round(spent), projectedWorstCase: round(projection),
      projectedTotal: round(spent + projection), cap: CAP_USD, costUsd: 0,
    };
    ledgerAppend(row, ledgerPath);
    throw new Error(`FLEET_PROOF_PROJECTION_CAP: journaled spend ${round(spent)} + worst case ${round(projection)} would reach the ${CAP_USD} cap; call refused and logged.`);
  }
  // worst-case projection checked; the journaled checks remain for the already-spent case.
  if (spent >= CAP_USD) {
    const row = {
      seq, ts: new Date().toISOString(), model: MODEL, task, runId: currentRunId,
      refused: 'cap', spentBefore: round(spent), cap: CAP_USD, costUsd: 0,
    };
    ledgerAppend(row, ledgerPath);
    throw new Error(`FLEET_PROOF_CAP: journaled spend ${round(spent)} reached the ${CAP_USD} cap before this call; call refused and logged.`);
  }
  if (spent >= stopUsd) {
    const row = {
      seq, ts: new Date().toISOString(), model: MODEL, task, runId: currentRunId,
      refused: 'house-stop', spentBefore: round(spent), stop: stopUsd, costUsd: 0,
    };
    ledgerAppend(row, ledgerPath);
    throw new Error(`FLEET_PROOF_STOP: journaled spend ${round(spent)} reached the ${stopUsd} house stop; post before continuing (reserve untouched).`);
  }

  const requestBody = serializeEmberRequest(prompt, maxTokensOut);
  let requestSha256 = crypto.createHash('sha256').update(requestBody).digest('hex');
  if (recorded) {
    // RECORDED MODE: the fixture is the answer; nothing is sent anywhere.
    const text = fixture ?? '';
    const passed = suppliedRunId(runId);
    const row = {
      seq, ts: new Date().toISOString(), model: MODEL, task,
      recorded: true, tokensIn: approxTokens(prompt), tokensOut: approxTokens(text),
      costUsd: 0, requestSha256, note: 'recorded-call harness: no network call, no spend',
      ...(passed ? { runId: passed } : {}),
    };
    ledgerAppend(row, ledgerPath);
    reportAttempt(row, 'recorded');
    return { ok: true, text, recorded: true, row };
  }

  const liveRunId = currentRunId;
  if (!journalRows(ledgerPath).some((r) => r && r.kind === 'run-header' && r.runId === liveRunId)) {
    ledgerAppend({ seq, ts: new Date().toISOString(), kind: 'run-header', runId: liveRunId }, ledgerPath);
  }
  const liveAppend = (row) => {
    const stamped = {
      ...row,
      runId: liveRunId,
      recorded: false,
      ok: row.ok === true,
      kind: 'live-call',
      requestSha256,
    };
    ledgerAppend(stamped, ledgerPath);
    return stamped;
  };

  // LIVE MODE: the one allowed call. Meta Model API, Responses protocol (docs, read 2026-11-24).
  const endpoint = resolveEndpoint();
  let res;
  try {
    res = await doFetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.META_MODEL_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: requestBody,
    });
  } catch (error) {
    const message = String(error && error.message || error).slice(0, 200);
    const failed = liveAppend({
      seq, ts: new Date().toISOString(), model: MODEL, task,
      ok: false, error: message, costUsd: 0,
    });
    reportAttempt(failed, 'error', null, error?.name || 'Error');
    throw new Error(`FLEET_PROOF_API_UNREACHABLE: ${endpoint} ${message}`);
  }
  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    const row = {
      seq, ts: new Date().toISOString(), model: MODEL, task,
      ok: false, status: res.status, error: errBody.slice(0, 400), costUsd: 0,
    };
    reportAttempt(liveAppend(row), 'http-error', res.status);
    // 400-RETRY (RULINGS 2026-11-25T07:16:25Z item 2b): if the refusal names the reasoning
    // field, retry ONCE without it — same model, same endpoint, never silent; BOTH attempts
    // land in the ledger with their statuses. Anything else still throws.
    const namesReasoning = res.status === 400 && /reasoning|effort/i.test(errBody);
    if (namesReasoning) {
      /* RETRY PROJECTION (RULINGS 17:29:50Z — fix (b) properly): the retry must evaluate SPEND
       * STATE THE FIRST ATTEMPT COULD HAVE CHANGED. The ledger is re-read HERE — after the
       * first attempt’s own rows landed — and the retry’s projected maximum is added to it.
       * The `spent` bound at :157 predates the first attempt and cannot see anything it wrote,
       * which is why the previous version of this guard was dead code (the second-family
       * checker measured: deleting the block left the suite green, retry went out at 2 calls). */
      const spentNow = journalSpend(ledgerPath);
      const retryProjection = worstCaseCallCost({ prompt, maxTokensOut });
      if (spentNow + retryProjection >= stopUsd) {
        const row = {
          seq, ts: new Date().toISOString(), model: MODEL, task,
          ok: false, status: res.status, refused: 'retry-projection-stop',
          spentBefore: round(spentNow), projectedWorstCase: round(retryProjection),
          projectedTotal: round(spentNow + retryProjection), stop: stopUsd, costUsd: 0,
        };
        liveAppend(row);
        throw new Error(`FLEET_PROOF_PROJECTION_STOP: retry would push journaled spend ${round(spentNow)} + worst case ${round(retryProjection)} past the ${stopUsd} house stop; retry refused and logged.`);
      }
      if (spentNow + retryProjection >= CAP_USD) {
        const row = {
          seq, ts: new Date().toISOString(), model: MODEL, task,
          ok: false, status: res.status, refused: 'retry-projection-cap',
          spentBefore: round(spentNow), projectedWorstCase: round(retryProjection),
          projectedTotal: round(spentNow + retryProjection), cap: CAP_USD, costUsd: 0,
        };
        liveAppend(row);
        throw new Error(`FLEET_PROOF_PROJECTION_CAP: retry would push journaled spend ${round(spentNow)} + worst case ${round(retryProjection)} past the ${CAP_USD} cap; retry refused and logged.`);
      }
      // retry projection checked
      let retryRes;
      const retryRequestBody = serializeEmberRequest(prompt, maxTokensOut, false);
      requestSha256 = crypto.createHash('sha256').update(retryRequestBody).digest('hex');
      try {
        retryRes = await doFetch(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${process.env.META_MODEL_API_KEY}`,
            'Content-Type': 'application/json',
          },
          body: retryRequestBody,
        });
      } catch (error) {
        const message = String(error && error.message || error).slice(0, 200);
        const failed = liveAppend({
          seq, ts: new Date().toISOString(), model: MODEL, task,
          ok: false, error: message, retried: 'without-reasoning-effort', costUsd: 0,
        });
        reportAttempt(failed, 'error', null, error?.name || 'Error');
        throw new Error(`FLEET_PROOF_API_UNREACHABLE: ${endpoint} ${message}`);
      }
      const retryBody = await retryRes.text().catch(() => '');
      const retryRow = {
        seq, ts: new Date().toISOString(), model: MODEL, task,
        ok: retryRes.ok, status: retryRes.status, retried: 'without-reasoning-effort',
        firstAttemptStatus: res.status, error: retryBody.slice(0, 400), costUsd: 0,
      };
      const stampedRetry = liveAppend(retryRow);
      if (!retryRes.ok) {
        reportAttempt(stampedRetry, 'http-error', retryRes.status);
        throw new Error(`FLEET_PROOF_API_${retryRes.status}: ${retryBody.slice(0, 200)}`);
      }
      let fields;
      try { fields = responseFields(JSON.parse(retryBody)); }
      catch (error) { reportAttempt(stampedRetry, 'error', retryRes.status, error?.name || 'Error'); throw error; }
      const okRow = {
        seq, ts: new Date().toISOString(), model: MODEL, task,
        ok: true, tokensIn: fields.tokensIn, tokensOut: fields.tokensOut, costUsd: fields.costUsd,
        retried: 'without-reasoning-effort',
      };
      const stampedOk = liveAppend(okRow);
      reportAttempt(stampedOk, 'ok', retryRes.status);
      return { ok: true, text: fields.text, recorded: false, row: stampedOk, effortDropped: true };
    }
    throw new Error(`FLEET_PROOF_API_${res.status}: ${errBody.slice(0, 200)}`);
  }
  let fields;
  try { fields = responseFields(await res.json()); }
  catch (error) {
    const failed = liveAppend({ seq, ts: new Date().toISOString(), model: MODEL, task, ok: false, status: res.status, error: String(error?.message || error).slice(0, 200), costUsd: 0 });
    reportAttempt(failed, 'error', res.status, error?.name || 'Error');
    throw error;
  }
  const row = {
    seq, ts: new Date().toISOString(), model: MODEL, task,
    ok: true, tokensIn: fields.tokensIn, tokensOut: fields.tokensOut, costUsd: fields.costUsd,
  };
  const stamped = liveAppend(row);
  reportAttempt(stamped, 'ok', res.status);
  return { ok: true, text: fields.text, recorded: false, row: stamped };
}

// ---- Plan rev 4 (a): reserve before spawn ----------------------------------------
// A journal-read next-call gate cannot stop a parallel fan-out (the refuter measured it):
// six spawns admitted while journal is 7.80 spend 0.30 together and pass the cap together.
// The gate that CAN stop it checks journal + ACTIVE RESERVATIONS before the first spawn.
// The reservation is a row in <ledger-dir>/reservations.jsonl: {"id","usd","stage"}.
// releaseReservation(id) rewrites the file without that row (release after the stage).

function reservationsPath(ledgerPath = LEDGER) {
  return path.join(path.dirname(ledgerPath), 'reservations.jsonl');
}

export function activeReservations(ledgerPath = LEDGER) {
  const p = reservationsPath(ledgerPath);
  if (!fs.existsSync(p)) return [];
  const rows = [];
  for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { rows.push(JSON.parse(line)); } catch { /* skip */ }
  }
  return rows;
}

export function reservedTotal(ledgerPath = LEDGER) {
  return activeReservations(ledgerPath).reduce((s, r) => s + (r.usd || 0), 0);
}

/**
 * Reserve worst-case spend BEFORE spawning a parallel stage.
 * worstCasePerCall = priced from the call's own max-token limit at the public meter.
 * Throws (and refuses the spawn) if journal + reservation would pass the house stop.
 */
export function reserveBeforeSpawn({ id, stage, count, worstCasePerCall, ledgerPath = LEDGER, stopUsd = effectiveStopUsd(), runId = null }) {
  const usd = round(count * worstCasePerCall);
  const projected = journalSpend(ledgerPath) + reservedTotal(ledgerPath) + usd;
  if (projected > stopUsd) {
    const row = {
      seq: journalRows(ledgerPath).length + 1,
      ts: new Date().toISOString(), model: MODEL, task: `reserve:${stage}`, runId: suppliedRunId(runId) || crypto.randomBytes(16).toString('hex'),
      refused: 'reserve', projected: round(projected), stop: stopUsd, reservationUsd: usd, costUsd: 0,
    };
    ledgerAppend(row, ledgerPath);
    throw new Error(`FLEET_PROOF_RESERVE: journal + reservations + this reservation (${round(projected)}) would pass the ${stopUsd} stop; spawn refused and logged (id ${id}, stage ${stage}).`);
  }
  const p = reservationsPath(ledgerPath);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.appendFileSync(p, JSON.stringify({ id, stage, usd, ts: new Date().toISOString() }) + '\n');
  return { id, usd, projected: round(projected) };
}

export function releaseReservation(id, ledgerPath = LEDGER) {
  const p = reservationsPath(ledgerPath);
  if (!fs.existsSync(p)) return 0;
  const kept = [];
  let released = 0;
  for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line);
      if (r.id === id) { released += r.usd || 0; continue; }
      kept.push(line);
    } catch { kept.push(line); }
  }
  fs.writeFileSync(p, kept.length ? kept.join('\n') + '\n' : '');
  return round(released);
}

export function journalRows(ledgerPath = LEDGER) {
  if (!fs.existsSync(ledgerPath)) return [];
  const rows = [];
  for (const line of fs.readFileSync(ledgerPath, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { rows.push(JSON.parse(line)); } catch { /* skip */ }
  }
  return rows;
}

/**
 * The meter-priced worst case of ONE call with these limits (public rates, MUSE-EMBER-API-COST
 * read 2026-11-24): $0.10/M in, $0.50/M out. Plan rev 4 (b): the worst case is a number.
 */
/**
 * THE one reservation figure (S1 cut G2): the worst case of ONE swarm candidate call, priced
 * from the call's own limits at the public meter. run.js reserves count x this; the tests
 * import this; the S1 runbook quotes this. No other number exists.
 */
export const WORST_CASE_PER_CANDIDATE = worstCaseUsd(4_500, 4_000);

export function worstCaseUsd(tokensIn, tokensOut) {
  return round((tokensIn / 1e6) * PRICES.inPerM + (tokensOut / 1e6) * PRICES.outPerM);
}

function approxTokens(text) {
  return Math.ceil((text || '').length / 4);
}
function round(n) { return Math.round(n * 1e4) / 1e4; }

function suppliedRunId(runId) {
  return typeof runId === 'string' && runId.trim() === runId && runId.trim() ? runId : null;
}

/**
 * Serve one repository file for a candidate's single read request.
 * The path is relative to root. Absolute paths, parent segments, missing
 * files, non-files, and files over maxBytes are refused. A symlink that
 * resolves outside root is refused.
 */
export function readRepoFile({ root, requestPath, maxBytes = REPO_FILE_READ_CAP_BYTES }) {
  if (typeof root !== 'string' || !root) return { ok: false, reason: 'root-missing' };
  if (typeof requestPath !== 'string' || requestPath.length === 0 || requestPath.trim() !== requestPath) {
    return { ok: false, reason: 'path-empty' };
  }
  if (path.isAbsolute(requestPath) || requestPath.split(/[\\/]/).includes('..')) {
    return { ok: false, reason: 'path-escapes' };
  }
  let rootReal;
  try { rootReal = fs.realpathSync(root); } catch { return { ok: false, reason: 'root-missing' }; }
  const abs = path.resolve(rootReal, requestPath);
  const rel = path.relative(rootReal, abs);
  if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) {
    return { ok: false, reason: 'path-escapes' };
  }
  let real;
  try { real = fs.realpathSync(abs); } catch { return { ok: false, reason: 'path-missing' }; }
  const realRel = path.relative(rootReal, real);
  if (!realRel || realRel === '..' || realRel.startsWith('..' + path.sep) || path.isAbsolute(realRel)) {
    return { ok: false, reason: 'path-escapes' };
  }
  const st = fs.statSync(real);
  if (!st.isFile()) return { ok: false, reason: 'path-not-file' };
  if (st.size > maxBytes) return { ok: false, reason: 'path-oversize', bytes: st.size, maxBytes };
  return { ok: true, text: fs.readFileSync(real, 'utf8'), bytes: st.size, path: requestPath };
}
