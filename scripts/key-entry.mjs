#!/usr/bin/env node
/**
 * FLEET-PROOF — ONE-step key entry, REPAIRED (RULINGS 16:44:07Z item 2).
 *
 * The ruled shape: `security` does the hidden read itself.
 *   (a) refuses unless stdin AND stdout are a TTY;
 *   (b) runs `security add-generic-password -s SERVICE -a ACCOUNT -w` with stdio inherited,
 *       so security prompts and hides input natively — the key never passes through node and
 *       never sits on argv;
 *   (c) then reads the item back with `security find-generic-password -s SERVICE -a ACCOUNT
 *       -w`, stdout captured into memory only, never printed; computes the sha256 and writes
 *       the pin (mode 600, refuse overwrite);
 * The mute code and every "never echoed" line without a mechanism behind it are removed.
 *
 * Usage:
 *   node scripts/key-entry.mjs                       # interactive (TTY required)
 *   node scripts/key-entry.mjs --service <name>      # dummy service for the dry refute
 *   node scripts/key-entry.mjs --show-pin            # print the pinned fingerprint
 *   node scripts/key-entry.mjs --check               # item presence, value never shown
 *
 * Service: fleet-proof · Account: meta-model-api-key (dummy service for dry runs: --service)
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

// D4: the --service value is sanitised BEFORE any path is derived from it — empty, slash
// or dots rejected; file names are built only from [A-Za-z0-9-].
// N1 (RULINGS 23:36:00Z): the sanitiser refuses with a ONE-LINE message on stderr and exit 4
// — never a stack trace. N2: any value starting with "-" is rejected (an option, not a name).
function fail4(message) {
  process.stderr.write(message + '\n');
  process.exit(4);
}
function sanitisedService(argv) {
  if (!argv.includes('--service')) return 'fleet-proof';
  const raw = argv[argv.indexOf('--service') + 1];
  if (raw === undefined || !raw.trim()) fail4('REFUSED (exit 4): --service is empty.');
  if (raw.startsWith('-')) fail4(`REFUSED (exit 4): --service must not start with "-": ${raw}`);
  if (/[/\\.]/.test(raw)) fail4(`REFUSED (exit 4): --service must not hold a slash or dots: ${raw}`);
  if (!/^[A-Za-z0-9-]+$/.test(raw)) fail4(`REFUSED (exit 4): --service may use only [A-Za-z0-9-]: ${raw}`);
  return raw;
}
const SERVICE = sanitisedService(process.argv);
const ACCOUNT = 'meta-model-api-key';
// D4: a dummy --service run must never touch the real pin path — the pin goes beside the
// dummy Keychain item unless the operator overrides the path explicitly.
const pinFile = process.env.FLEET_PROOF_PIN_FILE ||
  (process.argv.includes('--service')
    ? path.join(os.homedir(), '.config', 'fleet-proof',
        `allowed-key-${process.argv[process.argv.indexOf('--service') + 1]}.sha256`)
    : path.join(os.homedir(), '.config', 'fleet-proof', 'allowed-key.sha256'));

function die(msg) {
  process.stderr.write(msg + '\n');
  process.exit(1);
}

// (a) TTY guard — the script must be interactive or it refuses loudly.
if (!process.stdin.isTTY || !process.stdout.isTTY) {
  die('REFUSED: key entry requires an interactive terminal (stdin and stdout must be a TTY). ' +
      'Run it in a real terminal — in a pipe the prompt is swallowed and the key would echo.');
}

function keychainHasItem() {
  const r = spawnSync('security', ['find-generic-password', '-s', SERVICE, '-a', ACCOUNT], {
    stdio: ['ignore', 'ignore', 'ignore'],
  });
  return r.status === 0;
}

function keychainReadToMemory() {
  // (c) read-back: stdout captured into memory only, never printed.
  const r = spawnSync('security', ['find-generic-password', '-s', SERVICE, '-a', ACCOUNT, '-w'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (r.status !== 0) return null;
  return r.stdout.replace(/\n$/, '');
}

async function main() {
  if (process.argv.includes('--show-pin')) {
    if (!fs.existsSync(pinFile)) die(`no pin at ${pinFile}`);
    console.log(fs.readFileSync(pinFile, 'utf8').trim());
    return;
  }
  if (process.argv.includes('--check')) {
    console.log(keychainHasItem()
      ? `Keychain item present (service ${SERVICE}, account ${ACCOUNT}); value not shown.`
      : `no Keychain item for service ${SERVICE} / account ${ACCOUNT}`);
    return;
  }

  // D3: refuse BEFORE the Keychain write when a pin file exists — clean message, exit 3,
  // never a stack trace. The overwrite refusal happens before security is invoked at all.
  if (fs.existsSync(pinFile)) {
    process.stderr.write(`REFUSED (exit 3): a pin file already exists at ${pinFile}.\n` +
      'Re-entry is the desk/owner\u2019s act — delete that file first if the key genuinely changed.\n' +
      'Nothing was written to the Keychain or to the pin.\n');
    process.exit(3);
  }
  if (keychainHasItem()) {
    process.stderr.write(`REFUSED (exit 3): a Keychain item already exists (service ${SERVICE}, account ${ACCOUNT}).\n` +
      'Re-entry is the desk/owner\u2019s act — delete the item first (security delete-generic-password) if the key genuinely changed.\n' +
      'Nothing was written.\n');
    process.exit(3);
  }

  // (b) `security` does the hidden read: stdio inherited so its own prompt shows and the
  // input is hidden natively. The key never passes through node and never sits on argv.
  // (The confirm round comes from security's own "retype" prompt on this OS build.)
  const add = spawnSync('security', ['add-generic-password', '-s', SERVICE, '-a', ACCOUNT, '-w'], {
    stdio: 'inherit',
  });
  if (add.status !== 0) {
    die(`REFUSED: security exited ${add.status} — nothing written.`);
  }

  // (c) read the item back (memory only), compute the fingerprint, write the pin (mode 600,
  // refuse overwrite).
  const key = keychainReadToMemory();
  if (!key || key.length < 20) {
    die('REFUSED: the stored item looks too short to be a real API key (the pin was not written).');
  }
  fs.mkdirSync(path.dirname(pinFile), { recursive: true, mode: 0o700 });
  const hash = crypto.createHash('sha256').update(key).digest('hex');
  fs.writeFileSync(pinFile, hash + '\n', { mode: 0o600, flag: 'wx' }); // D3: wx refuses an existing pin
  fs.chmodSync(pinFile, 0o600);


  console.log(`Key stored in the login Keychain (service ${SERVICE}, account ${ACCOUNT}).`);
  console.log(`Fingerprint written to ${pinFile} (mode ${fs.statSync(pinFile).mode & 0o777}).`);
  console.log(`sha256: ${hash}`);
  console.log('The runner reads the Keychain at start into its own process env only.');
}

main();
