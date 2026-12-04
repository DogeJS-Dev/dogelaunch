// Regenerates quote-vectors.json from the real contract on a throw-away anvil (port 8546): `anvil --port 8546 --hardfork prague`, then `npx tsx app-test/fixtures/gen-quote-vectors.mts > app-test/fixtures/quote-vectors.json` from packages/os.
import { createPublicClient, createWalletClient, http, parseEther } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { anvil } from 'viem/chains';
import { parkAbi, parkBytecode } from '../../src/abi';
const chain = { ...anvil, rpcUrls: { default: { http: ['http://127.0.0.1:8546'] } } };
const acct = privateKeyToAccount('0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80');
const pub = createPublicClient({ chain, transport: http() });
const w = createWalletClient({ chain, transport: http(), account: acct });
await pub.request({ method: 'anvil_setBalance' as any, params: [acct.address, '0x' + (10n**30n).toString(16)] as any });
const out: any[] = [];
for (const [vd, fee] of [[parseEther('1000'), 100n], [parseEther('3000'), 300n], [1n, 0n], [parseEther('7'), 37n]] as const) {
  const h = await w.deployContract({ abi: parkAbi, bytecode: parkBytecode, args: [vd, fee, 0n, 0n, '0x0000000000000000000000000000000000000000'] });
  const park = (await pub.waitForTransactionReceipt({ hash: h })).contractAddress!;
  const lh = await w.writeContract({ address: park, abi: parkAbi, functionName: 'launch', args: ['T', 'T', '', '0x', 0n] });
  await pub.waitForTransactionReceipt({ hash: lh });
  const token = await pub.readContract({ address: park, abi: parkAbi, functionName: 'tokenAt', args: [0n] });
  const buys = vd === 1n ? [1n, 10n**18n, 5n*10n**21n] : [parseEther('0.5'), parseEther('123.456789'), parseEther('2500')];
  for (let step = 0; step <= buys.length; step++) {
    const info: any = await pub.readContract({ address: park, abi: parkAbi, functionName: 'info', args: [token] });
    const amounts = [0n, 1n, 99n, 100n, 101n, 9999n, 10000n, 12345n, 10n**15n, parseEther('1'), parseEther('3.14159'), parseEther('1000'), parseEther('1000000'), 10n**40n];
    for (const a of amounts) {
      const qb = await pub.readContract({ address: park, abi: parkAbi, functionName: 'quoteBuy', args: [token, a] });
      let qs: string | null;
      try { qs = String(await pub.readContract({ address: park, abi: parkAbi, functionName: 'quoteSell', args: [token, a] })); } catch { qs = null; }
      out.push({ vd: String(vd), fee: String(fee), realDoge: String(info.realDoge), reserveToken: String(info.reserveToken), amount: String(a), buy: String(qb), sell: qs });
    }
    if (step < buys.length) await pub.waitForTransactionReceipt({ hash: await w.writeContract({ address: park, abi: parkAbi, functionName: 'buy', args: [token, 0n, 2n**60n], value: buys[step]! }) });
  }
}
console.log(JSON.stringify(out));
