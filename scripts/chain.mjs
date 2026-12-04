// npm run chain: a local development chain for the web page.
//
// Starts anvil on 127.0.0.1:8545 (chain id 31337), deploys the Park (VIRTUAL_DOGE = 3000 DOGE, FEE_BPS = 100),
// launches three sample tokens with some buys, sells, a permit sell and a swap from several accounts
// (script/Dev.s.sol), prints the addresses and the funded dev accounts, writes them to .dev-chain.json and keeps
// running until you stop it (Ctrl+C).
//
// The keys are anvil's well-known test keys (from the public "test test ... junk" mnemonic). Never send real
// funds to them.
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, openSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findTools, forgeEnv, PKG } from './tools.mjs';

const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT || 8545);
const RPC = `http://${HOST}:${PORT}`;
const CHAIN_ID = 31337;

const tools = findTools();
if (!tools) {
  console.error('forge, anvil, cast and solc 0.8.30 are needed: see scripts/setup.sh');
  process.exit(1);
}

async function rpc(method, params = []) {
  const res = await fetch(RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const j = await res.json();
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result;
}

try {
  await rpc('eth_chainId');
  console.error(`Something is already answering on ${RPC}. Stop it first (or set PORT=...).`);
  process.exit(1);
} catch {
  // nothing there: good
}

const now = Math.floor(Date.now() / 1000);
const tmp = mkdtempSync(join(tmpdir(), 'os-chain-'));
const configOut = join(tmp, 'anvil.json');
const logFile = join(tmp, 'anvil.log');
const logFd = openSync(logFile, 'a');
// anvil logs to a file: a pipe would fill up while forge runs below and stall anvil.
const anvil = spawn(
  tools.anvil,
  ['--host', HOST, '--port', String(PORT), '--chain-id', String(CHAIN_ID), '--accounts', '10', '--balance', '10000',
    '--hardfork', 'prague', '--config-out', configOut, '--timestamp', String(now - 3 * 3600)],
  { stdio: ['ignore', logFd, logFd] },
);
const anvilLog = () => {
  try {
    return readFileSync(logFile, 'utf8').slice(-2000);
  } catch {
    return '';
  }
};

let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  anvil.kill('SIGTERM');
  rmSync(tmp, { recursive: true, force: true });
  process.exit(code);
}
process.on('exit', () => anvil.kill('SIGTERM')); // never leave anvil behind, whatever happens
process.on('uncaughtException', (e) => {
  console.error(e);
  stop(1);
});
process.on('unhandledRejection', (e) => {
  console.error(e);
  stop(1);
});
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
anvil.on('exit', (code) => {
  if (stopping) return;
  console.error(`anvil stopped (exit ${code})\n${anvilLog()}`);
  stopping = true;
  process.exit(1);
});

for (let i = 0; ; i++) {
  try {
    await rpc('eth_chainId');
    break;
  } catch {
    if (i > 100) {
      console.error(`anvil did not start\n${anvilLog()}`);
      stop(1);
    }
    await new Promise((r) => setTimeout(r, 100));
  }
}

const cfg = JSON.parse(readFileSync(configOut, 'utf8'));
const accounts = cfg.available_accounts.map((address, i) => ({ address, privateKey: cfg.private_keys[i] }));

// Spread the sample trades over the last few hours (one block every 10 minutes) so charts have something to show,
// then let the chain follow the wall clock again.
await rpc('anvil_setBlockTimestampInterval', [600]);

const env = forgeEnv(tools);
for (let i = 0; i < 5; i++) env[`DEV_KEY_${i}`] = accounts[i].privateKey;
const run = spawnSync(
  tools.forge,
  ['script', 'script/Dev.s.sol:Dev', '--rpc-url', RPC, '--broadcast'],
  { cwd: PKG, env, encoding: 'utf8' },
);
if (run.status !== 0) {
  console.error(run.stdout + run.stderr);
  stop(1);
}

await rpc('anvil_removeBlockTimestampInterval');
await rpc('evm_setNextBlockTimestamp', [Math.max(Math.floor(Date.now() / 1000), Number((await rpc('eth_getBlockByNumber', ['latest', false])).timestamp) + 1)]);
await rpc('evm_mine');

const broadcast = JSON.parse(readFileSync(join(PKG, 'broadcast', 'Dev.s.sol', String(CHAIN_ID), 'run-latest.json'), 'utf8'));
const deployTx = broadcast.transactions.find((t) => t.transactionType === 'CREATE' && t.contractName === 'Park');
const park = execFileSync(tools.cast, ['to-check-sum-address', deployTx.contractAddress], { encoding: 'utf8' }).trim();
const deployBlock = Number(broadcast.receipts.find((r) => r.transactionHash === deployTx.hash).blockNumber);

const cast = (...args) => execFileSync(tools.cast, [...args, '--rpc-url', RPC], { encoding: 'utf8' }).trim();
const count = Number(cast('call', park, 'tokenCount()(uint256)'));
const tokens = [];
for (let i = 0; i < count; i++) {
  const address = cast('call', park, 'tokenAt(uint256)(address)', String(i));
  const name = JSON.parse(cast('call', address, 'name()(string)'));
  const symbol = JSON.parse(cast('call', address, 'symbol()(string)'));
  tokens.push({ address, name, symbol });
}
const block = Number(await rpc('eth_blockNumber'));

const out = {
  chainId: CHAIN_ID,
  rpcUrl: RPC,
  park,
  virtualDoge: '3000000000000000000000',
  feeBps: 100,
  deployBlock,
  tokens,
  accounts,
  note: "anvil's well-known test keys. Local use only: never send real funds to these addresses.",
};
writeFileSync(join(PKG, '.dev-chain.json'), JSON.stringify(out, null, 2) + '\n');

console.log(`
Local DogeOS-like dev chain is running.
  RPC        ${RPC}   (chain id ${CHAIN_ID}, ${block} blocks)
  Park       ${park}   (VIRTUAL_DOGE 3000 DOGE, fee 1%)
${tokens.map((t) => `  ${t.symbol.padEnd(10)} ${t.address}   ${t.name}`).join('\n')}

Funded dev accounts (10000 DOGE each at start; well-known anvil test keys, local use only):
${accounts.map((a, i) => `  ${String(i).padStart(2)}  ${a.address}  ${a.privateKey}`).join('\n')}

Written to .dev-chain.json. Press Ctrl+C to stop.`);
