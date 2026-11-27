// mine-requests-items — RULINGS 2026-11-26T23:29:08Z item 2 (@glm2).
// Mine psf/requests history in the S1 clone for single-file fixes under src/requests
// whose repro test FAILS with the fix reverted and PASSES with it — offline, .venv-s1,
// time-limited, no model call. Each record carries its commit pair; the baseline gate
// (e) of the runner proves fail-first per record at batch time.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CLONE = process.env.FLEET_PROOF_S1_CLONE || path.join(os.homedir(), 'src', 'fleet-proof-requests');
const OUT = process.argv[2] || path.join(os.homedir(), 'src', 'fleet-proof', 'results', 'mined');
const VENV_PY = path.join(CLONE, '.venv-s1', 'bin', 'python');
const LIMIT_MS = Number(process.env.MINE_TIME_LIMIT_MS || 10000);
const MAX = Number(process.env.MINE_MAX || 80);

const git = (args, opts = {}) => execFileSync('git', args, { cwd: CLONE, encoding: 'utf8', maxBuffer: 64e6, ...opts });

// The plugin's `httpbin` fixture is a live Server object; requests' own conftest.py wraps it
// into a URL-builder closure. The mined mini file carries the same wrapper (the work tree's
// tests/ dir is not on the pytest path, so its conftest.py is invisible to the mini run).
const WRAPPER_FIXTURE = [
  '@pytest.fixture',
  'def httpbin(httpbin):',
  '    httpbin_url = httpbin.url.rstrip("/") + "/"',
  '    def inner(*suffix):',
  '        return urljoin(httpbin_url, "/".join(suffix))',
  '    return inner',
].join('\n');

// candidate fix commits: modified .py files under src/requests, small, real fixes only.
// Union of per-file logs. requests lived at `requests/` before the src-layout move
// (2015): those old fixes mine the same way — their answerFiles are rewritten to the
// src/ layout (the work tree is checked out at the FIX commit, which has the old layout;
// revert there uses the OLD path too). Both trees are included.
const files = ['adapters.py', 'models.py', 'sessions.py', 'utils.py', 'auth.py', 'api.py', 'compat.py',
  'cookies.py', 'exceptions.py', 'hooks.py', 'structures.py', 'status_codes.py', 'help.py', '_internal_utils.py'];
const all = [...new Set(files.flatMap(f => [
  ...git(['log', '--format=%H', 'origin/main', '--diff-filter=M', '--', `src/requests/${f}`]).trim().split('\n'),
  ...git(['log', '--format=%H', 'origin/main', '--diff-filter=M', '--', `requests/${f}`]).trim().split('\n'),
]))].filter(Boolean);
const candidates = [];
for (const c of all) {
  const numstat = git(['show', '--numstat', '--format=', c]);
  const rows = numstat.trim().split('\n').map(l => l.split('\t')).filter(r => r.length === 3);
  // fix files: .py under EITHER layout (src/requests/ pre-2015 requests/), tests allowed,
  // no other source moved
  const pyRows = rows.filter(r => /^(?:src\/)?requests\/[^/]+\.py$/.test(r[2]));
  const otherSrc = rows.filter(r => !r[2].startsWith('src/requests/') && !r[2].startsWith('requests/') && !r[2].startsWith('tests/'));
  if (pyRows.length >= 1 && pyRows.length <= 3 && otherSrc.length === 0) candidates.push({ sha: c, files: pyRows.map(r => r[2]) });
}

const results = [];
let attempted = 0;
for (const cand of candidates) {
  if (results.length >= MAX) break;
  const t0 = Date.now();
  // a candidate is skipped if anything exceeds the per-item time limit
  const within = (ms) => Date.now() - t0 < ms;
  try {
    const msg = git(['show', '--format=%s%n%b', '-s', cand.sha]);
    if (/^\s*(v?\d+\.\d+|Bump|docs|doc:)/i.test(msg.trim())) continue;
    const files = cand.files;
    // single-file fixes are the cleanest records, but multi-file fixes (2-3 .py files)
    // still mine: the record's patch reverts ALL of them, and the judge's apply step
    // handles a patch per file — for the miner, revert each and require the same
    // before-fails/after-passes verdict. Keep the record's answerFile as a list.
    if (files.length < 1 || files.length > 3) { if (process.env.MINE_DEBUG) console.log(`SKIP-MULTIFILE ${cand.sha.slice(0,10)} (${files.length})`); continue; }
    const answerFile = files.length === 1 ? files[0] : files[0];
    const answerFiles = files;

    // 1. reverted tree: answerFile back to the parent's version, everything else at fix
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mine-'));
    // (the stray tar -cf probe above is gone; git archive of src+tests is the whole copy)
    const archive = execFileSync('git', ['archive', cand.sha], { cwd: CLONE, maxBuffer: 256e6 });
    execFileSync('tar', ['-xf', '-', '-C', work], { input: archive, maxBuffer: 128e6 });
    const parent = git(['rev-parse', `${cand.sha}^`]).trim();
    // revert EVERY answer file to its parent version (multi-file fixes revert as a set)
    const afters = [];
    let changed = false;
    for (const af of answerFiles) {
      const before = execFileSync('git', ['show', `${parent}:${af}`], { cwd: CLONE, encoding: 'utf8', maxBuffer: 16e6 });
      const after = execFileSync('git', ['show', `${cand.sha}:${af}`], { cwd: CLONE, encoding: 'utf8', maxBuffer: 16e6 });
      if (before !== after) changed = true;
      afters.push({ file: af, before, after });
      fs.mkdirSync(path.dirname(path.join(work, af)), { recursive: true });
      fs.writeFileSync(path.join(work, af), before);
    }
    if (!changed) continue; // no answer-file change in the set

    // 2. a repro test for the FIXED behaviour: the commit's own test changes if any, else
    //    look for test diffs in the commit (single-file fix => tests changed elsewhere are
    //    ignored; we need a test that fails on BEFORE and passes on AFTER).
    //    Source of the test: the commit's test files (tests/...) if it touched any; else skip.
    const testFiles = git(['show', '--numstat', '--format=', cand.sha]).trim().split('\n')
      .map(l => l.split('\t')).filter(r => r.length === 3 && r[2].startsWith('tests/') && r[2].endsWith('.py')).map(r => r[2]);
    // A fix that carries no test of its own can still mine from a FOLLOW-UP test commit.
    // No keyword filter — the before/after verdict is the only arbiter: take the next
    // test-touching commits after the fix, and let their ADDED tests be judged on the
    // fix's own pair (before fails / after passes).
    let testPair = { sha: cand.sha, files: testFiles };
    if (testFiles.length === 0) {
      const followUps = git(['log', '--format=%H', `${cand.sha}..origin/main`, '-n', '25', '--', 'tests/']).trim().split('\n').filter(Boolean);
      for (const fuSha of followUps.slice(0, 8)) {
        const fu = git(['show', '--numstat', '--format=', fuSha]).trim().split('\n')
          .map(l => l.split('\t')).filter(r => r.length === 3 && r[2].startsWith('tests/') && r[2].endsWith('.py')).map(r => r[2]);
        if (fu.length > 0) { testPair = { sha: fuSha, files: fu, followUpOf: cand.sha }; break; }
      }
    }
    if (testPair.files.length === 0) { if (process.env.MINE_DEBUG) console.log(`SKIP-NOTEST ${cand.sha.slice(0,10)}`); continue; } // no test came with the fix
    if (!within(LIMIT_MS)) continue;
    // take each NEW/CHANGED test function from the test diff: use the AFTER version of the
    // test file, but only its changed test functions (the ones the fix enables).
    const testAfter = execFileSync('git', ['show', `${testPair.sha}:${testPair.files[0]}`], { cwd: CLONE, encoding: 'utf8', maxBuffer: 16e6 });
    // diff the two test files, extract added test functions OR indented class methods.
    // When the test file is NEW in the fix commit, every `def test_` in it is added; the
    // diff-vs-parent form still applies when the parent HAS the file, but some shallow
    // cliffs refuse the parent tree — fall back to "all tests in the AFTER file" there.
    // The follow-up test file may lack a diffable parent blob (partial-clone promisor:
    // "exists on disk, but not in <sha>"). Try the parent→follow-up diff first; when it
    // fails or is empty, treat EVERY test in the follow-up file as the candidate set —
    // the before/after run is still the only arbiter, so extra tests only cost time.
    let diffStdout = '';
    const d = spawnSync('git', ['diff', parent, testPair.sha, '--', testPair.files[0]], { cwd: CLONE, encoding: 'utf8', maxBuffer: 16e6 });
    if (d.status === 0 && d.stdout) diffStdout = d.stdout;
    if (!diffStdout) {
      diffStdout = [...testAfter.matchAll(/^\s*def (test_\w+)/gm)].map(m => `+def ${m[1]}`).join('\n');
    }
    const diffOut = { stdout: diffStdout };
    const addedTop = [...new Set([...diffOut.stdout.matchAll(/^\+def (test_\w+)/gm)].map(m => ({ name: m[1], indent: '' })))];
    const addedMeth = [...new Set([...diffOut.stdout.matchAll(/^\+\s+def (test_\w+)/gm)].map(m => ({ name: m[1], indent: '    ' })))];
    const addedTests = [...addedTop, ...addedMeth].reduce((acc, t) => (acc.some(x => x.name === t.name) ? acc : [...acc, t]), []);
    if (addedTests.length === 0) { if (process.env.MINE_DEBUG) console.log(`SKIP-NOADDEDTEST ${cand.sha.slice(0,10)} ${testFiles[0]}`); continue; }
    if (!within(LIMIT_MS)) continue;

    // 3. write a mini test file with only the added tests, importing from the work tree.
    //    Indented methods are lifted into a bare class; pytest's httpbin fixture comes from
    //    the venv's pytest-httpbin plugin, so no class fixtures are needed.
    //    bodiesOf(name) extracts ONE test's body — the per-test rescue path (below) reuses it.
    const extractOne = ({ name, indent }) => {
      const re = new RegExp(`^${indent}def ${name}\\(`, 'm');
      const at = testAfter.search(re);
      if (at < 0) return null;
      const lines = testAfter.slice(at).split('\n');
      const minIndent = indent.length;
      let depth = 0;
      const keep = [lines[0]];
      for (let i = 1; i < lines.length; i++) {
        const l = lines[i];
        depth += (l.match(/\(/g) || []).length + (l.match(/\[/g) || []).length + (l.match(/\{/g) || []).length;
        depth -= (l.match(/\)/g) || []).length + (l.match(/\]/g) || []).length + (l.match(/\}/g) || []).length;
        if (l.trim() !== '' && l.length - l.trimStart().length <= minIndent) break;
        keep.push(l);
      }
      const b = keep.join('\n').replace(/\n$/, '');
      const dedented = b.split('\n').map(x => (x.trim() ? x.slice(minIndent) : ''));
      return indent
        ? `class TestMined_${name}:\n` + dedented.map(x => (x ? '    ' + x : '')).join('\n')
        : b;
    };
    const bodiesOf = extractOne;
    const bodies = addedTests.map(extractOne).filter(Boolean);
    if (bodies.length === 0) continue;
    // imports: the body's own free names only, plus a stdlib guarantee for the two names
    // most lifted test bodies use (tempfile). Requests' own module is imported explicitly.
    const bodyText = bodies.join('\n');
    const used = new Set([...bodyText.matchAll(/([A-Za-z_][A-Za-z0-9_]*)/g)].map(m => m[1]));
    const imports = [...new Set([...testAfter.matchAll(/^(?:from\s+[\w.]+\s+import\s+[^\(#].*$|import\s+[\w.,\s]+(?:\s+as\s+\w+)?$)/gm)].map(m => m[0]))]
      .filter(l => {
        const names = l.replace(/^(?:from\s+[\w.]+\s+import\s+|import\s+)/, '').split(',').map(s => s.trim().split(/\s+as\s+/).pop()).filter(Boolean);
        return names.some(n => used.has(n));
      });
    // always carry the module under test and the httpbin-wrapper's own import; add `import os`
    // when a lifted body references os.* (skipif decorators use it) — stdlib, no side effects.
    imports.unshift('import requests');
    if (/\bos\./.test(bodyText)) imports.unshift('import os');
    if (/\btempfile\./.test(bodyText)) imports.unshift('import tempfile');
    if (/\bpytest\.mark\b/.test(bodyText)) { /* pytest is already imported below */ }
    const mini = ['# mined repro for ' + cand.sha + ' (' + answerFile + ')', ...imports, '', 'import pytest', 'from requests.compat import urljoin', '', WRAPPER_FIXTURE, '', bodies.join('\n\n'), ''].join('\n');
    const tdir = fs.mkdtempSync(path.join(os.tmpdir(), 'mine-test-'));
    const tfile = path.join(tdir, 'test_mined.py');
    fs.writeFileSync(tfile, mini);

    // 4. run on BEFORE (must fail, time-limited) and on AFTER (must pass).
    //    No --timeout flag: pytest-timeout is not installed; the spawnSync timeout is the
    //    only clock, and a spawn timeout (status null) is an honest skip.
    const runTestFile = (tf, cwd) => {
      const r = spawnSync(VENV_PY, ['-m', 'pytest', tf, '-x', '-q', '-p', 'no:cacheprovider'], {
        cwd, encoding: 'utf8', timeout: LIMIT_MS, env: { ...process.env, PYTHONPATH: path.join(cwd, 'src') },
      });
      return { status: r.status, out: `${r.stdout || ''}${r.stderr || ''}`.slice(-2500) };
    };
    const run = (cwd) => runTestFile(tfile, cwd);
    const before = run(work);
    if (before.status === 0 || before.out.includes('no tests ran')) continue; // must FAIL
    if (before.status === null) continue; // timeout — unmineable, skip honestly
    if (before.status === 2 && process.env.MINE_DEBUG) console.log(`COLLECT-ERR ${cand.sha.slice(0,10)}:`, (before.out.split('\n').filter(l => /Error/i.test(l) && !/ERRORS|ERROR collecting|short test/.test(l)).slice(0,2).join(' § ') || '?').slice(0, 200), '§raw§', before.out.split('\n').filter(l => /^E /.test(l)).slice(0,3).join(' | ').slice(0,300));
    // AFTER: same work tree with every fixed answer file restored
    for (const a of afters) fs.writeFileSync(path.join(work, a.file), a.after);
    const afterRun = run(work);
    if (afterRun.status !== 0) {
      // RULINGS 02:29:18Z item 2(c): the pair may hold PER TEST even when the lifted
      // multi-test file fails as a whole (a follow-up test exercising a different fix
      // keeps failing). Judge each added test individually: before-fails AND after-passes.
      let rescued = null;
      for (const t of addedTests) {
        const oneBodies = bodiesOf(t);
        if (!oneBodies) continue;
        const oneMini = ['# mined repro for ' + cand.sha + ' (' + answerFile + ')', 'import requests', '', 'import pytest', 'from requests.compat import urljoin', '', WRAPPER_FIXTURE, '', oneBodies, ''].join('\n');
        const t1 = path.join(os.tmpdir(), 'mine-one-' + t.name + '.py');
        fs.writeFileSync(t1, oneMini);
        const rBefore1 = runTestFile(t1, work);
        if (rBefore1.status === 0 || rBefore1.status === null) continue;
        for (const a of afters) fs.writeFileSync(path.join(work, a.file), a.after);
        const rAfter1 = runTestFile(t1, work);
        for (const a of afters) fs.writeFileSync(path.join(work, a.file), a.before);
        if (rAfter1.status === 0) { rescued = t; break; }
      }
      if (!rescued) continue;
      // re-run the pair with only the rescued test lifted
      const oneBodies = bodiesOf(rescued);
      bodies.length = 0; bodies.push(oneBodies);
      addedTests.length = 0; addedTests.push(rescued);
      const mini2 = ['# mined repro for ' + cand.sha + ' (' + answerFile + ')', 'import requests', '', 'import pytest', 'from requests.compat import urljoin', '', WRAPPER_FIXTURE, '', oneBodies, ''].join('\n');
      fs.writeFileSync(tfile, mini2);
      const before2 = run(work);
      if (before2.status === 0 || before2.status === null) continue;
      for (const a of afters) fs.writeFileSync(path.join(work, a.file), a.after);
      const after2 = run(work);
      if (after2.status !== 0) continue;
      before.out = before2.out; before.status = before2.status;
      afterRun.out = after2.out; afterRun.status = after2.status;
      if (process.env.MINE_DEBUG) console.log(`RESCUED-PER-TEST ${cand.sha.slice(0,10)} ${rescued.name}`);
    }
    if (!within(LIMIT_MS * 2)) continue;

    // 5. the test must exist as a standalone record: capture it and the commit pair
    const rec = {
      sha: cand.sha,
      parent,
      testSha: testPair.sha,
      followUpOf: testPair.followUpOf || null,
      answerFile,
      answerFiles,
      testFile: testPair.files[0],
      tests: addedTests.map(t => t.name),
      subject: git(['show', '--format=%s', '-s', cand.sha]).trim(),
      testPath: tfile,
      beforeOut: before.out,
      afterOut: afterRun.out.slice(0, 160),
      minedAt: new Date().toISOString(),
    };
    results.push(rec);
    fs.writeFileSync(path.join(OUT, `item-${cand.sha.slice(0, 12)}.json`), JSON.stringify(rec, null, 2));
    console.log(`MINED ${results.length}: ${cand.sha.slice(0, 10)} ${answerFile} (${addedTests.length} test${addedTests.length>1?'s':''})`);
  } catch (e) {
    if (process.env.MINE_DEBUG) console.log(`SKIP ${cand.sha.slice(0, 10)}: ${String(e.message).slice(0, 140)}`);
    continue;
  }
}
console.log(`DONE mined=${results.length} of ${candidates.length} candidates, ${all.length} commits scanned`);
fs.writeFileSync(path.join(OUT, 'SUMMARY.json'), JSON.stringify({ mined: results.length, candidates: candidates.length, scanned: all.length, at: new Date().toISOString() }, null, 2));
