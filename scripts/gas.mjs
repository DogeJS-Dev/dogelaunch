// npm run gas: real gas used by each kind of transaction, measured on a throw-away anvil (prague rules) with
// script/Gas.s.sol. These are whole-transaction numbers (21000 base + calldata + execution), what a wallet pays.
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findTools, forgeEnv, PKG } from './tools.mjs';

const tools = findTools();
if (!tools) {
  console.log('dogelaunch: skipped gas report (forge/solc 0.8.30 not found; see scripts/setup.sh)');
  process.exit(0);
}
const PORT = Number(process.env.GAS_PORT || 8599);
const RPC = `http://127.0.0.1:${PORT}`;
const tmp = mkdtempSync(join(tmpdir(), 'os-gas-'));
const configOut = join(tmp, 'anvil.json');
const anvil = spawn(tools.anvil, ['--host', '127.0.0.1', '--port', String(PORT), '--hardfork', 'prague', '--silent',
  '--config-out', configOut], { stdio: 'ignore' });
process.on('exit', () => {
  anvil.kill('SIGTERM');
  rmSync(tmp, { recursive: true, force: true });
});

for (let i = 0; ; i++) {
  try {
    const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }) });
    if (r.ok) break;
  } catch {}
  if (i > 100) throw new Error('anvil did not start');
  await new Promise((r) => setTimeout(r, 100));
}

const keys = JSON.parse(readFileSync(configOut, 'utf8')).private_keys;
const env = { ...forgeEnv(tools), DEV_KEY_0: keys[0], DEV_KEY_1: keys[1] };
const run = spawnSync(tools.forge, ['script', 'script/Gas.s.sol:Gas', '--rpc-url', RPC, '--broadcast', '--slow'],
  { cwd: PKG, env, encoding: 'utf8' });
if (run.status !== 0) {
  console.error(run.stdout + run.stderr);
  process.exit(1);
}
const b = JSON.parse(readFileSync(join(PKG, 'broadcast', 'Gas.s.sol', '31337', 'run-latest.json'), 'utf8'));
const labels = [
  'deploy Park',
  'launch, no image, no buy',
  'launch, 4 KB image, no buy',
  'launch, 4 KB image + 280 B description + first buy',
  'buy (first trade of a pool)',
  'buy (pool already traded)',
  'buy (another pool, new holder)',
  'approve (token)',
  'sell (after approve)',
  'sellWithPermit',
  'approve (token)',
  'swap (two pools)',
];
if (b.receipts.length !== labels.length) throw new Error(`expected ${labels.length} receipts, got ${b.receipts.length}`);
console.log('| Transaction | Gas used |\n| --- | ---: |');
b.receipts.forEach((r, i) => {
  if (r.status !== '0x1') throw new Error(`${labels[i]} failed`);
  console.log(`| ${labels[i]} | ${Number(r.gasUsed).toLocaleString('en-US')} |`);
});
process.exit(0);
