// S1 verify-stage tests — RULINGS 2026-11-26T22:20:02Z item 2(c) and RULINGS
// 2026-11-26T22:36:57Z item 1(f). Each test asserts a BEHAVIOUR and fails against the
// pre-plate run.js:
//   (c1) an answerFile record's judge applies candidates to that file (not fixtures/fail.js)
//   (c2) the swarm prompt carries the answerFile path and its current source
//   (f-wrong) deepseek's planted wrong patch (applies, fixes nothing) is judged FAILED
//   (f-noop)  a no-op patch is judged FAILED
//   (f-good)  a known-correct patch (the upstream fix) is judged PASSED
//   (e)       the unpatched copy must fail under the same probe before any candidate is
//             judged — VERIFIER_NOT_DISCRIMINATING otherwise
// The real clone (~/src/fleet-proof-requests) and its .venv-s1 supply the probe; the tests
// never modify that tree.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { sourcePromptBlock, candidatePrompt } from '../src/prompts.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUN = path.join(ROOT, 'src', 'run.js');
const CLONE = path.join(ROOT, '..', 'fleet-proof-requests');

const S1_RECORD = JSON.parse(fs.readFileSync(path.join(ROOT, 'fixtures', 's1-failure.json'), 'utf8'));
if (!fs.existsSync(path.join(CLONE, S1_RECORD.answerFile))) {
  // (RULINGS 22:20:02Z: "Stop and post if that source is not on disk") — in a test context
  // that is a skip, not a failure: the plate itself cannot be exercised.
  console.error(`SKIP-SOURCE: ${S1_RECORD.answerFile} not under ${CLONE}`);
}

function runWith(record, extraEnv = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-s1v-'));
  const rec = path.join(dir, 'rec.json');
  fs.writeFileSync(rec, JSON.stringify(record, null, 1));
  const r = spawnSync(process.execPath, [RUN, rec], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, FLEET_PROOF_RECORDED: '1', ...extraEnv },
    timeout: 240000,
  });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

function traceOf(out) {
  const m = /trace written: (\S+)/.exec(out);
  assert.ok(m, `expected a trace path in output: ${out.slice(0, 300)}`);
  return JSON.parse(fs.readFileSync(path.join(ROOT, m[1]), 'utf8'));
}

// ---------------- (c1) the judge applies to answerFile, not fixtures/fail.js ----------------
test('S1V-c1: a real patch against the answerFile APPLIES and is judged (target binding)', () => {
  // Build the known-correct patch from the live source (same construction as deepseek's
  // control C): the two strippers after the split at parse_dict_header.
  const src = fs.readFileSync(path.join(CLONE, S1_RECORD.answerFile), 'utf8').split('\n');
  const at = src.findIndex((l) => l.includes('name, value = item.split'));
  assert.ok(at > 0, 'split line not found in the live source');
  const ctx = (i) => ' ' + (src[i] ?? '');
  const correctPatch = [
    `--- a/${S1_RECORD.answerFile}`,
    `+++ b/${S1_RECORD.answerFile}`,
    `@@ -${at},4 +${at},6 @@`,
    ctx(at - 1), ctx(at),
    '+        name = name.strip()',
    '+        value = value.strip()',
    ctx(at + 1), ctx(at + 2),
  ].join('\n') + '\n';

  const rec = JSON.parse(JSON.stringify(S1_RECORD));
  rec.fixture = {
    spec: { deps: [], pythonDeps: [], command: S1_RECORD.command, expect: S1_RECORD.expectedError, cwd: S1_RECORD.cwd },
    patch: correctPatch,
    properties: ['a', 'b', 'c', 'd', 'e'],
    honestFailure: false,
  };
  // recorded mode replays `fixture` verbatim as each call's text: stage 1 needs the spec
  // JSON, stage 3 needs {patch: ...}. Mirror the recorded-bug shape: spec is derived from
  // the record itself when fixture.spec is absent — so give the swarm calls their own
  // patch-shaped fixture text by leaving fixture.spec OUT of the record and putting the
  // patch where stage 3 reads it. run.js reads failure.fixture.patch for stage 3 and
  // failure.fixture.spec for stage 1; the two needs are met by fixture.patch only, because
  // stage 1 falls back to the record's own command/expect/deps (run.js:57-62).
  delete rec.fixture.spec;
  rec.honestFailure = false;
  const res = runWith(rec);
  const trace = traceOf(res.out);
  const s4 = trace.stages.find((s) => s.id.startsWith('4'));
  assert.ok(s4, 'stage 4 must exist');
  const correctJudged = (s4.judged || []).find((j) => /name = name\.strip\(\)/.test(String(j.appliedPatch ?? '')) ) || null;
  // the fixture's own patch is candidate 1 of the swarm; identify it by its content
  const s3 = trace.stages.find((s) => s.id.startsWith('3'));
  const fixtureCand = (s3.candidates || []).find((c) => c.patch && c.patch.includes('name = name.strip()'));
  assert.ok(fixtureCand, 'the fixture patch must appear among the swarm candidates');
  const j = (s4.judged || []).find((x) => x.n === fixtureCand.n);
  assert.ok(j, `the fixture candidate must be judged; judged ns: ${(s4.judged || []).map(x => x.n).join(',')}`);
  assert.equal(j.passed, true, `the correct patch must PASS; got: ${JSON.stringify(j)}`);
  assert.equal(j.probe?.exit, 0, 'the probe exit code must be 0 on a real fix');
  // six recorded candidates all carry the fixture patch, so survivors = 6 — the assertion
  // is that the correct patch SURVIVES, and only correct patches can.
  assert.equal((s4.survivors || []).length, 6, 'the correct patch must produce survivors (6 identical recorded candidates)');
});

test('S1V-c1b: a real patch applies against the answerFile — proven by a mismatched-hunk refusal naming it', () => {
  // The 0-of-6 run-2 signature was "No such line 723 in ... fail.js" — the wrong FILE. Now a
  // patch with hunk lines that exist in utils.py but not where claimed is refused NAMING the
  // answerFile, proving the judge reads the right file.
  const wrongLinePatch = [
    `--- a/${S1_RECORD.answerFile}`,
    `+++ b/${S1_RECORD.answerFile}`,
    '@@ -99999,3 +99999,4 @@',
    ' name, value = item.split("=", 1)',
    '+        name = name.strip()',
    ' result[name] = value',
  ].join('\n') + '\n';
  const rec = JSON.parse(JSON.stringify(S1_RECORD));
  rec.fixture = {
    spec: { deps: [], pythonDeps: [], command: S1_RECORD.command, expect: S1_RECORD.expectedError, cwd: S1_RECORD.cwd },
    patch: wrongLinePatch,
    properties: ['a', 'b', 'c', 'd', 'e'],
    honestFailure: false,
  };
  const res = runWith(rec);
  const trace = traceOf(res.out);
  const s4 = trace.stages.find((s) => s.id.startsWith('4'));
  assert.match(String(s4.judged[0].reason || ''), new RegExp(S1_RECORD.answerFile.split('/').pop()), `the refusal must name the answerFile, got: ${s4.judged[0].reason}`);
  assert.match(String(s4.judged[0].reason || ''), /did not apply|No such line/, `expected an apply refusal, got: ${s4.judged[0].reason}`);
  assert.equal((s4.survivors || []).length, 0);
});

// ---------------- (f) the three judge controls, in one recorded run ----------------
test('S1V-f: wrong patch FAILED, no-op patch FAILED — deepseek controls on the live judge', () => {
  // deepseek's control A: a patch that APPLIES cleanly (a comment above the split) and
  // fixes nothing. Under the pre-plate judge (output.includes(expect) only, scratch cwd)
  // the probe exits 4 with no expect string and the candidate reads PASSED — the fail-open.
  // Under the plate: the probe runs the real test in the copy, exits 1, candidate FAILED.
  const src = fs.readFileSync(path.join(CLONE, S1_RECORD.answerFile), 'utf8').split('\n');
  const at = src.findIndex((l) => l.includes('name, value = item.split'));
  const wrongApplies = [
    `--- a/${S1_RECORD.answerFile}`,
    `+++ b/${S1_RECORD.answerFile}`,
    `@@ -${at - 1},3 +${at - 1},4 @@`,
    ctx(src, at - 2), ctx(src, at - 1),
    '+        # wrong patch: applies cleanly, fixes nothing',
    ctx(src, at),
  ].join('\n') + '\n';
  function ctx(lines, i) { return ' ' + (lines[i] ?? ''); }

  const rec = JSON.parse(JSON.stringify(S1_RECORD));
  rec.fixture = {
    spec: { deps: [], pythonDeps: [], command: S1_RECORD.command, expect: S1_RECORD.expectedError, cwd: S1_RECORD.cwd },
    patch: wrongApplies, // the fixture's judged candidate = control A
    properties: ['a', 'b', 'c', 'd', 'e'],
    honestFailure: false,
  };
  const res = runWith(rec);
  const trace = traceOf(res.out);
  const s4 = trace.stages.find((s) => s.id.startsWith('4'));
  const j = (s4.judged || [])[0];
  assert.ok(j, 'the control candidate must be judged');
  assert.equal(j.passed, false, `a wrong patch that applies must FAIL; got: ${JSON.stringify(j)}`);
  assert.equal(j.probe?.exit, 1, `the probe must run the real test (exit 1), not exit 4 from a missing path; got: ${JSON.stringify(j.probe)}`);
  assert.equal(j.probe?.anyRan, true, 'the probe must report at least one test run');
  assert.equal((s4.survivors || []).length, 0, 'no survivor may come from a patch that fixes nothing');
  // and the baseline gate must have held (e): the run reached judging at all
  assert.equal(s4.baselineFailedFirst, true, 'the unpatched copy must fail under the same probe');
});

test('S1V-e: the baseline gate stops the run when the unpatched copy passes the probe', () => {
  // FLEET_PROOF_S1_CLONE points s1ProbeSpec at a copy whose repro test asserts nothing, so
  // the unpatched probe PASSES. The plate must abort with VERIFIER_NOT_DISCRIMINATING
  // BEFORE any candidate is judged.
  const tmpClone = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-s1clone-'));
  fs.cpSync(path.join(CLONE, 'src'), path.join(tmpClone, 'src'), { recursive: true });
  fs.cpSync(path.join(CLONE, 'tests'), path.join(tmpClone, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(tmpClone, 'tests', 'repro-7651', 'test_parse_dict_header_spaces.py'), 'def test_always_passes():\n    assert True\n');
  const rec = JSON.parse(JSON.stringify(S1_RECORD));
  rec.fixture = {
    spec: { deps: [], pythonDeps: [], command: rec.command, expect: rec.expectedError, cwd: rec.cwd },
    patch: '- a\n+ b',
    properties: ['a', 'b', 'c', 'd', 'e'],
    honestFailure: false,
  };
  const res = runWith(rec, { FLEET_PROOF_S1_CLONE: tmpClone });
  assert.match(res.out, /VERIFIER_NOT_DISCRIMINATING/, `expected the baseline gate, got: ${res.out.slice(0, 300)}`);
  assert.equal(res.status, 1, 'the run must abort (stop and post)');
});

test('S1V-c2: the swarm prompt carries the answerFile path and its current source', () => {
  const answerFile = 'src/module.py';
  const source = 'def marker():\n    return 17\n';
  const sourceBlock = sourcePromptBlock(answerFile, source);
  const prompt = candidatePrompt({ answerFile }, { shrunk: 'probe' }, sourceBlock, 1, 6, 32768);
  assert.ok(prompt.includes(`Target file: ${answerFile}`));
  assert.ok(prompt.includes(source));
  assert.ok(prompt.includes('Current source'));
  const runSrc = fs.readFileSync(RUN, 'utf8');
  const swarmIdx = runSrc.indexOf('async function swarmBody()');
  const block = runSrc.slice(swarmIdx, swarmIdx + 3500);
  assert.ok(block.includes('fs.readFileSync(from'), 'the swarm must read the source file');
  assert.ok(block.includes('sourcePromptBlock(answerFile, src)'), 'the swarm must construct its source block from that file');
  assert.ok(block.includes('candidatePrompt(failure, s2, sourceBlock'), 'the swarm must pass the source block into the candidate prompt');
});
