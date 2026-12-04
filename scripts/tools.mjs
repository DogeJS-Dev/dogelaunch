// Finds forge, anvil, cast and solc 0.8.30. Nothing is downloaded here: see scripts/setup.sh.
//
// Looked for, in order:
//   1. FORGE, ANVIL, CAST, SOLC (full paths), if set
//   2. $OS_TOOLS/foundry-v1.5.1/ and $OS_TOOLS/solc-0.8.30/solc   (OS_TOOLS defaults to ~/.cache-os)
//   3. forge, anvil, cast and solc on the PATH (solc must say 0.8.30)
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PKG = join(dirname(fileURLToPath(import.meta.url)), '..');
export const FOUNDRY_VERSION = 'v1.5.1';
export const SOLC_VERSION = '0.8.30';

const toolsDir = process.env.OS_TOOLS || join(homedir(), '.cache-os');

function onPath(name) {
  try {
    return execFileSync('sh', ['-c', `command -v ${name}`], { encoding: 'utf8' }).trim() || null;
  } catch {
    return null;
  }
}

function pick(envName, cached, name) {
  if (process.env[envName]) return existsSync(process.env[envName]) ? process.env[envName] : null;
  if (existsSync(cached)) return cached;
  return onPath(name);
}

function solcOk(path) {
  if (!path) return false;
  try {
    return execFileSync(path, ['--version'], { encoding: 'utf8' }).includes(`Version: ${SOLC_VERSION}+`);
  } catch {
    return false;
  }
}

/** @returns {{forge:string,anvil:string,cast:string,solc:string}|null} */
export function findTools() {
  const foundry = join(toolsDir, `foundry-${FOUNDRY_VERSION}`);
  const t = {
    forge: pick('FORGE', join(foundry, 'forge'), 'forge'),
    anvil: pick('ANVIL', join(foundry, 'anvil'), 'anvil'),
    cast: pick('CAST', join(foundry, 'cast'), 'cast'),
    solc: pick('SOLC', join(toolsDir, `solc-${SOLC_VERSION}`, 'solc'), 'solc'),
  };
  if (!t.forge || !t.anvil || !t.cast || !solcOk(t.solc)) return null;
  return t;
}

/** Environment for forge: the local compiler, never a download. */
export function forgeEnv(tools) {
  return { ...process.env, FOUNDRY_SOLC: tools.solc, FOUNDRY_OFFLINE: 'true' };
}
