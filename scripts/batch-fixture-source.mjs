import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { SHIM } from './probe-shim.mjs';

export function fixtureSource(fixture, root, env = process.env) {
  const repository = fixture.sourceRepository || 'requests';
  if (repository === 'requests') return { repository, clone: env.FLEET_PROOF_S1_REAL || path.join(os.homedir(), 'src', 'fleet-proof-requests') };
  if (repository === 'flask') return { repository, clone: env.FLEET_PROOF_FLASK_CLONE || path.join(root, '.scratch', 'history-sources', 'flask') };
  throw new Error(`unknown fixture repository: ${repository}`);
}

export function fixtureCommand(command, shim) {
  if (!shim) return command;
  const prefix = `${SHIM} && `;
  if (!command.startsWith(prefix)) throw new Error('fixture shim does not match the known shim');
  return command.slice(prefix.length);
}

export function fixtureEnvironment(fixture, root, env = process.env) {
  const names = [...new Set([...String(fixture.command || '').matchAll(/(?:^|\/)(\.venv-p33-8(?:-flask-(?:legacy|old))?)\/bin\/python\b/g)].map((match) => match[1]))];
  if (names.length !== 1) throw new Error('fixture environment must name exactly one in-tree interpreter');
  const bin = path.join(root, names[0], 'bin');
  try { fs.accessSync(path.join(bin, 'python'), fs.constants.X_OK); }
  catch { throw new Error(`fixture environment interpreter not executable: ${bin}`); }
  return { ...env, PATH: `${bin}${path.delimiter}${env.PATH || ''}`, PYTHONDONTWRITEBYTECODE: '1' };
}
