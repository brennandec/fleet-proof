import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const originalDir = process.env.FLEET_PROOF_TRACE_ORIGINALS;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const redact = text => text.replace(/\/Users\/[^/\s"\\]+\//g, '<home>/');

test('redacted traces derive byte-for-byte from the preserved originals', () => {
  assert.ok(originalDir, 'set FLEET_PROOF_TRACE_ORIGINALS to the original directory');
  const manifest = fs.readFileSync(path.join(root, 'evidence/REDACTION.md'), 'utf8');
  const entries = [...manifest.matchAll(/^\| `(trace-[\w.-]+\.json)` \| `([a-f0-9]{64})` \| `([a-f0-9]{64})` \| ([\d,]+) \|$/gm)];
  assert.equal(entries.length, 7);
  for (const [, name, originalSha, redactedSha, expectedLines] of entries) {
    const original = fs.readFileSync(path.join(originalDir, name));
    const actual = fs.readFileSync(path.join(root, 'results', name));
    const before = original.toString('utf8');
    const after = redact(before);
    assert.equal(hash(original), originalSha, name);
    assert.equal(hash(actual), redactedSha, name);
    assert.deepEqual(actual, Buffer.from(after), name);
    const lines = before.split('\n').flatMap((line, index) => line !== redact(line) ? [index + 1] : []);
    assert.equal(lines.join(','), expectedLines, name);
    const parsedBefore = JSON.parse(before);
    const parsedAfter = JSON.parse(actual);
    assert.deepEqual(parsedAfter.runId, parsedBefore.runId, name);
    assert.deepEqual(parsedAfter.spend, parsedBefore.spend, name);
    assert.deepEqual(parsedAfter.stages.map(stage => stage.survivors), parsedBefore.stages.map(stage => stage.survivors), name);
  }
});
