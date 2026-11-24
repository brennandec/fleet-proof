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

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const LEDGER = path.join(ROOT, 'results', 'spend-ledger.jsonl');

// The only model this product may call. Grep target for the refuter: no other model name
// appears in this file, and no other endpoint is ever constructed.
export const MODEL = 'muse-ember';
export const ENDPOINT = process.env.META_MODEL_API_URL || 'https://api.meta.ai/v1/responses';
export const CAP_USD = 9.0;
export const STOP_USD = 8.0; // house stop: post before the cap, reserve stays untouched

const PRICES = { inPerM: 0.10, outPerM: 0.50, cachedPerM: 0.004 }; // MUSE-EMBER-API-COST.md, read 2026-11-24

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
export async function callEmber({ task, prompt, fixture, maxTokensOut = 2000, ledgerPath = LEDGER }) {
  const seq = journalRows().length + 1;
  const recorded = process.env.FLEET_PROOF_RECORDED === '1' || !process.env.META_MODEL_API_KEY;

  const spent = journalSpend(ledgerPath);
  if (spent >= CAP_USD) {
    const row = {
      seq, ts: new Date().toISOString(), model: MODEL, task,
      refused: 'cap', spentBefore: round(spent), cap: CAP_USD, costUsd: 0,
    };
    ledgerAppend(row, ledgerPath);
    throw new Error(`FLEET_PROOF_CAP: journaled spend ${round(spent)} reached the ${CAP_USD} cap before this call; call refused and logged.`);
  }
  if (spent >= STOP_USD) {
    const row = {
      seq, ts: new Date().toISOString(), model: MODEL, task,
      refused: 'house-stop', spentBefore: round(spent), stop: STOP_USD, costUsd: 0,
    };
    ledgerAppend(row, ledgerPath);
    throw new Error(`FLEET_PROOF_STOP: journaled spend ${round(spent)} reached the ${STOP_USD} house stop; post before continuing (reserve untouched).`);
  }

  if (recorded) {
    // RECORDED MODE: the fixture is the answer; nothing is sent anywhere.
    const text = fixture ?? '';
    const row = {
      seq, ts: new Date().toISOString(), model: MODEL, task,
      recorded: true, tokensIn: approxTokens(prompt), tokensOut: approxTokens(text),
      costUsd: 0, note: 'recorded-call harness: no network call, no spend',
    };
    ledgerAppend(row, ledgerPath);
    return { ok: true, text, recorded: true, row };
  }

  // LIVE MODE: the one allowed call. Meta Model API, Responses protocol (docs, read 2026-11-24).
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.META_MODEL_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: MODEL,
      input: prompt,
      max_output_tokens: maxTokensOut,
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    const row = {
      seq, ts: new Date().toISOString(), model: MODEL, task,
      ok: false, status: res.status, error: body.slice(0, 400), costUsd: 0,
    };
    ledgerAppend(row, ledgerPath);
    throw new Error(`FLEET_PROOF_API_${res.status}: ${body.slice(0, 200)}`);
  }
  const data = await res.json();
  const usage = data.usage || {};
  const tokensIn = usage.input_tokens ?? 0;
  const tokensOut = usage.output_tokens ?? 0;
  const cost = (tokensIn / 1e6) * PRICES.inPerM + (tokensOut / 1e6) * PRICES.outPerM;
  const text = data.output?.map((o) => o.content?.map((c) => c.text ?? '').join('')).join('') ?? '';
  const row = {
    seq, ts: new Date().toISOString(), model: MODEL, task,
    ok: true, tokensIn, tokensOut, costUsd: round(cost),
  };
  ledgerAppend(row, ledgerPath);
  return { ok: true, text, recorded: false, row };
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

function approxTokens(text) {
  return Math.ceil((text || '').length / 4);
}
function round(n) { return Math.round(n * 1e4) / 1e4; }
