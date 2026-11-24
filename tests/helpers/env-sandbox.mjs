// Suite isolation (RULINGS 16:26:13Z item 2): no test ever reads the operator's shell env
// or the real pin. beginIsolatedEnv() saves every FLEET-PROOF-sensitive key, deletes them,
// and points FLEET_PROOF_PIN_FILE at a fresh temp path that does not exist; restoreIsolatedEnv()
// puts the operator's shell back exactly as it was. Used via beforeEach/afterEach in every
// test file, so the suite is 26/0 in a clean shell AND with FLEET_PROOF_LIVE=1 + a dummy key
// exported (deepseek2's measured failure shape).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SENSITIVE = [
  'FLEET_PROOF_LIVE',
  'FLEET_PROOF_RECORDED',
  'FLEET_PROOF_PIN_FILE',
  'FLEET_PROOF_SPEC_CWD',
  'META_MODEL_API_KEY',
  'META_MODEL_API_URL',
  'MUSE_CODE_OAUTH_TOKEN',
  'MUSE_CODE_SESSION',
  'MUSE_CODE_OAUTH',
];

let saved = null;
let tempPinDir = null;

export function beginIsolatedEnv() {
  saved = {};
  for (const k of SENSITIVE) {
    if (k in process.env) saved[k] = process.env[k];
    delete process.env[k];
  }
  // The pin path points at a temp dir whose pin file does not exist — no test can read the
  // real ~/.config/fleet-proof pin, and a test that wants a pin writes its own here.
  tempPinDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-isolated-pin-'));
  process.env.FLEET_PROOF_PIN_FILE = path.join(tempPinDir, 'allowed-key.sha256');
}

export function restoreIsolatedEnv() {
  for (const k of SENSITIVE) delete process.env[k];
  if (saved) for (const [k, v] of Object.entries(saved)) process.env[k] = v;
  saved = null;
  if (tempPinDir) {
    fs.rmSync(tempPinDir, { recursive: true, force: true });
    tempPinDir = null;
  }
}
