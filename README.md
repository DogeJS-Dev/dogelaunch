# DogeLaunch

Launch a fun coin in one click and swap it for DOGE, on [DogeOS](https://dogejs.com/os/), a new network built on
Dogecoin. One static page and two small Solidity contracts. No server, no account, no owner.

**Try it: https://dogejs.com/os/dogelaunch/** (DogeOS testnet: every coin and every DOGE there is a test coin with
no value). About the project: https://dogejs.com/os/

![The DogeLaunch screen: the coin list, a price chart with plain readings, the swap box and recent trades](docs/images/trade.jpg)

Fun coins with no promised value. Not audited. Testnet only for now (see [Safety](#safety)).

## What is in it

| | |
| --- | --- |
| **Launch** | Name, ticker, optional description and picture, an optional first buy. Hold the button, confirm, done. Every coin is the same fixed template: 1,000,000,000 supply, no owner, no minting. |
| **Swap** | DOGE for a coin, a coin for DOGE, or one coin for another in one transaction. You see the least you will get before you confirm, and the full fee (network fee plus the rollup's data fee). |
| **Watch** | New / Trending / Top lists, a Coins page with every coin in one table, candle or line charts, recent trades with block-explorer links, and the latest trades across all coins. |
| **Chart readings** | Under each chart, calm words about what it is doing: five direction checks, momentum (RSI), position in its range, marks on the chart you can switch on and off, key levels, market cap and liquidity. Simple mode hides it all. It describes the chart as it is and is never advice. |
| **Wallet** | A built-in wallet (12 words, encrypted in the browser with a PIN) or the visitor's own wallet such as MyDoge or MetaMask (EIP-6963 / EIP-1193). |
| **Fun** | A launch show with confetti, a share picture drawn in the page, sounds made in the browser with a mute button in the top bar, and an About tour. |

| | | |
| --- | --- | --- |
| ![The Coins page](docs/images/coins.jpg) | ![The readings under the chart](docs/images/readings.jpg) | ![The launch form](docs/images/launch.jpg) |
| Every coin in one table, with its own small chart. | The chart in plain words. | Hold to launch. |

The pictures show sample coins on a local test chain.

## How a coin works

Every coin has one pool against DOGE inside one contract, the `Park`. A launch puts all 1,000,000,000 coins in the
pool. The pool prices with a constant product and a *virtual* DOGE reserve, so it has a price before anyone has put
DOGE in:

```
x = VIRTUAL_DOGE + realDoge      DOGE side (realDoge is the DOGE people actually paid in)
y = reserveToken                 coins still in the pool
spot price = x / y               DOGE per coin

buy  dogeIn:    fee = dogeIn * FEE_BPS / 10000
                tokensOut = y * (dogeIn - fee) / (x + dogeIn - fee)
                set aside  = dogeIn * PROTOCOL_BPS / 10000        (the rest of dogeIn goes into the pool)

sell tokensIn:  fee = tokensIn * (FEE_BPS - PROTOCOL_BPS) / 10000   (stays in the pool, as coins)
                gross = x * (tokensIn - fee) / (y + tokensIn - fee)
                set aside = gross * PROTOCOL_BPS / 10000
                dogeOut = gross - set aside
```

Outputs round down, in the pool's favour, so `x * y` never goes down. A swap between two coins is a sell and a buy
in one transaction (both fees apply).

### Fees

Five values are fixed in the constructor and can never change. There is no owner and no setter.

| Value | Meaning |
| --- | --- |
| `VIRTUAL_DOGE` | The virtual DOGE reserve every pool starts with. Sets the launch price and the market cap at launch. |
| `FEE_BPS` | The whole trading fee, 0 to 300 (hundredths of a percent). |
| `PROTOCOL_BPS` | The part of that fee set aside for `FEE_TO`, 0 to `FEE_BPS`. The rest stays in the coin's pool. |
| `LAUNCH_FEE` | DOGE charged for each launch and set aside for `FEE_TO`. It keeps mass spam off the list. |
| `FEE_TO` | The only address `collect()` ever pays. Anyone may call `collect()`. |

**On the DogeOS testnet today** the deployed contract is the first version, which has no set-aside and no launch
fee: launching costs only the network fee and the whole 1% stays in each coin's pool
(see [Deployments](#deployments)). **The plan for the real network**, when DogeOS has one: a small launch fee and
1% per trade, of which 0.5% stays in the pool and 0.5% goes to DogeJS development. The contract in `contracts/` can
do both; a deployment with `PROTOCOL_BPS = 0`, `LAUNCH_FEE = 0` behaves exactly like the first version.

## Interface

```solidity
function launch(string name, string symbol, string description, bytes image, uint256 minTokensOut) payable returns (address token);
function buy(address token, uint256 minTokensOut, uint256 deadline) payable returns (uint256 tokensOut);
function sell(address token, uint256 tokensIn, uint256 minDogeOut, uint256 deadline) returns (uint256 dogeOut);
function sellWithPermit(address token, uint256 tokensIn, uint256 minDogeOut, uint256 deadline,
                        uint256 permitDeadline, uint8 v, bytes32 r, bytes32 s) returns (uint256 dogeOut);
function swap(address tokenIn, uint256 tokensIn, address tokenOut, uint256 minTokensOut, uint256 deadline) returns (uint256 tokensOut);
function swapWithPermit(address tokenIn, uint256 tokensIn, address tokenOut, uint256 minTokensOut, uint256 deadline,
                        uint256 permitDeadline, uint8 v, bytes32 r, bytes32 s) returns (uint256 tokensOut);
function quoteBuy(address token, uint256 dogeIn) view returns (uint256);
function quoteSell(address token, uint256 tokensIn) view returns (uint256);
function quoteSwap(address tokenIn, uint256 tokensIn, address tokenOut) view returns (uint256);
function tokenCount() view returns (uint256);
function tokenAt(uint256 index) view returns (address);
function info(address token) view returns (Info);
function list(uint256 start, uint256 count) view returns (Info[]);
function isToken(address token) view returns (bool);
function collect() returns (uint256 amount);          // pays everything set aside to FEE_TO; anyone may call it
function protocolFees() view returns (uint256);       // DOGE set aside and not collected yet
// fixed at deployment: VIRTUAL_DOGE, FEE_BPS, PROTOCOL_BPS, LAUNCH_FEE, FEE_TO

event Launched(address indexed token, address indexed creator, string name, string symbol, string description, bytes image);
event Collected(address indexed to, uint256 amount);
event Trade(address indexed token, address indexed trader, bool isBuy, uint256 dogeAmount, uint256 tokenAmount,
            uint256 realDoge, uint256 reserveToken);
```

`Info` is `(token, creator, name, symbol, launchedAt, launchBlock, realDoge, reserveToken, volumeDoge, trades, lastTradeAt)`.
The description and image are not stored: read them from the `Launched` log in block `launchBlock`. A swap emits two
`Trade` events, the sell then the buy. Errors are custom errors; a slippage failure is `Slippage(amountOut, minAmountOut)`.

Notes for the page:

- `launch` checks: name 1 to 32 bytes, symbol 1 to 10 bytes, no control characters (below 0x20, and 0x7f) in either;
  description up to 280 bytes; image up to 8192 bytes. The call must send at least `LAUNCH_FEE`
  (`LaunchFeeNotPaid` otherwise); DOGE above it is the first buy. No first buy with `minTokensOut > 0` reverts.
- A permit for `sellWithPermit` / `swapWithPermit` must be signed for exactly `tokensIn`, spender = the Park,
  owner = the caller. If the permit fails (for example someone already submitted it), the existing allowance is used.
  A valid permit replaces any allowance the owner had given the Park, so only ask for one when the allowance is short.
- Tokens cannot be sent to the Park with `transfer`: that reverts. Selling is the only way tokens go back to the pool.
- `quoteSell` reverts with `ExceedsReserve` for an amount larger than all tokens outside the pool could ever pay.
  Quotes of 0 return 0. Unknown tokens revert with `UnknownToken` everywhere.
- Treat the image bytes as untrusted: show them only as an image of a type you checked from the first bytes (PNG,
  JPEG, WebP), never as SVG or HTML. Names and descriptions are untrusted text (they can be any UTF-8, including
  look-alike letters and right-to-left marks).

## The web app

`app/` is the page at dogejs.com/os/dogelaunch/: one static page, TypeScript, no framework, bundled to one ES module.
Runtime dependencies: `viem` and `qrcode-generator`. It talks only to the network's public RPC (and the visitor's
own wallet, if they use one). No analytics, no cookies, nothing sent to DogeJS.

| Path | What |
| --- | --- |
| `app/main.ts`, `app/ui/` | The screen: list, coin view and chart, readings, swap box, trades, launch form and show, wallet panel, About, setup. |
| `app/park.ts`, `app/logs.ts`, `app/rpc.ts`, `app/tx.ts` | Reading the contract, walking its logs, JSON-RPC, building and sending transactions (including the DogeOS data-fee estimate). |
| `app/quote.ts`, `app/candles.ts`, `app/study.ts` | The contract's price math mirrored exactly, candles from trades, and the plain chart readings. No DOM, fully unit-tested. |
| `app/wallet.ts`, `app/vault.ts` | The visitor's own wallet (EIP-6963), and the built-in wallet (PBKDF2 and AES-GCM in the browser). |
| `app/page/` | `index.html`, `app.css`, and `config.js`: the network, the Park address and its deploy block. |
| `shared/` | Two small DogeJS helpers the app uses: safe DOM building and QR codes. |
| `site-assets/` | The few pictures the page loads, copied next to the build so it works on its own. |

Names, descriptions and pictures of coins come from the chain and are treated as untrusted: text goes in as text
nodes, pictures are shown only as PNG, JPEG or WebP checked from their first bytes, never as SVG or HTML.
`config.js` has two lists, `hidden` and `noPicture`, for coins the site owner does not want to show; that only
affects this page, the coins stay on the network.

### Run it yourself

```sh
npm install
npm run app:build        # type-check and bundle into dist/os/dogelaunch/ (pictures into dist/images/)
npm run app:test         # the app's unit tests (no network)
python3 -m http.server 8080 --bind 127.0.0.1 --directory dist
```

Open http://127.0.0.1:8080/os/dogelaunch/ . The page reads `dist/os/dogelaunch/config.js`:

- To look at the public testnet deployment, set `park` and `deployBlock` there to the values under
  [Deployments](#deployments).
- With `park: ''` the page says "Opening soon". Opening it with `#setup` (not linked from anywhere) deploys a new
  Park from the connected wallet and prints the two lines to paste into `config.js`. It also has the Collect button
  for a deployment that sets fees aside.
- For a local chain: `sh scripts/setup.sh` once, `npm run chain`, then open
  `/os/dogelaunch/?dev&park=<the Park address it prints>`. `?dev` (chain 31337 on 127.0.0.1:8545) works only on
  localhost and 127.0.0.1.

`DOGELAUNCH_OUT=<folder>` builds somewhere else. `config.js` is only written when it is missing, so a rebuild never
overwrites yours. The end-to-end test (`npm run app:e2e`) needs Playwright for Python with Chromium and the Foundry
tools; it starts the local chain and a static server, makes a wallet, launches a coin and trades it, and checks
every step on chain.

## The contracts

- `contracts/Park.sol`: the launchpad and the market in one contract. One instance per network.
- `contracts/ParkToken.sol`: the token every launch creates. Plain ERC-20 with EIP-2612 permit, 1,000,000,000
  tokens, 18 decimals. It refuses transfers to the Park except through the Park's own functions.
- `artifacts/*.json` and `src/abi.ts`: the compiled `{ abi, bytecode }` and typed ABIs, rebuilt by `npm run build`.
- `test/`: unit, fuzz and invariant tests (Foundry, no forge-std). `script/`: sample data for the local chain and the
  gas table.

```sh
sh scripts/setup.sh   # once: Foundry v1.5.1 and solc 0.8.30 from GitHub releases into ~/.cache-os (outside the repo)
npm test              # contract tests, then the app's unit tests; skips the contract part if the tools are missing
npm run test:deep     # 20,000 fuzz runs per test, 1,000 invariant runs of 200 calls each (slow)
npm run build         # compile; rewrite artifacts/*.json and src/abi.ts (same output every time)
npm run chain         # local chain on 127.0.0.1:8545 with sample coins and trades; stays up until Ctrl+C
npm run gas           # gas used by real transactions on a throw-away local chain
```

Settings: Solidity 0.8.30 exactly, EVM `prague`, optimizer on with 200 runs, no Solidity dependencies. The tools can
also come from `FORGE`, `ANVIL`, `CAST` and `SOLC` (full paths), `OS_TOOLS` (another tools folder) or the `PATH`.
`npm run chain` uses anvil's well-known public test keys: never send real funds to them.

### Gas

Whole transactions on anvil with prague rules (`npm run gas`, a Park with no set-aside), including the 21,000 base
and the calldata:

| Transaction | Gas |
| --- | ---: |
| deploy Park | 2,700,870 |
| launch, no image | 787,406 |
| launch, 4 KB image | 870,159 |
| launch, 4 KB image, 280 B description and a first buy | 952,304 |
| buy (first trade of a pool) | 117,057 |
| buy (pool already traded) | 65,757 |
| sell (after a separate approve of 46,294) | 73,732 |
| sellWithPermit | 107,187 |
| swap | 127,336 |

Most of a launch is deploying the token contract (about 2.7 KB of code). On DogeOS, a rollup, each transaction also
pays a data fee for its bytes on Dogecoin, which is usually the bigger part: about 0.3 test DOGE for a launch with a
small picture when this was measured. That is why the app shrinks pictures to 64 by 64 pixels.

## Deployments

| Network | Park | Block | Version | Settings |
| --- | --- | ---: | --- | --- |
| DogeOS testnet "Chikyū" (chain id 6281971) | `0x6268d131FDa3d293Cb9b89e3758295f7ff1c20Fc` | 10035152 | first version | `VIRTUAL_DOGE` 1000 DOGE, `FEE_BPS` 100, no set-aside, no launch fee |

The first version's source is kept in [`deployments/dogeos-testnet/`](deployments/dogeos-testnet/), with how its
code was compared with what is on the network. There is no deployment on a real-money network.

## Safety

What the contracts can do:

- Create tokens. Each has exactly 1,000,000,000 tokens, all minted once to the Park at launch. There is no mint, no
  burn, no pause, no blacklist, no transfer fee and no owner in the token.
- Sell tokens from the pool for DOGE, and buy tokens back into the pool for DOGE, at the formula above.

What they cannot do:

- Nobody can change anything after deployment: no owner, no admin functions, no upgrade, no fee switch. The fee,
  the set-aside part, the launch fee and the receiving address are fixed in the constructor forever.
- The only money that goes to anyone but a seller is what the constructor fixed: `PROTOCOL_BPS` of each trade and
  `LAUNCH_FEE` per launch, counted in `protocolFees` and paid by `collect()` to `FEE_TO` only. With both set to 0
  (as on the first testnet deployment) nobody receives anything and the whole fee stays in the pool.
- DOGE leaves the Park only when someone sells tokens they own (to that seller), or through `collect()` (the
  set-aside amount, to `FEE_TO`). `collect()` can never touch a pool: pools and `protocolFees` are separate books. The Park only ever pulls
  tokens from the caller of the function, never from anyone else, even with an allowance or a permit.
- The Park only trades tokens it launched. Any other address is rejected before it is called.
- The Park does not accept plain DOGE transfers.

How it is kept safe:

- Every state-changing function has a reentrancy guard, updates its books before it moves tokens or DOGE, and sends
  DOGE last. Deadlines, zero amounts, unknown tokens and slippage all revert with custom errors.
- Outputs round down, so the product `x * y` of a pool never goes down. That is why a sell can never pay more than
  the DOGE really in the pool, even if every holder sells everything.
- The books use stored reserves only, never the contract's balance. DOGE forced in (for example by `SELFDESTRUCT`)
  is never counted and can never be paid out: the Park's balance is the sum of the pools' `realDoge`, plus
  `protocolFees`, plus any forced DOGE. Tokens cannot be sent to the Park directly, so each pool's `reserveToken` always equals the Park's balance
  of that token.
- Statistics (`trades`, `volumeDoge`) stop at their maximum instead of overflowing, so they can never block trading.
- A trade never calls `FEE_TO`: its share is only added to a counter. A `FEE_TO` that refuses money can make
  `collect()` fail, never a launch, buy, sell or swap.

Tested with unit tests for every function and revert path, permit tests with real signatures, reentrancy attempts
through the DOGE payout, fuzz tests of the formulas, round trips and swaps, and invariant tests of the five pool
properties under random sequences of launches, buys, sells, permit sells, swaps, transfers, forced DOGE and attempts
to send tokens to the Park, with three parameter sets (default, no fee with a 1 wei virtual reserve, 3% fee), plus
tests of the fee share, the launch fee and `collect()` (`test/Fees.t.sol`). 117 tests in all.

Known limits:

- **No outside audit.** These contracts are for the DogeOS testnet. Do not use them with real money.
- The built-in wallet of the web app keeps its key in the browser, encrypted with a PIN. It is only as safe as that
  PIN and that browser. It is meant for test coins.
- Prices move against people who trade after someone else in the same block (front-running). Use `minTokensOut` /
  `minDogeOut` and a short `deadline`; the page should set both.
- A launch has no deadline. Its first buy always gets the price of a fresh pool, so `minTokensOut` covers it.
- Amounts far beyond all the DOGE that exists (above about 10^50 wei) revert on overflow instead of trading.
- Selling a tiny amount that is worth less than 1 wei reverts (`ZeroOutput`) instead of taking the tokens for nothing.
- Any name, symbol, description or image can be launched, including copies of other tokens' names. The token
  address is the only identity.

## License

MIT. See [LICENSE](LICENSE). One exception: the rocket picture (`site-assets/images/world/mydoge-rocket.webp`) is
MyDoge's artwork, included so the page looks like the live one; it belongs to MyDoge and is not covered by the MIT
license. DogeJS is not affiliated with DogeOS, MyDoge or the Dogecoin Foundation.

Questions and reports: hello@dogejs.com · https://x.com/_dogejs · security reports: see [SECURITY.md](SECURITY.md).
