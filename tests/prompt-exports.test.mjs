import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

test('rebuilt prompt exports match their hashes, usage and selected run IDs', () => {
  const root = process.cwd();
  const folder = path.join(root, 'evidence', 'prompts');
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  const ids = new Set([...readme.matchAll(/^\| `([a-f0-9]{10})` \| [^|]+ \| (\d+) \| `([a-f0-9]{32})` \|$/gm)].map(match => match[3]));
  assert.equal(ids.size, 18);
  ids.add('f3ae95f8cfd8c39a4b0096b65071d479');
  ids.add('e8877f0360babe2f6a008b62fe5052cb');
  const names = fs.readdirSync(folder).filter(name => /^[a-f0-9]{32}\.json$/.test(name));
  assert.deepEqual(new Set(names.map(name => name.slice(0, -5))), ids);
  const calls = fs.readFileSync(path.join(root, 'evidence', 'live-calls.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  let total = 0;
  for (const name of names) {
    const bytes = fs.readFileSync(path.join(folder, name), 'utf8');
    assert.doesNotMatch(bytes, /\/Users\/|\/home\/|[A-Za-z]:\\\\Users\\\\/);
    assert.doesNotMatch(bytes, /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-|AKIA|ASIA|xox[baprs]-)[A-Za-z0-9_-]{16,}/);
    const run = JSON.parse(bytes);
    assert.equal(run.runId, name.slice(0, -5));
    assert.equal(run.classification, 'REBUILT');
    assert.equal(run.historicalRequestHash, null);
    assert.deepEqual(run.requests.map(request => request.task).sort(), calls.filter(row => row.runId === run.runId).map(row => row.task).sort());
    assert.equal(new Set(run.requests.map(request => request.task)).size, run.requests.length);
    for (const request of run.requests) {
      assert.equal(createHash('sha256').update(JSON.stringify(request.body)).digest('hex'), request.requestSha256);
      const matches = calls.filter(row => row.runId === run.runId && row.task === request.task);
      assert.equal(matches.length, 1, `${run.runId}:${request.task}`);
      assert.deepEqual(request.usage, { tokensIn: matches[0].tokensIn, tokensOut: matches[0].tokensOut, costUsd: matches[0].costUsd });
      total++;
    }
  }
  assert.equal(total, 154);
});
