import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fixtureEnvironment } from '../scripts/batch-fixture-source.mjs';

const root = process.cwd();
const fixtures = path.join(root, 'fixtures/batch-v3');

test('every fixture resolves bare python from its named in-tree environment', () => {
  const files = fs.readdirSync(fixtures).filter((file) => /^item-.*\.json$/.test(file));
  assert.equal(files.length, 67);
  const checked = new Set();
  for (const file of files) {
    const fixture = JSON.parse(fs.readFileSync(path.join(fixtures, file), 'utf8'));
    const env = fixtureEnvironment(fixture, root, { PATH: '/usr/bin:/bin' });
    const bin = env.PATH.split(path.delimiter)[0];
    assert.equal(env.PYTHONDONTWRITEBYTECODE, '1');
    assert.ok(bin.startsWith(`${root}/.venv-p33-8`));
    if (checked.has(bin)) continue;
    checked.add(bin);
    const result = spawnSync('/bin/sh', ['-c', 'python -c "import sys; print(sys.executable)"'], { env, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), path.join(bin, 'python'));
  }
  assert.equal(checked.size, 3);
});

test('a missing or ambiguous fixture environment refuses rather than falling back', () => {
  assert.throws(() => fixtureEnvironment({ command: 'python -m pytest' }, root, { PATH: '/usr/bin' }), /fixture environment/);
  assert.throws(() => fixtureEnvironment({ command: '$P33_ROOT/.venv-p33-8/bin/python && $P33_ROOT/.venv-p33-8-flask-old/bin/python' }, root, { PATH: '/usr/bin' }), /fixture environment/);
});
