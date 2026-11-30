// run-batch — RULINGS 2026-11-27T12:12:15Z item 3(f), @claude-aws3 (UNVERIFIED).
// One item = one fixture run through src/run.js end to end (reproduce, swarm, fail-closed judge, verify).
// The runner reads its source tree from FLEET_PROOF_S1_CLONE, so each item gets its own root: the fix commit's
// tree with every answer file reverted to the parent. A record from the pre-2015 `requests/` layout is run from
// a root where that package is moved to src/requests (a directory move, no code edited); its answerFile is
// rewritten to match in a scratch copy of the fixture. src/run.js is not modified.
// Usage: node scripts/run-batch.mjs <fixturesDir> [--live] [--max-usd 3] [--only sha10,...]
// Stops at the first call error (any non-zero exit) or when the batch spend reaches --max-usd. Posts nothing.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { SHIM } from './probe-shim.mjs';
import { fixtureCommand, fixtureEnvironment, fixtureSource } from './batch-fixture-source.mjs';
import { journalSpend } from '../src/harness.mjs';

const ROOT = process.cwd();
const args = process.argv.slice(2);
const DIR = args[0];
const LIVE = args.includes('--live');
const DRY_RUN = args.includes('--dry-run');
const maxIndex = args.indexOf('--max-usd');
const MAXUSD = maxIndex < 0 ? 3 : Number(args[maxIndex + 1]);
if (!Number.isFinite(MAXUSD) || MAXUSD <= 0) throw new Error('invalid batch maximum');
const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;
const mainLedger = '/Users/architect/src/fleet-proof/results/spend-ledger.jsonl';
if (LIVE && process.env.FLEET_PROOF_LEDGER && process.env.FLEET_PROOF_LEDGER !== mainLedger) {
  throw new Error('live batch refuses a ledger override');
}
const ledger = LIVE ? mainLedger : (process.env.FLEET_PROOF_LEDGER || path.join(ROOT, 'results', 'spend-ledger.jsonl'));
const batchEnv = { ...process.env, FLEET_PROOF_LEDGER: ledger };
if (LIVE) batchEnv.FLEET_PROOF_P33_8_ROOT = ROOT;
if (LIVE) { batchEnv.FLEET_PROOF_LIVE = '1'; delete batchEnv.FLEET_PROOF_RECORDED; }
else { delete batchEnv.FLEET_PROOF_LIVE; batchEnv.FLEET_PROOF_RECORDED = '1'; }
const ledgerTotal = () => Number(journalSpend(ledger).toFixed(4));
const ledgerRows = () => fs.readFileSync(ledger, 'utf8').split('\n').filter((line) => line.trim()).length;

if (DRY_RUN) {
  console.log(JSON.stringify({ mode: LIVE ? 'live' : 'recorded', dryRun: true, ledger, rows: ledgerRows(), usd: ledgerTotal(), utc: new Date().toISOString() }));
  process.exit(0);
}

const start = journalSpend(ledger);
if (LIVE) batchEnv.FLEET_PROOF_BATCH_STOP_USD = String(start + MAXUSD);
const startRows = ledgerRows();
const items = [];
const files = fs.readdirSync(DIR).filter((f) => /^item-.*\.json$/.test(f)).sort().filter((f) => !only || only.some((o) => f.includes(o)));
for (const f of files) {
  const fx = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
  const { repository, clone } = fixtureSource(fx, ROOT);
  const git = (a) => execFileSync('git', a, { cwd: clone, encoding: 'utf8', maxBuffer: 256e6 });
  const spent = ledgerTotal() - start;
  if (spent >= MAXUSD) { console.log(`STOP: batch spend ${spent.toFixed(4)} reached ${MAXUSD}`); break; }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'batch-root-'));
  execFileSync('tar', ['-xf', '-', '-C', root], { input: execFileSync('git', ['archive', fx.minedSha], { cwd: clone, maxBuffer: 512e6 }), maxBuffer: 256e6 });
  for (const af of fx.answerFiles) fs.writeFileSync(path.join(root, af), git(['show', `${fx.minedParent}:${af}`]));
  const run = { ...fx };
  let reshaped = false;
  if (!fx.answerFile.startsWith('src/')) {
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.renameSync(path.join(root, repository), path.join(root, 'src', repository));
    run.answerFile = `src/${fx.answerFile}`;
    run.answerFiles = fx.answerFiles.map((a) => `src/${a}`);
    reshaped = true;
  }
  // the 15585909 shim is applied to the root here, once, by the same text the gate ran; the command the model
  // sees is then the bare pytest call (a long sed/printf prefix was rewritten by the model in the first live try).
  if (fx.probeShim) {
    const sh = spawnSync('bash', ['-lc', SHIM], { cwd: root, encoding: 'utf8' });
    if (sh.status !== 0) { console.log('STOP: shim failed', sh.stderr); break; }
    run.command = fixtureCommand(fx.command, true);
  }
  // same spelling as fixtures/s1-failure.json (run 3, the one live fixture that passed stage 1): $HOME-relative venv path
  run.command = run.command.split(os.homedir()).join('$HOME');
  run.cwd = root; // specCwd honours the record's own cwd: the probe and stage 1 run inside this root
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'batch-fx-'));
  const fxPath = path.join(scratch, f);
  fs.writeFileSync(fxPath, JSON.stringify(run, null, 2));
  const rowsBefore = ledgerRows();
  const before = ledgerTotal();
  const env = fixtureEnvironment(fx, ROOT, { ...batchEnv, FLEET_PROOF_S1_CLONE: root, PYTHONPATH: path.join(root, 'src') });
  const r = spawnSync('node', ['src/run.js', fxPath], { cwd: ROOT, encoding: 'utf8', env, timeout: 900000 });
  const out = `${r.stdout || ''}${r.stderr || ''}`;
  const tracePath = /trace written: (\S+)/.exec(out)?.[1] || null;
  let trace = null;
  if (tracePath) { try { trace = JSON.parse(fs.readFileSync(path.join(ROOT, tracePath), 'utf8')); } catch { /* keep null */ } }
  const s4 = trace?.stages?.find((s) => /^4/.test(s.id));
  const item = {
    fixture: f, sha10: fx.minedSha.slice(0, 10), reshaped, exit: r.status, mode: LIVE ? 'live' : 'recorded',
    honestFailure: trace?.honestFailure ?? null, survivors: s4?.result?.survivors?.length ?? s4?.survivors?.length ?? null,
    tracePath, callRows: ledgerRows() - rowsBefore, spendUsd: Number((ledgerTotal() - before).toFixed(4)),
    abortReason: trace?.error || (r.status ? out.slice(-300) : null),
  };
  items.push(item);
  console.log(JSON.stringify(item));
  fs.rmSync(root, { recursive: true, force: true });
  if (r.status !== 0) { console.log('STOP: non-zero exit (call or gate error); batch halted'); break; }
}
const total = ledgerTotal() - start;
const summary = { mode: LIVE ? 'live' : 'recorded', items: items.length, ok: items.filter((i) => i.exit === 0).length, survivors: items.filter((i) => i.honestFailure === false).length, honestFailures: items.filter((i) => i.honestFailure === true).length, callRows: ledgerRows() - startRows, batchSpendUsd: Number(total.toFixed(4)), potUsd: ledgerTotal() };
fs.writeFileSync(path.join(ROOT, 'results', `batch-${LIVE ? 'live' : 'recorded'}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`), JSON.stringify({ summary, items }, null, 2));
console.log(JSON.stringify(summary));
