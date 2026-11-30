import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { reproductionPrompt, sourcePromptBlock, candidatePrompt, followupPrompt, verifyPrompt } from '../src/prompts.mjs';

const [traceDirectory, sourceClone, ledgerFile] = process.argv.slice(2);
if (!traceDirectory || !sourceClone || !ledgerFile || process.argv.length !== 5) throw new Error('usage: node scripts/rebuild-e2-prompts.mjs <trace-dir> <flask-clone> <e2-ledger>');
const root = fileURLToPath(new URL('..', import.meta.url));
const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
const rows = [...readme.matchAll(/^\| `([a-f0-9]{10})` \| [^|]+ \| (\d+) \| `([a-f0-9]{32})` \|$/gm)];
assert.equal(rows.length, 18, 'README survivor rows');
const wanted = new Map(rows.map(([, fixture, , runId]) => [runId, fixture]));
wanted.set('f3ae95f8cfd8c39a4b0096b65071d479', '1f3923a999');
wanted.set('e8877f0360babe2f6a008b62fe5052cb', '1f3923a999');
const traces = new Map();
for (const name of fs.readdirSync(traceDirectory).filter(name => /^trace-2026-11-30T[\w.-]+\.json$/.test(name))) {
  const trace = JSON.parse(fs.readFileSync(path.join(traceDirectory, name), 'utf8'));
  if (!wanted.has(trace.runId)) continue;
  assert.ok(!traces.has(trace.runId), `duplicate trace: ${trace.runId}`);
  traces.set(trace.runId, trace);
}
assert.equal(traces.size, wanted.size, 'matching E2 traces');
const ledgerRows = fs.readFileSync(ledgerFile, 'utf8').trim().split('\n').slice(3453, 3907).map(line => JSON.parse(line));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'e2-prompt-rebuild-'));
process.env.FLEET_PROOF_RECORDED = '1';
delete process.env.FLEET_PROOF_LIVE;
delete process.env.META_MODEL_API_KEY;
delete process.env.META_MODEL_API_URL;
delete process.env.FLEET_PROOF_BATCH_STOP_USD;
process.env.FLEET_PROOF_LEDGER = path.join(temp, 'journal.jsonl');
const { callEmber, serializeEmberRequest, REPO_FILE_READ_CAP_BYTES } = await import('../src/harness.mjs');
const sha = value => createHash('sha256').update(value).digest('hex');
const gitText = (commit, file) => {
  assert.match(commit, /^[a-f0-9]{40}$/);
  assert.match(file, /^(?:src\/)?(?:flask|tests)\/[\w./-]+\.py$/);
  assert.ok(!file.split('/').includes('..'));
  assert.doesNotMatch(file, /login|sign.?in/i);
  return execFileSync('git', ['show', `${commit}:${file}`], { cwd: sourceClone, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
};
try {
  const outputs = [];
  for (const [runId, fixtureId] of wanted) {
    const trace = traces.get(runId);
    const fixture = JSON.parse(fs.readFileSync(path.join(root, 'fixtures/batch-v3', `item-flask-${fixtureId}.json`), 'utf8'));
    assert.equal(trace.input.minedSha, fixture.minedSha);
    assert.equal(trace.input.minedParent, fixture.minedParent);
    const calls = ledgerRows.filter(row => row.runId === runId && row.kind === 'live-call');
    assert.ok(calls.length > 0);
    assert.ok(calls.every(row => row.ok === true && !row.retried && !row.requestSha256), `unexpected live history: ${runId}`);
    const inputs = new Map([['reproduce', reproductionPrompt(trace.input)]]);
    const swarm = trace.stages.find(stage => stage.id === '3 swarm');
    if (swarm) {
      const shrink = trace.stages.find(stage => stage.id === '2 shrink');
      assert.ok(shrink);
      const source = gitText(fixture.minedParent, fixture.answerFile);
      const block = sourcePromptBlock(trace.input.answerFile, source);
      for (let candidate = 1; candidate <= 6; candidate++) {
        const prompt = candidatePrompt(trace.input, shrink, block, candidate, 6, REPO_FILE_READ_CAP_BYTES);
        inputs.set(`candidate-${candidate}`, prompt);
        const saved = swarm.candidates.find(value => value.n === candidate);
        if (saved?.served) {
          const servedPath = saved.served;
          assert.match(servedPath, /^tests\/[\w./-]+\.py$/);
          const served = gitText(fixture.minedSha, servedPath);
          inputs.set(`candidate-${candidate}-turn-2`, followupPrompt(prompt, servedPath, Buffer.byteLength(served), served));
        }
      }
      inputs.set('verify-suite-generate', verifyPrompt(trace.input, 5));
    }
    assert.deepEqual([...inputs.keys()].sort(), calls.map(row => row.task).sort(), `call set: ${runId}`);
    const requests = [];
    for (const row of calls) {
      const prompt = inputs.get(row.task);
      const serialized = serializeEmberRequest(prompt);
      const requestSha256 = sha(serialized);
      const recorded = await callEmber({ task: row.task, prompt, fixture: '', runId, fetchImpl: () => { throw Error('network forbidden'); } });
      assert.equal(recorded.row.requestSha256, requestSha256, `${runId}:${row.task}`);
      assert.equal(recorded.row.costUsd, 0);
      requests.push({
        task: row.task,
        requestSha256,
        usage: { tokensIn: row.tokensIn, tokensOut: row.tokensOut, costUsd: row.costUsd },
        body: JSON.parse(serialized),
      });
    }
    outputs.push({ runId, fixture: fixtureId, classification: 'REBUILT', historicalRequestHash: null, requests });
  }
  assert.equal(outputs.reduce((total, output) => total + output.requests.length, 0), 154);
  process.stdout.write(JSON.stringify(outputs));
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
