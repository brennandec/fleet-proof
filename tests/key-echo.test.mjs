// Preflight key-echo check — RULINGS 2026-11-24T18:14:59Z item c.
// A runbook line that prints the key is a leaked credential. Each of the four classes must be
// provably refuse-able, and the clean shapes must not be refused (a checker that fires on every
// line is useless and its own self-red would not distinguish the two).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanText, scanFile, fixtures, RULES } from '../scripts/check-no-key-echo.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CHECKER = path.resolve(HERE, '..', 'scripts', 'check-no-key-echo.mjs');

test('every fixture is classified the way it must be', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-keyecho-test-'));
  for (const f of fixtures()) {
    const file = path.join(dir, `${f.name}.md`);
    fs.writeFileSync(file, f.body);
    const findings = scanFile(file);
    if (f.clean) {
      assert.equal(findings.length, 0, `clean fixture ${f.name} was refused: ${JSON.stringify(findings)}`);
    } else {
      assert.ok(findings.length > 0, `fixture ${f.name} was NOT refused — the class cannot fail`);
    }
  }
});

test('all four classes have a rule and each one fires on its own fixture', () => {
  const ids = RULES.map((r) => r.id);
  for (const id of ['ECHO-KEY', 'KEYCHAIN', 'TRACE', 'DUMP']) {
    assert.ok(ids.includes(id), `no rule for class ${id}`);
    const hit = fixtures().filter((f) => !f.clean).some((f) =>
      scanText(f.body).some((x) => x.rule === id));
    assert.ok(hit, `class ${id} never fires on any fixture`);
  }
});

test('the presence check that prints only PRESENT or ABSENT is clean', () => {
  const findings = scanText('`test -n "$META_MODEL_API_KEY" && echo PRESENT || echo ABSENT`');
  assert.equal(findings.length, 0, JSON.stringify(findings));
});

test('the Keychain presence check without -w or -g is clean', () => {
  const findings = scanText('security find-generic-password -s fleet-proof -a meta-model-api-key');
  assert.equal(findings.length, 0, JSON.stringify(findings));
});

test('the checker exits 0 on a clean file and 1 on a dirty one', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-keyecho-cli-'));
  const clean = path.join(dir, 'clean.md');
  const dirty = path.join(dir, 'dirty.md');
  fs.writeFileSync(clean, 'recorded demo: node src/run.js fixtures/recorded-bug.json\n');
  fs.writeFileSync(dirty, 'confirm: printenv META_MODEL_API_KEY\n');
  const ok = spawnSync(process.execPath, [CHECKER, clean], { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  const bad = spawnSync(process.execPath, [CHECKER, dirty], { encoding: 'utf8' });
  assert.equal(bad.status, 1, 'a key-echoing line must make the checker exit non-zero');
  assert.match(bad.stdout, /ECHO-KEY/);
});

test('--self-red exits 0 and names every class proven', () => {
  const r = spawnSync(process.execPath, [CHECKER, '--self-red'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /SELF-RED: all 4 classes proven able to fail/);
});
