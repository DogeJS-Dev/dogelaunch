import { describe, expect, it } from 'vitest';
import { domainSeparator, encodeAbiParameters, encodeErrorResult, keccak256, recoverTypedDataAddress, toHex } from 'viem';
import { mnemonicToAccount } from 'viem/accounts';
import { parkAbi } from '../src/abi';
import { plainError, revertReason } from '../app/park';
import { RpcError } from '../app/rpc';
import { permitTypedData } from '../app/wallet';

const TOKEN = '0xeEBe00Ac0756308ac4AaBfD76c05c4F3088B8883';
const PARK = '0x5FbDB2315678afecb367f032d93F642f64180aa3';

describe('permit typed data', () => {
  const acct = mnemonicToAccount('test test test test test test test test test test test junk');
  const p = { token: TOKEN, tokenName: 'Much Wow', owner: acct.address, spender: PARK, value: 123n, nonce: 0n, deadline: 2n ** 40n, chainId: 31337 };
  it("domain separator equals ParkToken's: keccak(DOMAIN_TYPEHASH, keccak(name), keccak('1'), chainid, token)", () => {
    const typehash = keccak256(toHex('EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)'));
    const want = keccak256(
      encodeAbiParameters(
        [{ type: 'bytes32' }, { type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }],
        [typehash, keccak256(toHex('Much Wow')), keccak256(toHex('1')), 31337n, TOKEN],
      ),
    );
    expect(domainSeparator({ domain: permitTypedData(p).domain })).toBe(want);
  });
  it('a signature recovers to the owner, with exactly the amount', async () => {
    const t = permitTypedData(p);
    const sig = await acct.signTypedData(t);
    expect(await recoverTypedDataAddress({ ...t, signature: sig })).toBe(acct.address);
    expect(t.message.value).toBe(123n);
    expect(t.message.spender).toBe(PARK);
  });
});

describe('errors in plain words', () => {
  it('decodes the Park custom errors', () => {
    const data = encodeErrorResult({ abi: parkAbi, errorName: 'Slippage', args: [1n, 2n] });
    expect(revertReason(data)).toMatch(/price moved/);
    expect(plainError(new RpcError('execution reverted', 3, data))).toMatch(/price moved/);
    expect(revertReason('0x')).toBeNull();
  });
  it('wallet refusals and network trouble', () => {
    expect(plainError({ code: 4001, message: 'User rejected the request.' })).toBe('You cancelled it in your wallet.');
    expect(plainError(new RpcError('The network is not answering', -1))).toMatch(/not answering/);
    expect(plainError(new RpcError('insufficient funds for gas * price + value', -32000))).toMatch(/Not enough DOGE/);
  });
});
