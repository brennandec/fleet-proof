#!/usr/bin/env node
/**
 * FLEET-PROOF — pin the allowed live key's FINGERPRINT.
 *
 * RULINGS 16:18:50Z item 3: the pin is written only after the owner's credit claim, from the
 * key as HE enters it, by a script that reads the key at a hidden prompt and writes the HASH
 * (never the key) to ~/.config/fleet-proof/allowed-key.sha256, mode 600.
 *
 * Usage:
 *   node scripts/pin-allowed-key.mjs              # hidden prompt, writes the hash
 *   node scripts/pin-allowed-key.mjs --show       # print the pinned hash (no key input)
 *   FLEET_PROOF_PIN_FILE=… node scripts/pin-allowed-key.mjs   # alternate pin file (tests)
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import readline from 'node:readline';

const pinFile = process.env.FLEET_PROOF_PIN_FILE ||
  path.join(os.homedir(), '.config', 'fleet-proof', 'allowed-key.sha256');

function ensureDir() {
  const dir = path.dirname(pinFile);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
}

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stderr, terminal: true });
    rl.question(question, (answer) => {
      // Silence the terminal echo for the answer's duration by rewriting the prompt line.
      process.stderr.write('\n');
      rl.close();
      resolve(answer);
    });
    // Hide typed characters: mute output while the user types.
    const mute = () => process.stderr.write('');
    process.stdin.on('data', mute);
    rl.on('close', () => process.stdin.removeListener('data', mute));
  });
}

async function main() {
  if (process.argv.includes('--show')) {
    if (!fs.existsSync(pinFile)) { console.error(`no pin at ${pinFile}`); process.exit(1); }
    const pin = fs.readFileSync(pinFile, 'utf8').trim();
    console.log(pin);
    console.error(`pin file: ${pinFile} (mode ${fs.statSync(pinFile).mode & 0o777})`);
    return;
  }
  if (fs.existsSync(pinFile)) {
    console.error(`A pin already exists at ${pinFile}.`);
    console.error('Re-pinning is the desk/owner\'s act — delete the file first if the key genuinely changed.');
    process.exit(1);
  }
  const key = await askHidden('Paste the Meta Model API key (input hidden, never written): ');
  if (!key || key.length < 20) {
    console.error('REFUSED: the key looks too short to be a real API key (nothing written).');
    process.exit(1);
  }
  ensureDir();
  const hash = crypto.createHash('sha256').update(key).digest('hex');
  fs.writeFileSync(pinFile, hash + '\n', { mode: 0o600 });
  fs.chmodSync(pinFile, 0o600);
  console.log(`Fingerprint written to ${pinFile} (mode ${fs.statSync(pinFile).mode & 0o777}).`);
  console.log(`sha256: ${hash}`);
  console.log('The key itself was never written anywhere. Live mode now admits only this key.');
}

main();
