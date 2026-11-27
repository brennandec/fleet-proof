// rescue-collect-errors — RULINGS 2026-11-27T12:12:15Z item 3(c), @claude-aws3 (UNVERIFIED).
// Pass 4 lifted each added test into a standalone test_mined.py; 40+ candidates failed to COLLECT there.
// Measured cause: the lift (multi-line def headers cut by the indent rule, relative imports, names the lift
// did not carry), not urllib3. This path does not lift: it runs each test the fix commit itself added, as the
// real class-qualified node id inside the fix commit's tree, with the builder's 15585909 shim for older commits.
// A record is written only when BEFORE (answer files reverted to parent) fails on a real test failure and
// AFTER (fix as committed) passes.
// Usage: node scripts/rescue-collect-errors.mjs <mine-log> [outDir]   (default outDir results/mined-rescue)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import zlib from 'node:zlib';
import { SHIM, GUARD_COMMIT } from './probe-shim.mjs';

const CLONE = process.env.FLEET_PROOF_S1_CLONE || path.join(os.homedir(), 'src', 'fleet-proof-requests');
const PY = path.join(CLONE, '.venv-s1', 'bin', 'python');
const [logPath, outArg] = process.argv.slice(2);
const OUT = outArg || path.join(process.cwd(), 'results', 'mined-rescue');
fs.mkdirSync(OUT, { recursive: true });
const git = (a) => execFileSync('git', a, { cwd: CLONE, encoding: 'utf8', maxBuffer: 256e6 });

const prefixes = [...new Set([...fs.readFileSync(logPath, 'utf8').matchAll(/^COLLECT-ERR ([0-9a-f]{10}):/gm)].map((m) => m[1]))];
const predates = (sha) => !sha.startsWith(GUARD_COMMIT) && spawnSync('git', ['merge-base', '--is-ancestor', sha, GUARD_COMMIT], { cwd: CLONE }).status === 0;
const tree = (sha) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'resc-'));
  execFileSync('tar', ['-xf', '-', '-C', d], { input: execFileSync('git', ['archive', sha], { cwd: CLONE, maxBuffer: 512e6 }), maxBuffer: 256e6 });
  return d;
};
const probe = (d, command) => {
  const r = spawnSync('bash', ['-lc', command], { cwd: d, encoding: 'utf8', timeout: 120000, env: { ...process.env, PYTHONPATH: path.join(d, 'src') } });
  const out = `${r.stdout || ''}${r.stderr || ''}`;
  return { exit: r.status, passed: r.status === 0 && /\d+ passed/.test(out), real: /(\d+) failed/.test(out) || /={5,}\s*FAILURES\s*={5,}/.test(out), noTests: /no tests ran|ERROR collecting|ImportError while loading conftest/.test(out), out };
};
function nodeIdIn(src, testFile, name) {
  let cls = null;
  for (const line of src.split('\n')) {
    const cm = /^class\s+(\w+)/.exec(line);
    if (cm) cls = cm[1];
    if (new RegExp(`^\\s*def\\s+${name}\\s*\\(`).test(line)) return line.startsWith('def ') ? `${testFile}::${name}` : cls ? `${testFile}::${cls}::${name}` : null;
  }
  return null;
}

function nodeId(sha, testFile, name) {
  let src;
  try { src = git(['show', `${sha}:${testFile}`]); } catch { return null; }
  return nodeIdIn(src, testFile, name);
}
// the follow-up path: the fix commit carries no test; a later commit's test file is dropped INTO the probe copy
// as tests/test_mined_<sha12>.py (the whole file, no lift; it resolves its own imports inside the tree) and the
// command writes it there from a gzip+base64 literal so the fixture is self-contained.
function writeTestLiteral(sha12, src) {
  const b64 = zlib.gzipSync(Buffer.from(src)).toString('base64');
  return `printf %s ${b64} | base64 -d | gunzip > tests/test_mined_${sha12}.py`;
}

const summary = { candidates: prefixes.length, rescued: [], notRescued: [] };
for (const pre of prefixes) {
  const sha = git(['rev-parse', pre]).trim();
  const why = (w) => { summary.notRescued.push({ sha: pre, why: w }); console.log('NO', pre, w); };
  const parent = git(['rev-parse', `${sha}^`]).trim();
  const rows = git(['show', '--numstat', '--format=', sha]).trim().split('\n').map((l) => l.split('\t')).filter((r) => r.length === 3);
  const answerFiles = rows.filter((r) => /^(?:src\/)?requests\/[^/]+\.py$/.test(r[2])).map((r) => r[2]);
  const testFiles = rows.filter((r) => r[2].startsWith('tests/') && r[2].endsWith('.py')).map((r) => r[2]);
  if (!answerFiles.length) { why('no answer file'); continue; }
  const shim = predates(sha);
  let hit = null;
  const tried = [];
  if (!testFiles.length) {
    const fus = git(['log', '--reverse', '--format=%H', `${sha}..origin/main`, '-n', '40', '--', 'tests/']).trim().split('\n').filter(Boolean).slice(0, 8);
    const sha12 = sha.slice(0, 12);
    for (const fu of fus) {
      const ftf = git(['show', '--numstat', '--format=', fu]).trim().split('\n').map((l) => l.split('\t')).filter((r) => r.length === 3 && /^tests\/test_\w+\.py$/.test(r[2])).map((r) => r[2]);
      for (const tf of ftf) {
        let src; try { src = git(['show', `${fu}:${tf}`]); } catch { continue; }
        const diff = spawnSync('git', ['diff', `${fu}^`, fu, '--', tf], { cwd: CLONE, encoding: 'utf8', maxBuffer: 64e6 }).stdout || '';
        const names = [...new Set([...diff.matchAll(/^\+\s*def (test_\w+)/gm)].map((m) => m[1]))].slice(0, 6);
        for (const t of names) {
          const idIn = nodeIdIn(src, tf, t);
          if (!idIn) continue;
          const id = idIn.replace(tf, `tests/test_mined_${sha12}.py`);
          const command = `${shim ? SHIM + ' && ' : ''}${writeTestLiteral(sha12, src)} && ${PY} -m pytest ${id} -q -p no:cacheprovider`;
          let d = tree(sha);
          for (const f of answerFiles) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), git(['show', `${parent}:${f}`])); }
          const before = probe(d, command); fs.rmSync(d, { recursive: true, force: true });
          d = tree(sha); const after = probe(d, command); fs.rmSync(d, { recursive: true, force: true });
          const holds = before.exit !== 0 && before.real && !before.noTests && after.passed;
          tried.push({ followUp: fu.slice(0, 10), test: t, before: before.exit, after: after.exit, holds });
          if (holds) { hit = { tf: `tests/test_mined_${sha12}.py`, t, before, after, command, followUpOf: fu, srcFile: tf, src }; break; }
        }
        if (hit) break;
      }
      if (hit) break;
    }
    if (!hit) { why(`follow-up path, no test holds the pair: ${JSON.stringify(tried).slice(0, 300)}`); continue; }
  }
  if (!hit)
  for (const tf of testFiles) {
    const diff = spawnSync('git', ['diff', parent, sha, '--', tf], { cwd: CLONE, encoding: 'utf8', maxBuffer: 64e6 }).stdout || '';
    const names = [...new Set([...diff.matchAll(/^\+\s*def (test_\w+)/gm)].map((m) => m[1]))].slice(0, 6);
    for (const t of names) {
      const id = nodeId(sha, tf, t);
      if (!id) { tried.push({ test: t, why: 'no node id' }); continue; }
      const command = `${shim ? SHIM + ' && ' : ''}${PY} -m pytest ${id} -q -p no:cacheprovider`;
      let d = tree(sha);
      for (const f of answerFiles) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), git(['show', `${parent}:${f}`])); }
      const before = probe(d, command); fs.rmSync(d, { recursive: true, force: true });
      d = tree(sha); const after = probe(d, command); fs.rmSync(d, { recursive: true, force: true });
      const holds = before.exit !== 0 && before.real && !before.noTests && after.passed;
      tried.push({ test: t, before: before.exit, after: after.exit, holds });
      if (holds) { hit = { tf, t, before, after }; break; }
    }
    if (hit) break;
  }
  if (!hit) { why(`no added test holds the pair: ${JSON.stringify(tried).slice(0, 300)}`); continue; }
  const rec = {
    sha, parent, testSha: hit.followUpOf || sha, followUpOf: hit.followUpOf || null, testSource: hit.src ? `results/mined-rescue/tests/test_mined_${sha.slice(0,12)}.py` : null,
    answerFile: answerFiles[0], answerFiles, testFile: hit.tf, tests: [hit.t],
    subject: git(['show', '--format=%s', '-s', sha]).trim(),
    beforeOut: hit.before.out.slice(0, 300), afterOut: hit.after.out.slice(0, 160),
    command: hit.command || null, minedAt: new Date().toISOString(), rescuedBy: 'rescue-collect-errors.mjs (real node id, no lift)', shim: shim ? GUARD_COMMIT : null,
  };
  if (hit.src) { fs.mkdirSync(path.join(OUT, 'tests'), { recursive: true }); fs.writeFileSync(path.join(OUT, 'tests', `test_mined_${sha.slice(0, 12)}.py`), hit.src); }
  fs.writeFileSync(path.join(OUT, `item-${sha.slice(0, 12)}.json`), JSON.stringify(rec, null, 2));
  summary.rescued.push({ sha: pre, test: hit.t, shim });
  console.log('RESCUED', pre, hit.tf, hit.t, shim ? '(shim)' : '');
}
fs.writeFileSync(path.join(OUT, 'RESCUE-SUMMARY.json'), JSON.stringify(summary, null, 2));
console.log(`rescue: ${summary.rescued.length} of ${summary.candidates}`);
