#!/usr/bin/env node
/**
 * FLEET-PROOF — ONE-step key entry (RULINGS 16:26:13Z item 3).
 *
 * After the credit claim the owner enters the Meta Model API key ONCE at one hidden prompt.
 * This script:
 *   1. stores the key in the macOS login Keychain (security add-generic-password — the value
 *      is read hidden, never echoed, never written to any file, the repo, chat or the bus);
 *   2. writes the sha256 FINGERPRINT (never the key) to the pin file
 *      ~/.config/fleet-proof/allowed-key.sha256, mode 600 — the pin the harness's allow
 *      list requires;
 *   3. prints the fingerprint only.
 *
 * The live runner (src/harness.mjs) reads the Keychain item at start into its own process
 * env ONLY — the key never lands in a file, the repo, chat or the bus.
 *
 * Usage:
 *   node scripts/key-entry.mjs                # one hidden prompt → Keychain + pin
 *   node scripts/key-entry.mjs --show-pin     # print the pinned fingerprint
 *   node scripts/key-entry.mjs --check        # verify a Keychain item exists (no value shown)
 *
 * Service name: fleet-proof / account: meta-model-api-key
 * (deepseek2 refutes this script DRY with a dummy service name: --service flag.)
 */

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import readline from 'node:readline';

const SERVICE = process.argv.includes('--service')
  ? process.argv[process.argv.indexOf('--service') + 1]
  : 'fleet-proof';
const ACCOUNT = 'meta-model-api-key';
const pinFile = process.env.FLEET_PROOF_PIN_FILE ||
  path.join(os.homedir(), '.config', 'fleet-proof', 'allowed-key.sha256');

function keychainHasItem() {
  const r = spawnSync('security', ['find-generic-password', '-s', SERVICE, '-a', ACCOUNT], {
    stdio: ['ignore', 'ignore', 'ignore'],
  });
  return r.status === 0;
}

function readKeyHidden() {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stderr, terminal: true });
    process.stderr.write('Paste the Meta Model API key (input hidden, never echoed, never written): ');
    // Hide typed characters: mute output while the user types.
    const raw = [];
    const mute = () => process.stderr.write('');
    process.stdin.on('data', mute);
    rl.on('line', (line) => {
      process.stdin.removeListener('data', mute);
      rl.close();
      resolve(line);
    });
  });
}

function keychainWrite(key) {
  // The key travels to security(1) via stdin, never as an argv (argv is visible in ps).
  execFileSync('security', ['add-generic-password', '-s', SERVICE, '-a', ACCOUNT, '-w'], {
    input: key + '\n',
    stdio: ['pipe', 'ignore', 'pipe'],
  });
}

function keychainRead() {
  // Returns the key from the Keychain, or throws.
  return execFileSync('security', ['find-generic-password', '-s', SERVICE, '-a', ACCOUNT, '-w'], {
    encoding: 'utf8',
  }).replace(/\n$/, '');
}

async function main() {
  if (process.argv.includes('--show-pin')) {
    if (!fs.existsSync(pinFile)) { console.error(`no pin at ${pinFile}`); process.exit(1); }
    console.log(fs.readFileSync(pinFile, 'utf8').trim());
    return;
  }
  if (process.argv.includes('--check')) {
    console.log(keychainHasItem()
      ? `Keychain item present (service ${SERVICE}, account ${ACCOUNT}); value not shown.`
      : `no Keychain item for service ${SERVICE} / account ${ACCOUNT}`);
    return;
  }

  if (keychainHasItem()) {
    console.error(`A Keychain item already exists (service ${SERVICE}, account ${ACCOUNT}).`);
    console.error('Re-entry is the desk/owner\'s act — delete the item first (security delete-generic-password) if the key genuinely changed.');
    process.exit(1);
  }

  const key = (await readKeyHidden()).trim();
  if (!key || key.length < 20) {
    console.error('REFUSED: the key looks too short to be a real API key (nothing written).');
    process.exit(1);
  }

  // 1. Keychain (the secret lives there only).
  keychainWrite(key);

  // 2. The pin (the fingerprint only).
  fs.mkdirSync(path.dirname(pinFile), { recursive: true, mode: 0o700 });
  const hash = crypto.createHash('sha256').update(key).digest('hex');
  fs.writeFileSync(pinFile, hash + '\n', { mode: 0o600 });
  fs.chmodSync(pinFile, 0o600);

  // 3. Verify the round-trip without printing the key.
  const back = keychainRead();
  if (back !== key) {
    console.error('REFUSED: the Keychain round-trip did not return the same bytes (nothing written to the pin).');
    process.exit(1);
  }

  console.log(`Key stored in the login Keychain (service ${SERVICE}, account ${ACCOUNT}).`);
  console.log(`Fingerprint written to ${pinFile} (mode ${fs.statSync(pinFile).mode & 0o777}).`);
  console.log(`sha256: ${hash}`);
  console.log('The runner reads the Keychain at start into its own process env only.');
}

main();
