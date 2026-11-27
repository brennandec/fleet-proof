// build-batch-fixtures v2 — RULINGS 2026-11-27T09:54:08Z item 3(a) to (c), run by @claude-aws3 (UNVERIFIED).
//   (a1) one class-qualified node id per command (FILE::Class::test, or FILE::test for a module-level function);
//   (a2) every file in answerFiles is carried into the fixture (the gate reverts all of them);
//   (a3) a record whose fix commit predates 15585909 (2023-01-21) cannot import tests/__init__.py under
//        urllib3 2.8.0: the command first replaces that one file in the probe COPY with the 15585909 guard
//        (try/except ImportError). The test body stays the commit's own; the clone is never written.
//   (b)  each record names the ONE test that carries its pair: BEFORE (answer files reverted) fails on a real
//        test failure and AFTER (fix commit as committed) passes. A record with no such test is dropped, reported.
// Inputs : records at EMBER_MINED_COMMIT (default 1b4b7bc, results/mined/) plus ./results/mined-rescue/*.json
// Output : fixtures/batch-v2/item-<sha10>.json + MANIFEST.json (fixtures/batch/ is never touched).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const ROOT = process.cwd();
const CLONE = process.env.FLEET_PROOF_S1_CLONE || path.join(os.homedir(), 'src', 'fleet-proof-requests');
const PY = path.join(CLONE, '.venv-s1', 'bin', 'python');
const MINED = process.env.EMBER_MINED_COMMIT || '1b4b7bc';
const OUT = path.join(ROOT, 'fixtures', 'batch-v2');
const GUARD_COMMIT = '15585909';
fs.mkdirSync(OUT, { recursive: true });

const git = (a, cwd = CLONE) => execFileSync('git', a, { cwd, encoding: 'utf8', maxBuffer: 256e6 });

// 15585909 guard, applied inside the probe copy only (macOS and GNU sed both take -i.bak)
// Where the old tests/conftest.py imports trustme (absent from the venv), the copy gets the same httpbin
// wrapper the miner carried (urljoin closure over pytest-httpbin's fixture).
const CONF_LINES = ['import pytest', 'from requests.compat import urljoin', '@pytest.fixture', 'def httpbin(httpbin):',
  '    u = httpbin.url.rstrip(chr(47)) + chr(47)', '    def inner(*suffix):', '        return urljoin(u, chr(47).join(suffix))', '    return inner'];
const SHIM = "sed -i.bak -e 's/^from urllib3.exceptions import SNIMissingWarning$/SNIMissingWarning = None/' -e 's/^warnings.simplefilter.*$/pass/' tests/__init__.py"
  + " && { ! grep -q trustme tests/conftest.py || printf '%s\\n' " + CONF_LINES.map((l) => `'${l}'`).join(' ') + ' > tests/conftest.py; }';

function loadRecords() {
  const recs = [];
  const listed = git(['ls-tree', '--name-only', MINED, 'results/mined/'], ROOT).split('\n').filter((f) => /item-.*\.json$/.test(f));
  for (const f of listed) recs.push({ src: `${MINED}:${f}`, rec: JSON.parse(git(['show', `${MINED}:${f}`], ROOT)) });
  const rd = path.join(ROOT, 'results', 'mined-rescue');
  if (fs.existsSync(rd)) {
    for (const f of fs.readdirSync(rd).filter((x) => /^item-.*\.json$/.test(x)).sort()) {
      recs.push({ src: `results/mined-rescue/${f}`, rec: JSON.parse(fs.readFileSync(path.join(rd, f), 'utf8')) });
    }
  }
  return recs;
}

// the owning class of a test at that commit (pytest needs FILE::Class::test for a method)
function nodeId(sha, testFile, name) {
  let cls = null;
  for (const line of git(['show', `${sha}:${testFile}`]).split('\n')) {
    const cm = /^class\s+(\w+)/.exec(line);
    if (cm) cls = cm[1];
    if (new RegExp(`^(\\s*)def\\s+${name}\\s*\\(`).test(line)) return line.startsWith('def ') ? `${testFile}::${name}` : cls ? `${testFile}::${cls}::${name}` : null;
  }
  return null;
}

const predatesGuard = (sha) => {
  if (sha.startsWith(GUARD_COMMIT)) return false;
  return spawnSync('git', ['merge-base', '--is-ancestor', sha, GUARD_COMMIT], { cwd: CLONE }).status === 0;
};

function tree(sha) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bbf-'));
  execFileSync('tar', ['-xf', '-', '-C', d], { input: execFileSync('git', ['archive', sha], { cwd: CLONE, maxBuffer: 512e6 }), maxBuffer: 256e6 });
  return d;
}
function revert(d, parent, files) {
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true });
    fs.writeFileSync(path.join(d, f), git(['show', `${parent}:${f}`]));
  }
}
function probe(d, command) {
  const r = spawnSync('bash', ['-lc', command], { cwd: d, encoding: 'utf8', timeout: 300000, env: { ...process.env, PYTHONPATH: path.join(d, 'src') } });
  const out = `${r.stdout || ''}${r.stderr || ''}`;
  return { exit: r.status, passed: r.status === 0 && /\d+ passed/.test(out), realFailure: /(\d+) failed/.test(out) || /={5,}\s*FAILURES\s*={5,}/.test(out), noTests: /no tests ran|ERROR collecting|ImportError while loading conftest/.test(out), out };
}

const manifest = [];
const dropped = [];
for (const { src, rec } of loadRecords()) {
  const sha = rec.sha;
  const short = sha.slice(0, 10);
  const files = rec.answerFiles?.length ? rec.answerFiles : [rec.answerFile];
  if (rec.followUpOf) { dropped.push({ sha: short, why: 'test comes from a follow-up commit; not present at the fix commit' }); continue; }
  const shim = predatesGuard(sha);
  let carried = null;
  const tried = [];
  for (const t of rec.tests) {
    const id = nodeId(sha, rec.testFile, t);
    if (!id) { tried.push({ test: t, why: 'test not found at fix commit' }); continue; }
    const command = `${shim ? SHIM + ' && ' : ''}${PY} -m pytest ${id} -q -p no:cacheprovider`;
    let d = tree(sha); revert(d, rec.parent, files); const before = probe(d, command); fs.rmSync(d, { recursive: true, force: true });
    d = tree(sha); const after = probe(d, command); fs.rmSync(d, { recursive: true, force: true });
    const holds = before.exit !== 0 && before.realFailure && !before.noTests && after.passed;
    tried.push({ test: t, node: id, before: before.exit, after: after.exit, holds });
    if (holds && !carried) {
      const m = /={5,}\s*FAILURES\s*={5,}|AssertionError|Error/.exec(before.out);
      carried = { id, test: t, command, expectedError: m ? m[0].slice(0, 60) : 'failed' };
    }
  }
  if (!carried) { dropped.push({ sha: short, tried }); console.log('DROPPED', short, JSON.stringify(tried)); continue; }
  const fixture = {
    name: `mined-${short}`,
    minedSha: sha, minedParent: rec.parent, minedTestSha: rec.testSha, subject: rec.subject,
    minedFrom: src,
    carryingTest: carried.test,
    probeShim: shim ? GUARD_COMMIT : null,
    command: carried.command,
    expectedError: carried.expectedError,
    answerFile: files[0],
    answerFiles: files,
    testFile: rec.testFile,
    input: rec.subject,
    fixture: { patch: null, honestFailure: false },
  };
  fs.writeFileSync(path.join(OUT, `item-${short}.json`), JSON.stringify(fixture, null, 2) + '\n');
  manifest.push({ file: `fixtures/batch-v2/item-${short}.json`, sha, answerFiles: files, carryingTest: carried.test, shim, tried });
  console.log('WROTE', `item-${short}.json`, '|', carried.id, shim ? '(shim 15585909)' : '');
}
fs.writeFileSync(path.join(OUT, 'MANIFEST.json'), JSON.stringify({ minedCommit: MINED, fixtures: manifest, dropped }, null, 2) + '\n');
console.log(`manifest: ${manifest.length} fixtures, ${dropped.length} dropped`);
