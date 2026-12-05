# Changelog

## 0.2.1

- Unlock, swap, create, restore and back up now use six clear PIN boxes (type, paste or backspace; a Show button; a link for longer PINs and passphrases). Unlocking in the swap box no longer waits for the fee estimate.

## 0.2.0 (2026-12-04)

- The app: a Coins page (every coin in one table with a small chart), plain chart readings with marks on the chart
  and a Simple mode, a line chart style, market cap and liquidity tiles, recent trades in the right column with
  explorer links, the ten top coins with a link to the rest, a live feed of trades, a shelf of your own coins, an
  About tour, a launch show with confetti and a share picture, hold-to-launch, sounds with a mute button, a `hidden`
  and `noPicture` list in config.js, and the DogeOS data fee in every fee estimate. The whole page scrolls.
- The contract: `PROTOCOL_BPS`, `LAUNCH_FEE`, `FEE_TO`, `protocolFees` and `collect()`: a fixed part of the trading
  fee and a fixed launch fee can be set aside for one fixed address. With both at 0 it behaves as before. The
  DogeOS testnet deployment is still the first version (see `deployments/dogeos-testnet/`).
- 117 contract tests and 59 app tests.

## 0.1.0 (2026-12-03)

- First version of the contracts for the launchpad and swap page (/os/): `Park` (launch, buy, sell, sell with permit,
  swap, quotes, lists) and `ParkToken` (fixed-supply ERC-20 with EIP-2612 permit). Solidity 0.8.30, EVM prague.
- Unit, fuzz and invariant tests (Foundry), compiled artifacts, a typed ABI module for the page, a local dev chain
  with sample data (`npm run chain`) and a gas table (`npm run gas`).
- Not audited. For the DogeOS testnet only.
- The DogeLaunch web app (`app/`, built with `npm run app:build`): coin list, candle
  chart, swap box, launch form and a small wallet (built-in, encrypted with a PIN, or the visitor's own EIP-1193
  wallet). Unit tests in `app-test/` (part of `npm test`), end-to-end test in `e2e/run.py`. One runtime dependency: viem.
