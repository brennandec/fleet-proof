#!/usr/bin/env node
/**
 * FLEET-PROOF — preflight key-echo check (RULINGS 2026-11-24T18:14:59Z item c).
 *
 * A runbook is read by a person who runs what it says. One line that prints the key is a
 * leaked credential, not a typo. This checker reads a runbook file and refuses it, mechanically,
 * when any line would echo the API key into a terminal, a scrollback or a screenshot.
 *
 * It is a preflight gate, not a suggestion: `node scripts/check-no-key-echo.mjs <runbook>`
 * exits 0 on a clean runbook and 1 with every offending line numbered.
 *
 * Four classes, each proven able to fire by --self-red:
 *   ECHO-KEY   printenv/echo/printf of META_MODEL_API_KEY
 *   KEYCHAIN   security find-generic-password carrying -w or -g. Those are the value-printing
 *              flags. The harness reads the item into memory in src/harness.mjs, which is a
 *              capture, not a runbook line — a runbook needs neither flag.
 *   TRACE      set -x / set -o xtrace: the shell prints every command it runs, key included.
 *   DUMP       an environment dump (bare `env` piped or redirected, `export -p`).
 *
 * Usage:
 *   node scripts/check-no-key-echo.mjs <runbook.md>      # 0 clean, 1 findings, 2 usage
 *   node scripts/check-no-key-echo.mjs --self-red        # each class proven to fail
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const KEY = 'META_MODEL_API_KEY';

export const RULES = [
  {
    id: 'ECHO-KEY',
    why: 'prints the API key value where a terminal, scrollback or screenshot can hold it',
    re: new RegExp(`\\b(?:printenv|echo|printf)\\b[^|\\n]{0,40}\\$?\\{?${KEY}`, 'i'),
  },
  {
    id: 'KEYCHAIN',
    why: 'asks the Keychain for the secret itself; -w writes the value to stdout and -g prints ' +
         'generated attributes. The harness reads the item into memory in src/harness.mjs — a ' +
         'runbook line never needs either flag',
    re: /\bsecurity\s+find-generic-password\b[^\n]*\s-{1,2}[wg]\b|\bsecurity\s+find-generic-password\b[^\n]*\s-[a-z]*[wg]\b/i,
  },
  {
    id: 'TRACE',
    why: 'shell trace mode echoes every command it runs, so any command carrying the key is printed',
    re: /\bset\s+-[a-zA-Z]*x[a-zA-Z]*\b|\bset\s+-o\s+xtrace\b/i,
  },
  {
    id: 'DUMP',
    why: 'an environment dump prints every variable in the shell, the key among them',
    re: /\benv\s*(?:$|[|>])|\bexport\s+-[pP]\b/i,
  },
];

export function scanText(text) {
  const findings = [];
  String(text ?? '').split('\n').forEach((line, i) => {
    for (const rule of RULES) {
      const m = rule.re.exec(line);
      if (m) findings.push({ line: i + 1, rule: rule.id, why: rule.why, hit: m[0].slice(0, 120) });
    }
  });
  return findings;
}

export function scanFile(file) {
  return scanText(fs.readFileSync(file, 'utf8'));
}

// One fixture per class — each MUST be refused. The clean fixtures MUST pass.
export function fixtures() {
  return [
    { name: 'echo-key', clean: false, body: 'Check the key is present:\n`printenv META_MODEL_API_KEY` shows the value.\n' },
    { name: 'echo-key-quoted', clean: false, body: 'confirm it by echoing the variable: echo "$META_MODEL_API_KEY"\n' },
    { name: 'keychain-w', clean: false, body: 'read it: security find-generic-password -s fleet-proof -a meta-model-api-key -w\n' },
    { name: 'keychain-g', clean: false, body: 'security find-generic-password -g -s fleet-proof -a meta-model-api-key\n' },
    { name: 'trace', clean: false, body: 'to debug the block, add `set -x` at the top\n' },
    { name: 'trace-long', clean: false, body: 'set -o xtrace\nnode src/run.js fixtures/recorded-bug.json\n' },
    { name: 'dump', clean: false, body: 'show what the shell holds: env | sort\n' },
    { name: 'dump-export', clean: false, body: 'list the exported names with export -p\n' },
    { name: 'clean-presence', clean: true, body: [
      '| P2 | the key exists | presence only, the value never printed: `test -n "$META_MODEL_API_KEY" && echo PRESENT || echo ABSENT` | PRESENT |',
      '| P3 | OAuth markers absent | names only, values never printed | all unset |',
      'recorded demo: node src/run.js fixtures/recorded-bug.json',
      'the item exists: security find-generic-password -s fleet-proof -a meta-model-api-key',
    ].join('\n') },
    { name: 'clean-prose-env', clean: true, body: 'the runner reads the Keychain into its own process env only; nothing is exported to the shell\n' },
  ];
}

export function selfRed() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'key-echo-red-'));
  let allOk = true;
  for (const f of fixtures()) {
    const file = path.join(dir, `${f.name}.md`);
    fs.writeFileSync(file, f.body);
    const findings = scanFile(file);
    const red = findings.length > 0;
    const ok = red !== f.clean;
    if (!ok) allOk = false;
    console.log(`${ok ? 'OK   ' : 'NOT-OK'} (${f.name}): expected ${f.clean ? 'clean' : 'refused'}, got ${red ? `refused — ${findings.map((x) => x.rule).join(',')}` : 'clean'}`);
  }
  console.log(allOk
    ? `SELF-RED: all ${RULES.length} classes proven able to fail; clean fixtures pass`
    : 'SELF-RED: at least one class does not behave');
  return allOk;
}

// The CLI runs only when this file is executed, never when a test imports it — an
// unconditional exit() here would kill the importing test process.
export function runCLI(argv = process.argv.slice(2)) {
  const args = argv;
  if (args.includes('--self-red')) {
    return selfRed() ? 0 : 1;
  }
  const file = args.find((a) => !a.startsWith('--'));
  if (!file || !fs.existsSync(file)) {
    console.error('usage: node scripts/check-no-key-echo.mjs <runbook.md> | --self-red');
    return 2;
  }
  const findings = scanFile(file);
  if (findings.length === 0) {
    console.log(`CHECK-NO-KEY-ECHO: CLEAN — ${path.basename(file)} has no line that would echo the key`);
    return 0;
  }
  for (const f of findings) console.log(`KEY-ECHO line ${f.line} [${f.rule}]: ${f.hit} — ${f.why}`);
  console.log(`CHECK-NO-KEY-ECHO: REFUSED — ${findings.length} offending line(s) in ${path.basename(file)}`);
  return 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(runCLI());
}
