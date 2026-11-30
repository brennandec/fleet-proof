#!/usr/bin/env node
/**
 * FLEET-PROOF runner — one command, five stages, one trace.
 *
 * Usage:
 *   node src/run.js <failure.json>            live (needs META_MODEL_API_KEY + credits)
 *   FLEET_PROOF_RECORDED=1 node src/run.js fixtures/recorded-bug.json
 *   node src/run.js --counters <failure.json> one ledger line per model call (default stdout unchanged)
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

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { callEmber, serializeEmberRequest, journalRows, journalSpend, reserveBeforeSpawn, releaseReservation, WORST_CASE_PER_CANDIDATE, BATCH_CALL_RESERVE_USD, CAP_USD, REPO_FILE_READ_CAP_BYTES, readRepoFile } from './harness.mjs';
import { reproductionPrompt, sourcePromptBlock, candidatePrompt, followupPrompt, verifyPrompt } from './prompts.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

const SWARM_N = 6;
const MIN_PROPERTIES = 5;
const MAX_CANDIDATE_TURNS = 2;

async function main() {
  if (process.argv[2] === '--recorded-request-hashes') return replayRequestHashes(process.argv[3]);
  const counters = process.argv.includes('--counters');
  const inputPath = process.argv.slice(2).filter((a) => a !== '--counters')[0];
  if (!inputPath || !fs.existsSync(inputPath)) {
    console.error('usage: node src/run.js [--counters] <failure.json>');
    process.exit(2);
  }
  function emitCounter(stage, attempt) {
    const row = attempt.row;
    console.log('counter ' + JSON.stringify({
      stage,
      task: row.task,
      model: row.model,
      status: attempt.status,
      httpStatus: attempt.httpStatus,
      errorClass: attempt.errorClass,
      tokensIn: row.tokensIn ?? null,
      tokensOut: row.tokensOut ?? null,
      costUsd: row.costUsd,
      total: attempt.total,
      cap: attempt.cap,
    }));
  }
  const failure = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
  const runId = crypto.randomBytes(16).toString('hex');
  const trace = {
    startedUtc: new Date().toISOString(),
    runId,
    input: failure,
    stages: [],
    honestFailure: false,
    spend: { capUsd: CAP_USD },
  };

  let itemReservation = null;
  try {
    if (process.env.FLEET_PROOF_BATCH_STOP_USD !== undefined) {
      itemReservation = reserveBeforeSpawn({ id: `item-${runId}`, stage: 'item', count: 2 * (2 + SWARM_N * MAX_CANDIDATE_TURNS), worstCasePerCall: BATCH_CALL_RESERVE_USD, runId });
    }
    // ---- Stage 1: Reproduce -----------------------------------------------------------
    const s1 = await stage('1 reproduce', async () => {
      const r = await callEmber({
        task: 'reproduce',
        prompt: reproductionPrompt(failure),
        fixture: JSON.stringify(failure.fixture?.spec ?? {
          deps: failure.deps ?? [],
          command: failure.command ?? 'node tests/fail.js',
          expect: failure.expectedError ?? 'Error',
        }, null, 2),
        runId,
        onAttempt: counters ? (attempt) => emitCounter('1 reproduce', attempt) : null,
      });
      const spec = JSON.parse(r.text);
      // D2 (RULINGS 2026-11-24T23:10:14Z): the spec's `deps` were collected and never
      // installed, so a stage whose command needed a package failed with module-not-found
      // and the harness read that as "did not reproduce". Two dependency kinds travel here:
      // npm names, and — for the S1 bug, which is a Python test — an interpreter + packages.
      const install = installDeps(spec, failure);
      if (!install.ok) throw new Error(`DEPS_NOT_INSTALLED: ${install.reason}`);
      const run = runCommand(spec.command, specCwd(spec, failure));
      const reproduced = run.output.includes(spec.expect);
      if (!reproduced) throw new Error(`REPRODUCE_FAILED: expected "${spec.expect}" in output, got: ${run.output.slice(0, 300)}`);
      return { spec, run: run.output.slice(0, 500), reproduced };
    }, trace);

    // ---- Stage 2: Shrink ---------------------------------------------------------------
    const s2 = await stage('2 shrink', async () => {
      let current = failure.input ?? failure.code ?? '';
      let steps = 0;
      let unreadable = null;
      const original = current;
      // Deterministic delta-shrink on lines, then chars: each shrink must still fail.
      for (const line of String(original).split('\n')) {
        if (steps >= 20) break;
        const candidate = current.replace(line, '').trim();
        if (!candidate) break;
        const probe = runProbe(candidate, failure, specOf(s1), { forShrink: true });
        if (probe.unreadable) { unreadable = probe.output; break; }
        if (probe.stillFails) { current = candidate; steps++; }
      }
      if (current === original) {
        // line shrink found nothing; try dropping trailing halves of long lines
        for (const line of String(original).split('\n')) {
          if (line.length > 40) {
            const candidate = current.replace(line, line.slice(0, Math.ceil(line.length / 2)));
            const probe = runProbe(candidate, failure, specOf(s1), { forShrink: true });
            if (probe.stillFails) { current = candidate; break; }
          }
        }
      }
      return {
        original: String(original).slice(0, 400),
        shrunk: String(current).slice(0, 400),
        steps,
        // D4: a non-null `unreadable` means stage 2's "shrunk" is the original, and any step
        // count is void. A reader must not treat this field as a real reduction.
        unreadable,
        shrinkTrustworthy: unreadable === null,
      };
    }, trace);

    // ---- Stage 3: Candidate swarm (six spawned subagents, one bounded task each) --------
    const s3 = await stage('3 swarm', async () => {
      // Plan rev 4 (a): reserve worst-case BEFORE the spawn — journal + reservations + this
      // reservation must stay under the stop, or the spawn refuses before any call exists.
      // Worst case per call is priced from the call's own max-token limit (b).
      // WORST_CASE_PER_CANDIDATE is THE one reservation figure (S1 cut G2) — imported
      // from the harness; the tests and the runbook quote the same constant.
      const worstCasePerCall = WORST_CASE_PER_CANDIDATE;
      const reservation = itemReservation ? null : reserveBeforeSpawn({
        id: 'swarm-1', stage: 'swarm', count: SWARM_N * MAX_CANDIDATE_TURNS,
        worstCasePerCall: worstCasePerCall, runId,
      });
      try {
        return await swarmBody(s3Input());
      } finally {
        if (reservation) releaseReservation(reservation.id);
      }
      async function swarmBody() {
      // RULINGS 2026-11-26T22:20:02Z item 2(b): the prompt carries the answerFile's path AND
      // its current source, so hunks are written against the real file's real line numbers
      // instead of model memory (run 2's six patches hunked at upstream lines of a file the
      // judge had never been given).
      const answerFile = failure.answerFile || null;
      let sourceBlock = '';
      // Tool reads use the root that supplied the answer file. A file that
      // exists only in this runner is refused when the answer came from the clone.
      let sourceRoot = ROOT;
      if (answerFile) {
        const cloneEnv = process.env.FLEET_PROOF_S1_CLONE || '';
        const cloneRoot = fs.existsSync(cloneEnv)
          ? path.resolve(cloneEnv)
          : path.resolve(ROOT, '..', 'fleet-proof-requests');
        const inRunner = path.join(ROOT, answerFile);
        const inClone = path.join(cloneRoot, answerFile);
        const from = fs.existsSync(inRunner) ? inRunner : inClone;
        if (fs.existsSync(from)) {
          sourceRoot = from === inRunner ? ROOT : cloneRoot;
          const src = fs.readFileSync(from, 'utf8');
          sourceBlock = sourcePromptBlock(answerFile, src);
        }
      }
      if (!sourceBlock) {
        const demoPath = path.join(ROOT, 'fixtures', 'fail.js');
        if (fs.existsSync(demoPath)) sourceBlock = sourcePromptBlock('fixtures/fail.js', fs.readFileSync(demoPath, 'utf8'));
      }
      const results = await Promise.all(
        Array.from({ length: SWARM_N }, (_, i) => oneCandidate(i).catch((e) => ({ n: i + 1, ok: false, error: String(e.message).slice(0, 200) }))),
      );
      async function oneCandidate(i) {
        const basePrompt = candidatePrompt(failure, s2, sourceBlock, i + 1, SWARM_N, REPO_FILE_READ_CAP_BYTES);
        let prompt = basePrompt;
        let last = null;
        let servedRel = null;
        for (let turn = 1; turn <= MAX_CANDIDATE_TURNS; turn++) {
          last = await callEmber({
            task: turn === 1 ? `candidate-${i + 1}` : `candidate-${i + 1}-turn-${turn}`,
            prompt,
            fixture: candidateFixture(failure, i + 1, turn),
            runId,
            onAttempt: counters ? (attempt) => emitCounter('3 swarm', attempt) : null,
          });
          const rel = parseReadRequest(last.text);
          if (!rel) return { n: i + 1, ...last, served: servedRel };
          if (turn === MAX_CANDIDATE_TURNS) {
            return { n: i + 1, ...last, ok: false, served: servedRel, error: 'CANDIDATE_TURN_CAP: a third turn is refused' };
          }
          const served = readRepoFile({ root: sourceRoot, requestPath: rel, maxBytes: REPO_FILE_READ_CAP_BYTES });
          if (!served.ok) {
            return { n: i + 1, ...last, ok: false, served: servedRel, error: `CANDIDATE_READ_REFUSED: ${served.reason}` };
          }
          servedRel = rel;
          prompt = followupPrompt(basePrompt, rel, served.bytes, served.text);
        }
        return { n: i + 1, ...last, ok: false, served: servedRel, error: 'CANDIDATE_TURN_CAP: a third turn is refused' };
      }
      const kept = results.filter((r) => r.ok && parsePatch(r.text));
      return {
        spawned: SWARM_N,
        kept: kept.length,
        candidates: results.map((r) => {
          let patch = null;
          try { patch = JSON.parse(r.text).patch ?? null; } catch { patch = null; }
          return { n: r.n, ok: r.ok, patch, served: r.served ?? null, costUsd: r.row?.costUsd ?? 0, error: r.error };
        }),
      };
      }
    }, trace);

    // ---- Stage 4: Verify (independent suite; must fail on the original first) -----------
    const s4 = await stage('4 verify', async () => {
      const gen = await callEmber({
        task: 'verify-suite-generate',
        prompt: verifyPrompt(failure, MIN_PROPERTIES),
        fixture: JSON.stringify({ properties: failure.fixture?.properties ?? [
          'the failing branch is entered exactly once',
          'the error message names the fault',
          'the success path returns before the error path runs',
          'no state mutates after the throw',
          'the fix does not change the public signature',
        ] }),
        runId,
        onAttempt: counters ? (attempt) => emitCounter('4 verify', attempt) : null,
      });
      const properties = JSON.parse(gen.text).properties.slice(0, MIN_PROPERTIES);

      // RULINGS 2026-11-26T22:36:57Z item 1: for an answerFile record the verify probe aims
      // at a clean copy that carries the real source and the real test, and it reads the
      // probe's exit code. Built BEFORE the baseline; a missing source aborts the run here
      // (fail closed) instead of judging. Records without answerFile keep the demo flow.
      const verifySpec = s1ProbeSpec(failure);
      let baseline, baseCopy;
      if (verifySpec) {
        baseCopy = cleanProbeCopy(verifySpec);
        baseline = runRecordProbe(verifySpec.command, baseCopy, verifySpec);
        fs.rmSync(baseCopy, { recursive: true, force: true });
      } else {
        // recorded demo flow: unchanged from D5
        baseline = runProbe(failure.input ?? failure.code ?? '', failure, specOf(s1));
      }

      // The suite must FAIL on the original (pre-fix) code — a verifier that cannot fail
      // first is not a verifier. RULINGS 2026-11-26T22:36:57Z item 1(e): the UNPATCHED copy
      // is probed with the same instrument that will judge candidates; if it does not fail,
      // the run stops and posts.
      if (!baseline.stillFails) {
        const det = verifySpec ? `exit ${baseline.exit}, anyRan ${baseline.anyRan}, sawExpect ${baseline.sawExpect}` : 'demo probe';
        throw new Error(`VERIFIER_NOT_DISCRIMINATING: the unpatched copy did not fail under the record probe (${det})`);
      }

      // Every kept candidate's patch is APPLIED to a scratch copy of the target, and the
      // same probe that proved the bug is re-run against the patched tree. A candidate
      // passes only if the probe stops failing. A fixture boolean cannot decide this:
      // D5 (RULINGS 2026-11-24T23:10:14Z) recorded that the old expression judged the
      // fixture and never touched a file.
      const keptCandidates = (s3.candidates ?? []).filter((c) => c.ok);
      const judged = keptCandidates.map((c) => {
        const verdict = judgeCandidate(c, failure, verifySpec ?? specOf(s1));
        return { n: c.n, passed: verdict.passed, ...verdict };
      });
      const survivors = failure.fixture?.honestFailure ? [] : judged.filter((j) => j.passed);
      return { properties, baselineFailedFirst: baseline.stillFails, judged, survivors };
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
    const stamp = traceStamp();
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
    const stamp = traceStamp();
    fs.writeFileSync(path.join(outDir, `trace-${stamp}.json`), JSON.stringify(trace, null, 2) + '\n');
    console.error('ABORTED:', trace.error);
    console.error(`spend so far: $${journalSpend().toFixed(4)} of $${CAP_USD}`);
    process.exitCode = 1;
  } finally {
    if (itemReservation) releaseReservation(itemReservation.id);
  }
}

async function replayRequestHashes(inputPath) {
  if (process.env.FLEET_PROOF_RECORDED !== '1' || process.env.FLEET_PROOF_LIVE === '1') throw new Error('recorded mode required');
  if (!inputPath || process.argv.length !== 4) throw new Error('request replay file required');
  const runs = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
  if (!Array.isArray(runs)) throw new Error('invalid request replay');
  let verified = 0;
  for (const run of runs) {
    if (!/^[a-f0-9]{32}$/.test(run.runId) || !Array.isArray(run.requests)) throw new Error('invalid replay run');
    for (const request of run.requests) {
      const body = request.body;
      if (!body || typeof body.input !== 'string' || !Number.isInteger(body.max_output_tokens) || typeof request.task !== 'string') throw new Error('invalid replay request');
      const serialized = serializeEmberRequest(body.input, body.max_output_tokens);
      if (serialized !== JSON.stringify(body) || crypto.createHash('sha256').update(serialized).digest('hex') !== request.requestSha256) throw new Error('replay body mismatch');
      const result = await callEmber({ task: request.task, prompt: body.input, fixture: '', maxTokensOut: body.max_output_tokens, runId: run.runId, fetchImpl: () => { throw new Error('network forbidden'); } });
      if (!result.recorded || result.row.costUsd !== 0 || result.row.requestSha256 !== request.requestSha256) throw new Error('recorded hash mismatch');
      verified++;
    }
  }
  console.log(JSON.stringify({ mode: 'recorded', verified, spendUsd: 0 }));
}

function traceStamp() {
  return `${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomBytes(4).toString('hex')}`;
}
function specOf(s1) { return s1?.spec ?? {}; }
function s3Input() { return {}; }

const DEMO_TARGET = path.join('fixtures', 'fail.js');

/**
 * s1ProbeSpec — the verify probe's spec for a record that names answerFile (S1): the
 * failure's real command and expect, aimed at a clean copy that carries the source tree and
 * the tests, so the relative test path resolves (RULINGS 2026-11-26T22:36:57Z item 1(d)).
 * The venv has its own INSTALLED requests (measured: site-packages/requests wins without
 * PYTHONPATH), so the copy's src is prepended or the probes would judge the installed copy,
 * not the patched one. A record whose answerFile source is missing on disk throws — the run
 * stops and posts (the desk's stop-and-post condition), never judges. Records without
 * answerFile keep the recorded demo flow unchanged (D3/D4/D5, recorded-bug).
 */
function s1ProbeSpec(failure) {
  if (!failure.answerFile) return null;
  const cloneRoot = fs.existsSync(process.env.FLEET_PROOF_S1_CLONE || '')
    ? path.resolve(process.env.FLEET_PROOF_S1_CLONE)
    : path.resolve(ROOT, '..', 'fleet-proof-requests');
  if (!fs.existsSync(path.join(cloneRoot, failure.answerFile))) {
    throw new Error(`S1_SOURCE_NOT_ON_DISK: ${failure.answerFile} not found under ${cloneRoot} — run stops and posts`);
  }
  const base = specCwd({}, failure);
  const spec = {
    command: String(failure.command || ''),
    expect: failure.expectedError,
    cwd: failure.cwd,
  };
  // The relative test path must resolve inside the clean copy: run the command with
  // cwd = copy. The absolute venv path in the command keeps working (the interpreter is
  // shared, not patched); PYTHONPATH puts the copy's src first so `import requests` reads
  // the PATCHED module.
  if (base !== ROOT && base !== '/' && spec.command.includes(base)) {
    spec.command = spec.command.split(base).join('$PROBE_ROOT');
  }
  spec.pythonPath = path.join('$PROBE_ROOT', 'src');
  spec.answerFile = failure.answerFile;
  spec.cloneRoot = cloneRoot;
  return spec;
}

/**
 * cleanProbeCopy — a scratch copy carrying the source tree, the tests and the config files,
 * so the record's own command runs with its relative test path resolving inside the copy.
 */
function cleanProbeCopy(spec) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-probe-'));
  for (const sub of ['src', 'tests', 'pytest.ini', 'setup.cfg', 'pyproject.toml']) {
    const from = path.join(spec.cloneRoot, sub);
    if (fs.existsSync(from)) fs.cpSync(from, path.join(dir, sub), { recursive: true });
  }
  return dir;
}

/**
 * runRecordProbe — run a command in a probe copy and return the verdict on the EXIT CODE
 * and the run, not on a quoted string alone: stillFails = NOT (exit 0 AND at least one
 * test ran); any other exit, 4 and 5 included, fails. The expect string stays as a
 * reported second signal — a quotation can drift one character and invert a verdict
 * (RULINGS 2026-11-26T22:36:57Z item 1(d)).
 */
function runRecordProbe(cmd, cwd, spec) {
  const env = { ...process.env };
  if (spec?.pythonPath) env.PYTHONPATH = spec.pythonPath.replace('$PROBE_ROOT', cwd);
  const r = spawnSync(String(cmd).replace(/\$PROBE_ROOT/g, cwd), { shell: true, cwd, encoding: 'utf8', env });
  const output = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  const noTestsRan = /no tests ran/i.test(output);
  const exit = r.status ?? 1;
  return {
    exit,
    sawExpect: output.includes(spec?.expect ?? ''),
    anyRan: !noTestsRan,
    stillFails: !(exit === 0 && !noTestsRan),
    output: output.slice(0, 400),
  };
}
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
/**
 * installDeps — make the spec's declared dependencies present before the stage runs.
 *
 * D2: `deps` travelled in the spec and nothing installed them. This handles the two kinds
 * the two contest bugs need:
 *   - `deps`: npm package names → `npm install --no-audit --no-fund <names>` in the stage cwd
 *   - `pythonDeps` + optional `interpreter`: a Python interpreter and packages, which npm
 *     names cannot express. S1's bug is `python -m pytest`, so without this field the
 *     record cannot state its own requirement at all.
 *
 * Returns { ok, reason, ran[] }. An empty dependency set is `ok` with nothing run, so the
 * recorded fixture (deps: []) is unchanged.
 */
function installDeps(spec, failure) {
  const ran = [];
  const cwd = specCwd(spec, failure);
  const npmDeps = Array.isArray(spec.deps) ? spec.deps.filter((d) => typeof d === 'string' && d.trim()) : [];
  if (npmDeps.length) {
    const r = spawnSync('npm', ['install', '--no-audit', '--no-fund', ...npmDeps], { cwd, encoding: 'utf8', timeout: 300000 });
    ran.push({ kind: 'npm', argv: npmDeps, status: r.status });
    if (r.status !== 0) return { ok: false, reason: `npm install failed: ${String(r.stderr).slice(0, 200)}`, ran };
  }
  const pyDeps = Array.isArray(spec.pythonDeps) ? spec.pythonDeps.filter((d) => typeof d === 'string' && d.trim()) : [];
  if (spec.interpreter || pyDeps.length) {
    const py = spec.interpreter || 'python3';
    if (pyDeps.length) {
      const r = spawnSync(py, ['-m', 'pip', 'install', '--quiet', ...pyDeps], { cwd, encoding: 'utf8', timeout: 300000 });
      ran.push({ kind: 'python', interpreter: py, argv: pyDeps, status: r.status });
      if (r.status !== 0) return { ok: false, reason: `pip install failed with ${py}: ${String(r.stderr).slice(0, 200)}`, ran };
    } else {
      const r = spawnSync(py, ['--version'], { cwd, encoding: 'utf8', timeout: 30000 });
      ran.push({ kind: 'python-check', interpreter: py, status: r.status });
      if (r.status !== 0) return { ok: false, reason: `interpreter ${py} is not runnable: ${String(r.stderr).slice(0, 120)}`, ran };
    }
  }
  return { ok: true, reason: 'deps satisfied', ran };
}

function specCwd(spec, failure = null) {
  // D3 (RULINGS 2026-11-24T23:10:14Z): the failure RECORD's own top-level cwd used to be
  // ignored, so a record naming a directory ran somewhere else — proven live at 23:0xZ
  // (record said /tmp/s1-xcheck/EXPECTED-HERE, the harness ran pwd in fleet-proof-requests).
  // Order: the agent's spec cwd, then the record's cwd, then the env override, then the
  // requests clone. A hardcoded home path that happens to exist is the last resort only.
  const named = spec?.cwd ?? spec?.CWD ?? failure?.cwd ?? failure?.CWD;
  if (named === 'REPO') return ROOT;
  if (named) return named;
  return process.env.FLEET_PROOF_SPEC_CWD || path.join(os.homedir(), 'src', 'fleet-proof-requests');
}
function runCommand(cmd, cwd) {
  const r = spawnSync(cmd, { shell: true, cwd: cwd || specCwd(), encoding: 'utf8' });
  return { output: `${r.stdout ?? ''}${r.stderr ?? ''}`, status: r.status };
}
function runProbe(input, failure, spec, opts = {}) {
  // D4: `forShrink` marks a probe whose answer will be read as "this shrink still fails".
  // Only that reading requires the command to have actually seen the candidate.
  const forShrink = opts.forShrink === true;
  // Deterministic probe: the shrunk input is re-run against the failure's own command,
  // in the record's own cwd (S1 cut G1 — never the repo root).
  const tmp = path.join(ROOT, '.probe.tmp');
  fs.writeFileSync(tmp, String(input));
  // D4 (RULINGS 2026-11-24T23:10:14Z): the probe wrote the candidate to .probe.tmp and
  // substituted it ONLY if the command contained the literal $INPUT. Nothing required one,
  // so a command that reads nothing "kept failing" on every candidate and the shrinker
  // reported reductions it had not made — measured 4 lines to 1 in 3 steps on
  // `node -e "console.log('FAILS-ALWAYS')"`. A probe that cannot read the candidate cannot
  // shrink it, so that is now an explicit refusal rather than a silent success.
  const rawCmd = spec.command ?? failure.command ?? 'node tests/fail.js';
  // A shrink asked of a command that cannot read the candidate is NOT a run-stopping error:
  // the rest of the pipeline is still meaningful, and stage 2's own result is what is void.
  // Aborting here killed the recorded fixture's whole run (its command reads no stdin), which
  // is the fixture's business, not the pipeline's. So the shrink returns a marked verdict and
  // the trace carries the reason where a reader will see it.
  if (forShrink && !/\$INPUT/.test(rawCmd) && !/\bstdin\b/i.test(rawCmd)) {
    return {
      stillFails: false,
      unreadable: true,
      output: 'SHRINK_INPUT_UNREADABLE: the probe command names neither $INPUT nor stdin, so no shrink step can be trusted',
    };
  }
  const cmd = rawCmd.replace(/\$INPUT/g, tmp);
  const r = spawnSync(cmd, { shell: true, cwd: specCwd(spec, failure), encoding: 'utf8', input: String(input) });
  fs.rmSync(tmp, { force: true });
  const output = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  return { stillFails: output.includes(spec.expect ?? failure.expectedError ?? 'Error'), output: output.slice(0, 300) };
}
function parsePatch(text) {
  try { return JSON.parse(text).patch ? true : false; } catch { return false; }
}

function parseReadRequest(text) {
  try {
    const obj = JSON.parse(text);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    if (typeof obj.patch === 'string' && obj.patch.length > 0) return null;
    if (typeof obj.read !== 'string' || obj.read.length === 0 || obj.read.trim() !== obj.read) return null;
    return obj.read;
  } catch {
    return null;
  }
}

function candidateFixture(failure, index, turn) {
  const fx = failure.fixture ?? {};
  const patch = fx.patch ?? `- original\n+ fixed (candidate ${index})`;
  if (turn === 1 && typeof fx.toolRead === 'string') return JSON.stringify({ read: fx.toolRead });
  if (turn >= 2 && typeof fx.secondRead === 'string') return JSON.stringify({ read: fx.secondRead });
  return JSON.stringify({ patch });
}

/**
 * judgeCandidate — apply one candidate's patch to a scratch copy and re-probe it.
 *
 * D5: the previous judge read `failure.fixture.candidatesFail` and never applied anything.
 * This writes the pre-fix bytes of the failure's target to a temp dir, applies the unified
 * diff, and runs the failure's own probe command there. `passed` is true only when the
 * probe NO LONGER reports the failure. A candidate whose patch does not apply is recorded
 * as `passed: false` with the reason, never silently dropped.
 *
 * The target is the record's `answerFile` when present (S1 sets it to the bug's module),
 * else `fixtures/fail.js` for the recorded demo.
 */
function judgeCandidate(candidate, failure, spec) {
  const patch = typeof candidate.patch === 'string' ? candidate.patch : '';
  // RULINGS 2026-11-26T22:20:02Z item 2(a): the record's answerFile is the target. Records
  // without one keep the recorded demo flow (fixtures/fail.js).
  const isDemo = !failure.answerFile;
  const target = isDemo ? DEMO_TARGET : failure.answerFile;
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-cand-'));
  try {
    const srcPath = isDemo ? path.join(ROOT, target) : (fs.existsSync(path.join(ROOT, target)) ? path.join(ROOT, target) : path.join(spec.cloneRoot, target));
    if (!fs.existsSync(srcPath)) {
      return { passed: false, reason: `no target at ${target}` };
    }
    const destPath = isDemo ? path.join(scratch, path.basename(target)) : (fs.existsSync(srcPath) && srcPath.startsWith(ROOT) ? path.join(scratch, target) : path.join(scratch, target));
    if (!isDemo) fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.copyFileSync(srcPath, destPath);
    const patchPath = path.join(scratch, 'candidate.patch');
    // A candidate returns a bare `- old` / `+ new` pair — no file header and no `@@` hunk
    // header, which is what a model naturally emits and what GNU patch refuses ("I can't seem
    // to find a patch in there anywhere"). Two routes, tried in order:
    //   1. a real unified diff (it has `@@`): hand it to patch(1)
    //   2. a bare pair: apply it directly as a literal find/replace on the target's text,
    //      which is unambiguous when the `-` line occurs exactly once.
    // A `-` line that occurs zero or several times is a refusal with the count, never a guess.
    const isUnified = /^@@ /m.test(patch);
    if (isUnified) {
      const hasHeader = /^(--- |\+\+\+ )/m.test(patch);
      const body = hasHeader
        ? patch
        : `--- a/${isDemo ? path.basename(target) : target}\n+++ b/${isDemo ? path.basename(target) : target}\n${patch}`;
      fs.writeFileSync(patchPath, body.endsWith('\n') ? body : body + '\n');
      const applied = spawnSync('patch', ['-p1', '--batch', '-i', patchPath, destPath], { encoding: 'utf8' });
      if (applied.status !== 0) {
        return { passed: false, reason: `patch did not apply: ${String(applied.stderr || applied.stdout).slice(0, 160)}` };
      }
    } else {
      const result = applyBarePair(destPath, patch);
      if (!result.ok) return { passed: false, reason: `patch did not apply: ${result.reason}` };
    }
    if (isDemo) {
      // recorded demo flow: unchanged from D5 — probe the single patched file in its scratch dir
      const probe = runProbe(failure.input ?? failure.code ?? '', failure, { ...spec, cwd: scratch, command: patchTargetCommand(spec.command, destPath) });
      return { passed: !probe.stillFails, reason: probe.stillFails ? 'probe still fails after the patch' : 'probe stopped failing' };
    }
    // real-bug record: re-run the failure's probe command in a clean copy that carries the
    // tests (RULINGS 2026-11-26T22:36:57Z item 1(d)); the verdict reads the exit code,
    // never a quoted string alone.
    const probeDir = cleanProbeCopy(spec);
    fs.mkdirSync(path.dirname(path.join(probeDir, target)), { recursive: true });
    fs.copyFileSync(destPath, path.join(probeDir, target));
    const probe = runRecordProbe(spec.command, probeDir, spec);
    const passed = !probe.stillFails;
    return {
      passed,
      reason: passed ? 'probe stopped failing (exit 0, tests ran)' : `probe still fails (exit ${probe.exit}${probe.sawExpect ? ', expect string present' : ''})`,
      probe: { exit: probe.exit, sawExpect: probe.sawExpect, anyRan: probe.anyRan },
    };
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

/**
 * patchTargetCommand — point the demo fixture's command at the patched scratch copy.
 *
 * The recorded fixture's command is `node fixtures/fail.js`; in the scratch dir the copy is
 * `fail.js`. Rather than guess, substitute any occurrence of the target's path with the
 * scratch basename. A command that names no file is left alone and judged by its own cwd,
 * which the demo branch already set to the scratch dir.
 */
function patchTargetCommand(command, destPath) {
  const base = path.basename(destPath);
  return String(command || '').replace(/(?:[\w./-]*\/)?fixtures\/fail\.js/g, base);
}

/**
 * applyBarePair — apply a candidate's `- old` / `+ new` pair as a literal replacement.
 *
 * A model asked for a patch naturally returns exactly this, and GNU patch refuses it because
 * a hunk needs a `@@` header. Refusing every such candidate would make stage 4 unable to
 * judge any real answer; guessing would make it dishonest. So: replace only when the `-`
 * text occurs exactly once in the file. Zero means the candidate is describing a file that is
 * not there; two or more means applying it would be a coin toss. Both refuse with the count.
 */
function applyBarePair(destPath, patch) {
  const lines = String(patch).split('\n').filter((l) => l.length > 0);
  const minus = lines.filter((l) => l.startsWith('-')).map((l) => l.slice(1));
  const plus = lines.filter((l) => l.startsWith('+')).map((l) => l.slice(1));
  if (!minus.length) return { ok: false, reason: 'no `-` line to replace' };
  let text = fs.readFileSync(destPath, 'utf8');
  for (let i = 0; i < minus.length; i += 1) {
    const find = minus[i];
    const replace = plus[i] ?? '';
    const occurrences = text.split(find).length - 1;
    if (occurrences === 0) return { ok: false, reason: `the \`-\` line does not occur in the target: ${JSON.stringify(find.slice(0, 70))}` };
    if (occurrences > 1) return { ok: false, reason: `the \`-\` line occurs ${occurrences} times, so a replacement would be a guess: ${JSON.stringify(find.slice(0, 70))}` };
    text = text.replace(find, replace);
  }
  fs.writeFileSync(destPath, text);
  return { ok: true };
}
function renderTraceMd(t) {
  const lines = ['# FLEET-PROOF trace', '', `started: ${t.startedUtc}`, `honest failure: ${t.honestFailure}`, ''];
  for (const s of t.stages) lines.push(`## ${s.id}`, '```json', JSON.stringify(s, null, 1).slice(0, 1200), '```', '');
  lines.push('---', `_spend: $${t.stages.at(-1)?.totalSpendUsd ?? 0} of $${t.spend.capUsd}_`);
  return lines.join('\n');
}

main();
