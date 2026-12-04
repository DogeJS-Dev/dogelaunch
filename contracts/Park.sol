// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ParkToken} from "./ParkToken.sol";

/// @title Park
/// @notice A tiny launchpad and market. Anyone can launch a fixed-supply token; every token has one constant-product
///         pool against native DOGE with a virtual DOGE reserve. No owner, no admin, no upgrade. The trading fee is
///         fixed when the Park is deployed: part of it stays in the pool, and a fixed part (PROTOCOL_BPS) plus a
///         fixed launch fee (LAUNCH_FEE) is set aside for one fixed address (FEE_TO). None of these can ever change.
/// @dev Pricing side x = VIRTUAL_DOGE + realDoge, token side y = reserveToken. Outputs round down (in the pool's
///      favour), so k = x * y never decreases. Accounting uses stored reserves only, never address(this).balance.
///      The share for FEE_TO is only counted in `protocolFees` during trades and paid out by `collect` (anyone may
///      call it), so a trade never calls FEE_TO and FEE_TO can never block a trade.
contract Park {
    // ---------------------------------------------------------------- constants and immutables

    /// @notice Tokens minted per launch (all of them start in the pool).
    uint256 public constant TOTAL_SUPPLY = 1_000_000_000 * 1e18;
    /// @notice Largest image accepted by launch, in bytes.
    uint256 public constant MAX_IMAGE_BYTES = 8192;
    /// @notice Largest fee the constructor accepts, in basis points.
    uint256 public constant MAX_FEE_BPS = 300;

    /// @notice The virtual DOGE reserve every pool starts with (wei). Sets the starting price.
    uint256 public immutable VIRTUAL_DOGE;
    /// @notice The whole trading fee in basis points (1/10000). FEE_BPS - PROTOCOL_BPS of it stays in the pool.
    uint256 public immutable FEE_BPS;
    /// @notice The part of the trading fee, in basis points, set aside for FEE_TO (0..FEE_BPS).
    uint256 public immutable PROTOCOL_BPS;
    /// @notice DOGE (wei) charged for each launch and set aside for FEE_TO. Keeps the list free of mass spam.
    uint256 public immutable LAUNCH_FEE;
    /// @notice The only address `collect` ever pays.
    address public immutable FEE_TO;

    // ---------------------------------------------------------------- storage

    struct Pool {
        address creator; //       slot 0 (with launchedAt)
        uint64 launchedAt;
        uint64 launchBlock; //    slot 1 (with lastTradeAt and trades)
        uint64 lastTradeAt;
        uint32 trades;
        uint256 realDoge; //      slot 2
        uint256 reserveToken; //  slot 3
        uint256 volumeDoge; //    slot 4
    }

    /// @notice What the page reads for one token.
    struct Info {
        address token;
        address creator;
        string name;
        string symbol;
        uint64 launchedAt;
        uint64 launchBlock;
        uint256 realDoge;
        uint256 reserveToken;
        uint256 volumeDoge;
        uint32 trades;
        uint64 lastTradeAt;
    }

    mapping(address => Pool) private pools;
    address[] private tokens;
    bool private transient locked;
    /// @notice DOGE (wei) set aside for FEE_TO and not collected yet.
    uint256 public protocolFees;

    // ---------------------------------------------------------------- events and errors

    event Launched(address indexed token, address indexed creator, string name, string symbol, string description, bytes image);
    event Trade(
        address indexed token,
        address indexed trader,
        bool isBuy,
        uint256 dogeAmount,
        uint256 tokenAmount,
        uint256 realDoge,
        uint256 reserveToken
    );

    event Collected(address indexed to, uint256 amount);

    error BadVirtualDoge();
    error BadFee();
    error BadFeeTo();
    error LaunchFeeNotPaid(uint256 sent, uint256 launchFee);
    error Reentrancy();
    error UnknownToken();
    error SameToken();
    error Expired();
    error ZeroAmount();
    error ZeroOutput();
    error Slippage(uint256 amountOut, uint256 minAmountOut);
    error BadName();
    error BadSymbol();
    error DescriptionTooLong();
    error ImageTooLarge();
    error ExceedsReserve();
    error TransferFailed();
    error IndexOutOfRange();

    // ---------------------------------------------------------------- modifiers

    modifier nonReentrant() {
        if (locked) revert Reentrancy();
        locked = true;
        _;
        locked = false;
    }

    modifier notExpired(uint256 deadline) {
        if (deadline < block.timestamp) revert Expired();
        _;
    }

    // ---------------------------------------------------------------- constructor

    /// @param virtualDoge The virtual DOGE reserve every pool starts with, in wei (> 0).
    /// @param feeBps The whole trading fee in basis points, 0..300.
    /// @param protocolBps The part of it set aside for `feeTo`, 0..feeBps.
    /// @param launchFee DOGE (wei) charged per launch and set aside for `feeTo` (0 for none).
    /// @param feeTo Who `collect` pays. Must not be zero when `protocolBps` or `launchFee` is not zero.
    constructor(uint256 virtualDoge, uint256 feeBps, uint256 protocolBps, uint256 launchFee, address feeTo) {
        if (virtualDoge == 0) revert BadVirtualDoge();
        if (feeBps > MAX_FEE_BPS || protocolBps > feeBps) revert BadFee();
        if (feeTo == address(0) && (protocolBps != 0 || launchFee != 0)) revert BadFeeTo();
        VIRTUAL_DOGE = virtualDoge;
        FEE_BPS = feeBps;
        PROTOCOL_BPS = protocolBps;
        LAUNCH_FEE = launchFee;
        FEE_TO = feeTo;
    }

    // ---------------------------------------------------------------- collect

    /// @notice Pays everything set aside so far to FEE_TO. Anyone may call it; it can only ever pay FEE_TO.
    /// @return amount DOGE (wei) paid.
    function collect() external nonReentrant returns (uint256 amount) {
        amount = protocolFees;
        if (amount == 0) revert ZeroAmount();
        protocolFees = 0;
        (bool ok,) = FEE_TO.call{value: amount}("");
        if (!ok) revert TransferFailed();
        emit Collected(FEE_TO, amount);
    }

    // ---------------------------------------------------------------- launch

    /// @notice Launch a new token with its pool. The call must send at least LAUNCH_FEE; any DOGE above it buys the
    ///         first tokens for the caller.
    /// @dev The description and image are not stored: they are only emitted in the Launched event.
    /// @param name 1..32 bytes, no control characters.
    /// @param symbol 1..10 bytes, no control characters.
    /// @param description 0..280 bytes.
    /// @param image 0..MAX_IMAGE_BYTES bytes (a small WebP/PNG/JPEG).
    /// @param minTokensOut Least tokens the first buy must give (0 when no DOGE is sent).
    /// @return token The new token's address.
    function launch(
        string calldata name,
        string calldata symbol,
        string calldata description,
        bytes calldata image,
        uint256 minTokensOut
    ) external payable nonReentrant returns (address token) {
        if (!_validLabel(bytes(name), 32)) revert BadName();
        if (!_validLabel(bytes(symbol), 10)) revert BadSymbol();
        if (bytes(description).length > 280) revert DescriptionTooLong();
        if (image.length > MAX_IMAGE_BYTES) revert ImageTooLarge();
        uint256 launchFee = LAUNCH_FEE;
        if (msg.value < launchFee) revert LaunchFeeNotPaid(msg.value, launchFee);
        uint256 buyValue = msg.value - launchFee;
        if (launchFee != 0) protocolFees += launchFee;

        // The token's code is fixed (this contract deploys it), so this call cannot re-enter.
        token = address(new ParkToken(name, symbol));

        Pool storage p = pools[token];
        p.creator = msg.sender;
        p.launchedAt = uint64(block.timestamp);
        p.launchBlock = uint64(block.number);
        p.reserveToken = TOTAL_SUPPLY;
        tokens.push(token);

        emit Launched(token, msg.sender, name, symbol, description, image);

        if (buyValue > 0) {
            uint256 tokensOut = _buy(token, p, buyValue);
            if (tokensOut < minTokensOut) revert Slippage(tokensOut, minTokensOut);
            ParkToken(token).transfer(msg.sender, tokensOut);
        } else if (minTokensOut > 0) {
            revert Slippage(0, minTokensOut);
        }
    }

    // ---------------------------------------------------------------- trading

    /// @notice Buy tokens with the DOGE sent.
    /// @param token A token launched by this Park.
    /// @param minTokensOut Least tokens to receive, or the call reverts.
    /// @param deadline Last timestamp at which the trade may run.
    /// @return tokensOut Tokens sent to the caller.
    function buy(address token, uint256 minTokensOut, uint256 deadline)
        external
        payable
        nonReentrant
        notExpired(deadline)
        returns (uint256 tokensOut)
    {
        Pool storage p = _pool(token);
        if (msg.value == 0) revert ZeroAmount();
        tokensOut = _buy(token, p, msg.value);
        if (tokensOut < minTokensOut) revert Slippage(tokensOut, minTokensOut);
        ParkToken(token).transfer(msg.sender, tokensOut);
    }

    /// @notice Sell tokens for DOGE. The Park must have an allowance of at least `tokensIn`.
    /// @param token A token launched by this Park.
    /// @param tokensIn Tokens to sell.
    /// @param minDogeOut Least DOGE (wei) to receive, or the call reverts.
    /// @param deadline Last timestamp at which the trade may run.
    /// @return dogeOut DOGE (wei) sent to the caller.
    function sell(address token, uint256 tokensIn, uint256 minDogeOut, uint256 deadline)
        external
        nonReentrant
        notExpired(deadline)
        returns (uint256 dogeOut)
    {
        dogeOut = _sellFor(token, tokensIn, minDogeOut);
    }

    /// @notice Sell tokens for DOGE in one transaction, using an EIP-2612 permit for the allowance.
    /// @dev If the permit fails (for example someone already submitted it), the existing allowance is used.
    /// @param token A token launched by this Park.
    /// @param tokensIn Tokens to sell.
    /// @param minDogeOut Least DOGE (wei) to receive, or the call reverts.
    /// @param deadline Last timestamp at which the trade may run.
    /// @param permitDeadline The permit's deadline.
    /// @param v Permit signature v.
    /// @param r Permit signature r.
    /// @param s Permit signature s.
    /// @return dogeOut DOGE (wei) sent to the caller.
    function sellWithPermit(
        address token,
        uint256 tokensIn,
        uint256 minDogeOut,
        uint256 deadline,
        uint256 permitDeadline,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external nonReentrant notExpired(deadline) returns (uint256 dogeOut) {
        _pool(token); // never call an address that is not one of ours
        _tryPermit(token, tokensIn, permitDeadline, v, r, s);
        dogeOut = _sellFor(token, tokensIn, minDogeOut);
    }

    /// @notice Swap one Park token for another in one step: sell `tokenIn` for DOGE, buy `tokenOut` with it.
    /// @dev Both pools charge their fee. Emits two Trade events (sell, then buy). Uses the allowance on `tokenIn`.
    /// @param tokenIn The token to sell.
    /// @param tokensIn Tokens to sell.
    /// @param tokenOut The token to buy (not `tokenIn`).
    /// @param minTokensOut Least `tokenOut` to receive, or the call reverts.
    /// @param deadline Last timestamp at which the trade may run.
    /// @return tokensOut `tokenOut` sent to the caller.
    function swap(address tokenIn, uint256 tokensIn, address tokenOut, uint256 minTokensOut, uint256 deadline)
        external
        nonReentrant
        notExpired(deadline)
        returns (uint256 tokensOut)
    {
        tokensOut = _swap(tokenIn, tokensIn, tokenOut, minTokensOut);
    }

    /// @notice Swap with an EIP-2612 permit on `tokenIn` for the allowance.
    /// @dev If the permit fails (for example someone already submitted it), the existing allowance is used.
    /// @param tokenIn The token to sell.
    /// @param tokensIn Tokens to sell.
    /// @param tokenOut The token to buy (not `tokenIn`).
    /// @param minTokensOut Least `tokenOut` to receive, or the call reverts.
    /// @param deadline Last timestamp at which the trade may run.
    /// @param permitDeadline The permit's deadline.
    /// @param v Permit signature v.
    /// @param r Permit signature r.
    /// @param s Permit signature s.
    /// @return tokensOut `tokenOut` sent to the caller.
    function swapWithPermit(
        address tokenIn,
        uint256 tokensIn,
        address tokenOut,
        uint256 minTokensOut,
        uint256 deadline,
        uint256 permitDeadline,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external nonReentrant notExpired(deadline) returns (uint256 tokensOut) {
        _pool(tokenIn); // never call an address that is not one of ours
        _tryPermit(tokenIn, tokensIn, permitDeadline, v, r, s);
        tokensOut = _swap(tokenIn, tokensIn, tokenOut, minTokensOut);
    }

    // ---------------------------------------------------------------- views

    /// @notice Tokens a buy of `dogeIn` wei would give now.
    /// @param token A token launched by this Park.
    /// @param dogeIn DOGE in, wei (fee included).
    /// @return tokensOut Tokens out (0 for 0 in).
    function quoteBuy(address token, uint256 dogeIn) external view returns (uint256 tokensOut) {
        Pool storage p = _pool(token);
        tokensOut = _buyOut(p.realDoge, p.reserveToken, dogeIn);
    }

    /// @notice DOGE a sell of `tokensIn` would give the seller now (after every fee).
    /// @dev Reverts with ExceedsReserve for an amount larger than all tokens outside the pool could pay.
    /// @param token A token launched by this Park.
    /// @param tokensIn Tokens in (fee included).
    /// @return dogeOut DOGE out, wei (0 for 0 in).
    function quoteSell(address token, uint256 tokensIn) external view returns (uint256 dogeOut) {
        Pool storage p = _pool(token);
        (dogeOut,) = _sellOut(p.realDoge, p.reserveToken, tokensIn);
    }

    /// @notice `tokenOut` a swap of `tokensIn` of `tokenIn` would give now.
    /// @param tokenIn The token to sell.
    /// @param tokensIn Tokens in.
    /// @param tokenOut The token to buy (not `tokenIn`).
    /// @return tokensOut Tokens out.
    function quoteSwap(address tokenIn, uint256 tokensIn, address tokenOut) external view returns (uint256 tokensOut) {
        if (tokenIn == tokenOut) revert SameToken();
        Pool storage a = _pool(tokenIn);
        Pool storage b = _pool(tokenOut);
        (uint256 doge,) = _sellOut(a.realDoge, a.reserveToken, tokensIn);
        tokensOut = _buyOut(b.realDoge, b.reserveToken, doge);
    }

    /// @notice How many tokens have been launched.
    /// @return The count.
    function tokenCount() external view returns (uint256) {
        return tokens.length;
    }

    /// @notice The token launched at `index` (0 = first).
    /// @param index Position in launch order.
    /// @return The token address.
    function tokenAt(uint256 index) external view returns (address) {
        if (index >= tokens.length) revert IndexOutOfRange();
        return tokens[index];
    }

    /// @notice Everything the page shows for one token.
    /// @param token A token launched by this Park.
    /// @return The token's Info.
    function info(address token) external view returns (Info memory) {
        _pool(token);
        return _info(token);
    }

    /// @notice Info for up to `count` tokens starting at `start`, oldest first.
    /// @dev `count` is clamped to what exists. Reverts only if `start` > tokenCount.
    /// @param start First index.
    /// @param count Most entries to return.
    /// @return out The entries.
    function list(uint256 start, uint256 count) external view returns (Info[] memory out) {
        uint256 n = tokens.length;
        if (start > n) revert IndexOutOfRange();
        if (count > n - start) count = n - start;
        out = new Info[](count);
        for (uint256 i; i < count; ++i) {
            out[i] = _info(tokens[start + i]);
        }
    }

    /// @notice Whether `token` was launched by this Park.
    /// @param token Any address.
    /// @return True for a Park token.
    function isToken(address token) external view returns (bool) {
        return pools[token].creator != address(0);
    }

    // ---------------------------------------------------------------- internal: trading

    /// @dev Prices a buy, updates the pool and emits Trade. The caller sends the tokens.
    function _buy(address token, Pool storage p, uint256 dogeIn) private returns (uint256 tokensOut) {
        uint256 reserveToken = p.reserveToken;
        tokensOut = _buyOut(p.realDoge, reserveToken, dogeIn);
        if (tokensOut == 0) revert ZeroOutput();
        // FEE_TO's share is set aside; the rest of the fee stays in the pool with the DOGE that bought the tokens.
        uint256 cut = (dogeIn * PROTOCOL_BPS) / 10_000;
        if (cut != 0) protocolFees += cut;
        uint256 realDoge = p.realDoge + (dogeIn - cut);
        reserveToken -= tokensOut; // tokensOut < reserveToken always (x > 0)
        p.realDoge = realDoge;
        p.reserveToken = reserveToken;
        _record(p, dogeIn);
        emit Trade(token, msg.sender, true, dogeIn, tokensOut, realDoge, reserveToken);
    }

    /// @dev Prices a sell, updates the pool and emits Trade. The caller moves the tokens and the DOGE.
    function _sell(address token, Pool storage p, uint256 tokensIn) private returns (uint256 dogeOut) {
        if (tokensIn == 0) revert ZeroAmount();
        uint256 realDoge = p.realDoge;
        uint256 reserveToken = p.reserveToken;
        uint256 gross;
        (dogeOut, gross) = _sellOut(realDoge, reserveToken, tokensIn); // reverts if gross > realDoge
        if (dogeOut == 0) revert ZeroOutput();
        if (gross != dogeOut) protocolFees += gross - dogeOut; // FEE_TO's share, in DOGE
        realDoge -= gross;
        reserveToken += tokensIn;
        p.realDoge = realDoge;
        p.reserveToken = reserveToken;
        _record(p, dogeOut);
        emit Trade(token, msg.sender, false, dogeOut, tokensIn, realDoge, reserveToken);
    }

    function _sellFor(address token, uint256 tokensIn, uint256 minDogeOut) private returns (uint256 dogeOut) {
        Pool storage p = _pool(token);
        dogeOut = _sell(token, p, tokensIn);
        if (dogeOut < minDogeOut) revert Slippage(dogeOut, minDogeOut);
        // Interactions last: pull the tokens (our own token code, reverts without balance or allowance), then pay.
        ParkToken(token).transferFrom(msg.sender, address(this), tokensIn);
        (bool ok,) = msg.sender.call{value: dogeOut}("");
        if (!ok) revert TransferFailed();
    }

    function _swap(address tokenIn, uint256 tokensIn, address tokenOut, uint256 minTokensOut)
        private
        returns (uint256 tokensOut)
    {
        if (tokenIn == tokenOut) revert SameToken();
        Pool storage a = _pool(tokenIn);
        Pool storage b = _pool(tokenOut);
        uint256 doge = _sell(tokenIn, a, tokensIn);
        tokensOut = _buy(tokenOut, b, doge);
        if (tokensOut < minTokensOut) revert Slippage(tokensOut, minTokensOut);
        ParkToken(tokenIn).transferFrom(msg.sender, address(this), tokensIn);
        ParkToken(tokenOut).transfer(msg.sender, tokensOut);
    }

    function _tryPermit(address token, uint256 value, uint256 permitDeadline, uint8 v, bytes32 r, bytes32 s) private {
        // A failed permit is ignored: the transferFrom that follows needs the allowance anyway.
        try ParkToken(token).permit(msg.sender, address(this), value, permitDeadline, v, r, s) {} catch {}
    }

    /// @dev Counters are statistics only: they saturate instead of reverting, so they can never block a trade.
    function _record(Pool storage p, uint256 doge) private {
        uint256 vol = p.volumeDoge;
        unchecked {
            p.volumeDoge = vol + doge < vol ? type(uint256).max : vol + doge;
        }
        uint32 t = p.trades;
        if (t != type(uint32).max) p.trades = t + 1;
        p.lastTradeAt = uint64(block.timestamp);
    }

    // ---------------------------------------------------------------- internal: pricing (outputs round down)

    function _buyOut(uint256 realDoge, uint256 reserveToken, uint256 dogeIn) private view returns (uint256) {
        uint256 net = dogeIn - (dogeIn * FEE_BPS) / 10_000;
        return (reserveToken * net) / (VIRTUAL_DOGE + realDoge + net);
    }

    /// @dev The pool's part of the fee is taken in tokens (they stay in the pool); FEE_TO's part is taken from the
    ///      DOGE the pool pays. `gross` leaves the pool's reserve: `out` to the seller, `gross - out` set aside.
    function _sellOut(uint256 realDoge, uint256 reserveToken, uint256 tokensIn)
        private
        view
        returns (uint256 out, uint256 gross)
    {
        uint256 net = tokensIn - (tokensIn * (FEE_BPS - PROTOCOL_BPS)) / 10_000;
        gross = ((VIRTUAL_DOGE + realDoge) * net) / (reserveToken + net);
        // Cannot happen for tokens that exist (k never drops below VIRTUAL_DOGE * TOTAL_SUPPLY); checked anyway.
        if (gross > realDoge) revert ExceedsReserve();
        out = gross - (gross * PROTOCOL_BPS) / 10_000;
    }

    // ---------------------------------------------------------------- internal: misc

    function _pool(address token) private view returns (Pool storage p) {
        p = pools[token];
        if (p.creator == address(0)) revert UnknownToken();
    }

    function _info(address token) private view returns (Info memory) {
        Pool storage p = pools[token];
        return Info({
            token: token,
            creator: p.creator,
            name: ParkToken(token).name(),
            symbol: ParkToken(token).symbol(),
            launchedAt: p.launchedAt,
            launchBlock: p.launchBlock,
            realDoge: p.realDoge,
            reserveToken: p.reserveToken,
            volumeDoge: p.volumeDoge,
            trades: p.trades,
            lastTradeAt: p.lastTradeAt
        });
    }

    /// @dev 1..maxLen bytes, none below 0x20 and no 0x7f.
    function _validLabel(bytes calldata s, uint256 maxLen) private pure returns (bool) {
        uint256 len = s.length;
        if (len == 0 || len > maxLen) return false;
        for (uint256 i; i < len; ++i) {
            bytes1 c = s[i];
            if (c < 0x20 || c == 0x7f) return false;
        }
        return true;
    }
}
