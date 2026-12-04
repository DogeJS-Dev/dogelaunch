# DogeOS testnet deployment

| | |
| --- | --- |
| Network | DogeOS testnet "Chikyū", chain id 6281971, RPC https://rpc.testnet.dogeos.com/ |
| Park | `0x6268d131FDa3d293Cb9b89e3758295f7ff1c20Fc` |
| Deployed in block | 10035152 |
| Constructor | `VIRTUAL_DOGE` = 1000 DOGE, `FEE_BPS` = 100 (1%, all of it stays in each pool) |
| Explorer | https://dogeos-testnet.l2scan.co/address/0x6268d131FDa3d293Cb9b89e3758295f7ff1c20Fc |

This deployment is the **first version** of the Park: no `PROTOCOL_BPS`, no `LAUNCH_FEE`, no `FEE_TO` and no
`collect()`. Its source is [`Park.v1.sol`](Park.v1.sol) (the token, `contracts/ParkToken.sol`, has not changed).
The web app works with both versions: it asks the contract for the newer values and treats a contract that does not
answer as having none.

## How the code was compared

`Park.v1.sol` was compiled with the settings in `foundry.toml` (Solidity 0.8.30, EVM prague, optimizer 200 runs)
and its runtime code was compared, byte by byte, with `eth_getCode` of the address above on 2026-12-04:

- Same length (11,190 bytes), and identical everywhere except two kinds of place:
- the six spots where the constructor values (`VIRTUAL_DOGE`, `FEE_BPS`) are written into the code, and
- the 32-byte metadata hash at the very end. The compiler derives that hash from the exact source text, comments
  included. `Park.v1.sol` was restored from the current source by taking the later changes back out, and its comments
  are not byte-identical to the file that was deployed, so this hash differs. The instructions are the same.

To repeat it: copy this repository, replace `contracts/Park.sol` with `Park.v1.sol`, run `forge build`, and compare
`out/Park.sol/Park.json` (`deployedBytecode.object`) with the code on the network, ignoring the byte ranges in
`immutableReferences` and the last 53 bytes.

A second, unused Park with the same code and settings was deployed by accident in block 10035161 at
`0xe98b2d8e2eb41735d80e32e65877aa79892bc020`. The site does not use it.
