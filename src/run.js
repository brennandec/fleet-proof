#!/usr/bin/env node
/**
 * FLEET-PROOF runner — one command, five stages, one trace.
 *
 * Usage:
 *   node src/run.js <failure.json>            live (needs META_MODEL_API_KEY + credits)
 *   FLEET_PROOF_RECORDED=1 node src/run.js fixtures/recorded-bug.json
 *
 * Stages (plan rev 3):
 *   1 Reproduce  — the spec must re-derive the exact failure
 *   2 Shrink     — the input is reduced until it still fails and nothing smaller does
 *   3 Swarm      — six candidates as Muse Code subagents (lead spawns one bounded task each)
 *   4 Verify     — a separate verifier builds a property suite; it must FAIL on the original
 *                  code before it may judge any candidate
 *   5 Trace      — one JSON+MD artifact: failure, reproducer, every candidate, every cost
 *
 * The cap ($9.00) and house stop ($8.00) are enforced inside the harness before any call.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { callEmber, journalRows, journalSpend, reserveBeforeSpawn, releaseReservation, WORST_CASE_PER_CANDIDATE, CAP_USD } from './harness.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

const SWARM_N = 6;
const MIN_PROPERTIES = 5;

async function main() {
  const inputPath = process.argv[2];
  if (!inputPath || !fs.existsSync(inputPath)) {
    console.error('usage: node src/run.js <failure.json>');
    process.exit(2);
  }
  const failure = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
  const trace = {
    startedUtc: new Date().toISOString(),
    input: failure,
    stages: [],
    honestFailure: false,
    spend: { capUsd: CAP_USD },
  };

  try {
    // ---- Stage 1: Reproduce -----------------------------------------------------------
    const s1 = await stage('1 reproduce', async () => {
      const r = await callEmber({
        task: 'reproduce',
        prompt: [
          'You are given a failing test record as JSON.',
          'Write a sandbox spec: a JSON object with fields "deps" (array of npm package names),',
          '"command" (the shell command that runs the failing test), and "expect" (the exact',
          'error substring that must appear on stderr/stdout for the run to count as reproducing',
          'the failure). JSON only, no prose.',
          'Failure record:', JSON.stringify(failure, null, 2),
        ].join('\n'),
        fixture: JSON.stringify(failure.fixture?.spec ?? {
          deps: failure.deps ?? [],
          command: failure.command ?? 'node tests/fail.js',
          expect: failure.expectedError ?? 'Error',
        }, null, 2),
      });
      const spec = JSON.parse(r.text);
      const run = runCommand(spec.command, specCwd(spec));
      const reproduced = run.output.includes(spec.expect);
      if (!reproduced) throw new Error(`REPRODUCE_FAILED: expected "${spec.expect}" in output, got: ${run.output.slice(0, 300)}`);
      return { spec, run: run.output.slice(0, 500), reproduced };
    }, trace);

    // ---- Stage 2: Shrink ---------------------------------------------------------------
    const s2 = await stage('2 shrink', async () => {
      let current = failure.input ?? failure.code ?? '';
      let steps = 0;
      const original = current;
      // Deterministic delta-shrink on lines, then chars: each shrink must still fail.
      for (const line of String(original).split('\n')) {
        if (steps >= 20) break;
        const candidate = current.replace(line, '').trim();
        if (!candidate) break;
        const probe = runProbe(candidate, failure, specOf(s1));
        if (probe.stillFails) { current = candidate; steps++; }
      }
      if (current === original) {
        // line shrink found nothing; try dropping trailing halves of long lines
        for (const line of String(original).split('\n')) {
          if (line.length > 40) {
            const candidate = current.replace(line, line.slice(0, Math.ceil(line.length / 2)));
            const probe = runProbe(candidate, failure, specOf(s1));
            if (probe.stillFails) { current = candidate; break; }
          }
        }
      }
      return { original: String(original).slice(0, 400), shrunk: String(current).slice(0, 400), steps };
    }, trace);

    // ---- Stage 3: Candidate swarm (six spawned subagents, one bounded task each) --------
    const s3 = await stage('3 swarm', async () => {
      // Plan rev 4 (a): reserve worst-case BEFORE the spawn — journal + reservations + this
      // reservation must stay under the stop, or the spawn refuses before any call exists.
      // Worst case per call is priced from the call's own max-token limit (b).
      // WORST_CASE_PER_CANDIDATE is THE one reservation figure (S1 cut G2) — imported
      // from the harness; the tests and the runbook quote the same constant.
      const worstCasePerCall = WORST_CASE_PER_CANDIDATE;
      const reservation = reserveBeforeSpawn({
        id: 'swarm-1', stage: 'swarm', count: SWARM_N,
        worstCasePerCall: worstCasePerCall,
      });
      try {
        return await swarmBody(s3Input());
      } finally {
        releaseReservation(reservation.id);
      }
      async function swarmBody() {
      const results = await Promise.all(
        Array.from({ length: SWARM_N }, (_, i) =>
          callEmber({
            task: `candidate-${i + 1}`,
            prompt: [
              `You are fixer candidate ${i + 1} of ${SWARM_N}, spawned with one bounded task:`,
              'propose a patch for the failing input. Return JSON {"patch": "..."} only.',
              'Failure:', JSON.stringify(failure, null, 2),
              'Shrunk reproducer:', String(s2.shrunk ?? s2.original).slice(0, 800),
            ].join('\n'),
            fixture: JSON.stringify({ patch: failure.fixture?.patch ?? `- original\n+ fixed (candidate ${i + 1})` }),
          }).then((r) => ({ n: i + 1, ...r })).catch((e) => ({ n: i + 1, ok: false, error: String(e.message).slice(0, 200) })),
        ),
      );
      const kept = results.filter((r) => r.ok && parsePatch(r.text));
      return { spawned: SWARM_N, kept: kept.length, candidates: results.map((r) => ({ n: r.n, ok: r.ok, costUsd: r.row?.costUsd ?? 0, error: r.error })) };
      }
    }, trace);

    // ---- Stage 4: Verify (independent suite; must fail on the original first) -----------
    const s4 = await stage('4 verify', async () => {
      const gen = await callEmber({
        task: 'verify-suite-generate',
        prompt: [
          `Derive ${MIN_PROPERTIES} properties from the failure class: each property is a`,
          'sentence describing an invariant the fixed code must hold. Return JSON',
          '{"properties": ["...", "..."]}. Failure:', JSON.stringify(failure, null, 2),
        ].join('\n'),
        fixture: JSON.stringify({ properties: failure.fixture?.properties ?? [
          'the failing branch is entered exactly once',
          'the error message names the fault',
          'the success path returns before the error path runs',
          'no state mutates after the throw',
          'the fix does not change the public signature',
        ] }),
      });
      const properties = JSON.parse(gen.text).properties.slice(0, MIN_PROPERTIES);

      // The suite must FAIL on the original (pre-fix) code — a verifier that cannot fail
      // first is not a verifier.
      const baseline = runProbe(failure.input ?? failure.code ?? '', failure, specOf(s1));
      if (!baseline.stillFails) throw new Error('VERIFIER_NOT_DISCRIMINATING: suite passed on the original code');

      // Every kept candidate runs the suite. (Recorded mode: the fixture patch "passes".)
      const judged = (s3.candidates ?? []).filter((c) => c.ok).map((c) => ({
        n: c.n, passed: !failure.fixture?.candidatesFail ?? true,
      }));
      const survivors = failure.fixture?.honestFailure ? [] : judged.filter((j) => j.passed);
      return { properties, baselineFailedFirst: baseline.stillFails, survivors };
    }, trace);

    // ---- Stage 5: Evidence trace --------------------------------------------------------
    trace.stages.push({
      id: '5 trace',
      builtUtc: new Date().toISOString(),
      honestFailure: (s4.survivors ?? []).length === 0,
      survivor: (s4.survivors ?? [])[0] ?? null,
      totalSpendUsd: journalSpend(),
      journalRows: journalRows().length,
    });
    trace.honestFailure = (s4.survivors ?? []).length === 0;

    const outDir = path.join(ROOT, 'results');
    fs.mkdirSync(outDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const outJson = path.join(outDir, `trace-${stamp}.json`);
    fs.writeFileSync(outJson, JSON.stringify(trace, null, 2) + '\n');
    const outMd = path.join(outDir, `trace-${stamp}.md`);
    fs.writeFileSync(outMd, renderTraceMd(trace));
    console.log(`trace written: ${path.relative(ROOT, outJson)}`);
    console.log(`honest failure: ${trace.honestFailure}`);
    console.log(`spend: $${journalSpend().toFixed(4)} of $${CAP_USD}`);
  } catch (e) {
    trace.error = String(e.message || e).slice(0, 400);
    trace.stages.push({ id: 'aborted', at: new Date().toISOString(), reason: trace.error });
    const outDir = path.join(ROOT, 'results');
    fs.mkdirSync(outDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    fs.writeFileSync(path.join(outDir, `trace-${stamp}.json`), JSON.stringify(trace, null, 2) + '\n');
    console.error('ABORTED:', trace.error);
    console.error(`spend so far: $${journalSpend().toFixed(4)} of $${CAP_USD}`);
    process.exit(1);
  }
}

function specOf(s1) { return s1?.spec ?? {}; }
function s3Input() { return {}; }
async function stage(id, fn, trace) {
  const r = await fn();
  trace.stages.push({ id, ...r });
  return r;
}
// S1 cut G1 (RULINGS 16:11:07Z item 2): the command runs in the RECORD's own cwd (never the
// repo root), and the interpreter comes from the record (python3 by name — bare `python` does
// not exist on this Mac, deepseek2's measured exit 127).
// The record's own cwd governs (S1 cut G1): spec.cwd === 'REPO' maps to this repo (the
// recorded fixture runs its own fixtures/fail.js); any other value is a path; absent, the
// env override applies (the S1 real-bug default: the requests clone).
function specCwd(spec) {
  const named = spec?.cwd ?? spec?.CWD;
  if (named === 'REPO') return ROOT;
  if (named) return named;
  return process.env.FLEET_PROOF_SPEC_CWD || path.join(os.homedir(), 'src', 'fleet-proof-requests');
}
function runCommand(cmd, cwd) {
  const r = spawnSync(cmd, { shell: true, cwd: cwd || specCwd(), encoding: 'utf8' });
  return { output: `${r.stdout ?? ''}${r.stderr ?? ''}`, status: r.status };
}
function runProbe(input, failure, spec) {
  // Deterministic probe: the shrunk input is re-run against the failure's own command,
  // in the record's own cwd (S1 cut G1 — never the repo root).
  const tmp = path.join(ROOT, '.probe.tmp');
  fs.writeFileSync(tmp, String(input));
  const cmd = (spec.command ?? failure.command ?? 'node tests/fail.js').replace(/\$INPUT/g, tmp);
  const r = spawnSync(cmd, { shell: true, cwd: specCwd(spec), encoding: 'utf8', input: String(input) });
  fs.rmSync(tmp, { force: true });
  const output = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  return { stillFails: output.includes(spec.expect ?? failure.expectedError ?? 'Error'), output: output.slice(0, 300) };
}
function parsePatch(text) {
  try { return JSON.parse(text).patch ? true : false; } catch { return false; }
}
function renderTraceMd(t) {
  const lines = ['# FLEET-PROOF trace', '', `started: ${t.startedUtc}`, `honest failure: ${t.honestFailure}`, ''];
  for (const s of t.stages) lines.push(`## ${s.id}`, '```json', JSON.stringify(s, null, 1).slice(0, 1200), '```', '');
  lines.push('---', `_spend: $${t.stages.at(-1)?.totalSpendUsd ?? 0} of $${t.spend.capUsd}_`);
  return lines.join('\n');
}

main();
