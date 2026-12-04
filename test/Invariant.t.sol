// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test, InvariantTest} from "./utils/Test.sol";
import {Park} from "../contracts/Park.sol";
import {ParkToken} from "../contracts/ParkToken.sol";
import {ForceSend} from "./utils/Actors.sol";

/// @dev The fuzzer calls these functions in random order with random inputs. Every action is a real user action
///      (launch, buy, sell, sell with permit, swap, swap with permit, transfer between holders), plus two hostile
///      ones: DOGE forced in with SELFDESTRUCT and tokens sent straight to the Park. Every call must succeed
///      (fail_on_revert = true), so each action skips itself when it would be a no-op (dust that rounds to zero).
contract Handler is Test {
    Park public immutable park;
    uint256 public immutable virtualDoge;
    uint256 internal constant SUPPLY = 1_000_000_000 ether;

    uint256[] internal keys;
    address[] public actors;
    address[] public tokens;

    uint256 public forced; // DOGE forced into the Park (not part of any pool)
    bool public kDecreased;
    bool public roundTripProfit;
    bool public donationAccepted;
    mapping(address => uint256) public lastK;
    mapping(bytes32 => uint256) public calls;

    constructor(Park p) {
        park = p;
        virtualDoge = p.VIRTUAL_DOGE();
        for (uint256 i = 1; i <= 4; ++i) {
            uint256 pk = uint256(keccak256(abi.encode("actor", i))) % 1e70 + 1;
            keys.push(pk);
            address a = vm.addr(pk);
            actors.push(a);
            vm.deal(a, 1e30);
        }
    }

    // ------------------------------------------------------------ helpers

    function actorCount() external view returns (uint256) {
        return actors.length;
    }

    function tokenCount() external view returns (uint256) {
        return tokens.length;
    }

    function _actor(uint256 seed) internal view returns (address, uint256) {
        uint256 i = seed % actors.length;
        return (actors[i], keys[i]);
    }

    function _k(address tok) internal view returns (uint256) {
        Park.Info memory i = park.info(tok);
        return (virtualDoge + i.realDoge) * i.reserveToken;
    }

    function _checkK(address tok) internal {
        uint256 k = _k(tok);
        if (k < lastK[tok]) kDecreased = true;
        lastK[tok] = k;
    }

    function _amountOf(address who, address tok, uint256 seed) internal view returns (uint256) {
        uint256 bal = ParkToken(tok).balanceOf(who);
        if (bal == 0) return 0;
        // Mix of "everything", "a fraction" and "a tiny amount".
        uint256 m = seed % 4;
        if (m == 0) return bal;
        if (m == 1) return bound(seed >> 8, 1, 1e6) <= bal ? bound(seed >> 8, 1, 1e6) : bal;
        return bound(seed >> 8, 1, bal);
    }

    function _sig(uint256 pk, address tok, uint256 value) internal view returns (uint8, bytes32, bytes32) {
        address owner = vm.addr(pk);
        bytes32 structHash = keccak256(
            abi.encode(
                keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)"),
                owner,
                address(park),
                value,
                ParkToken(tok).nonces(owner),
                block.timestamp
            )
        );
        return vm.sign(pk, keccak256(abi.encodePacked("\x19\x01", ParkToken(tok).DOMAIN_SEPARATOR(), structHash)));
    }

    // ------------------------------------------------------------ actions

    function launch(uint256 actorSeed, uint256 value) external {
        if (tokens.length >= 4) return;
        (address a,) = _actor(actorSeed);
        value = value % 3 == 0 ? 0 : bound(value, 1, 1e27);
        uint256 net = value - value * park.FEE_BPS() / 10_000;
        if (SUPPLY * net / (virtualDoge + net) == 0) value = 0; // a first buy that would get 0 tokens
        vm.prank(a);
        address tok = park.launch{value: value}("Fuzz", "FZ", "", "", 0);
        tokens.push(tok);
        lastK[tok] = _k(tok);
        calls["launch"]++;
    }

    function buy(uint256 actorSeed, uint256 tokenSeed, uint256 amount) external {
        if (tokens.length == 0) return;
        (address a,) = _actor(actorSeed);
        address tok = tokens[tokenSeed % tokens.length];
        amount = bound(amount, 1, amount % 5 == 0 ? 1e27 : 1e22);
        if (park.quoteBuy(tok, amount) == 0) return;
        vm.prank(a);
        park.buy{value: amount}(tok, 0, block.timestamp);
        _checkK(tok);
        calls["buy"]++;
    }

    function sell(uint256 actorSeed, uint256 tokenSeed, uint256 seed) external {
        if (tokens.length == 0) return;
        (address a,) = _actor(actorSeed);
        address tok = tokens[tokenSeed % tokens.length];
        uint256 amount = _amountOf(a, tok, seed);
        if (amount == 0 || park.quoteSell(tok, amount) == 0) return;
        vm.startPrank(a);
        ParkToken(tok).approve(address(park), amount);
        park.sell(tok, amount, 0, block.timestamp);
        vm.stopPrank();
        _checkK(tok);
        calls["sell"]++;
    }

    function sellWithPermit(uint256 actorSeed, uint256 tokenSeed, uint256 seed) external {
        if (tokens.length == 0) return;
        (address a, uint256 pk) = _actor(actorSeed);
        address tok = tokens[tokenSeed % tokens.length];
        uint256 amount = _amountOf(a, tok, seed);
        if (amount == 0 || park.quoteSell(tok, amount) == 0) return;
        (uint8 v, bytes32 r, bytes32 s) = _sig(pk, tok, amount);
        if (seed % 7 == 0) ParkToken(tok).permit(a, address(park), amount, block.timestamp, v, r, s); // front-run
        vm.prank(a);
        park.sellWithPermit(tok, amount, 0, block.timestamp, block.timestamp, v, r, s);
        _checkK(tok);
        calls["sellWithPermit"]++;
    }

    function swap(uint256 actorSeed, uint256 inSeed, uint256 outSeed, uint256 seed) external {
        if (tokens.length < 2) return;
        (address a, uint256 pk) = _actor(actorSeed);
        address tin = tokens[inSeed % tokens.length];
        address tout = tokens[outSeed % tokens.length];
        if (tin == tout) tout = tokens[(inSeed % tokens.length + 1) % tokens.length];
        uint256 amount = _amountOf(a, tin, seed);
        if (amount == 0 || park.quoteSell(tin, amount) == 0 || park.quoteSwap(tin, amount, tout) == 0) return;
        if (seed % 2 == 0) {
            vm.startPrank(a);
            ParkToken(tin).approve(address(park), amount);
            park.swap(tin, amount, tout, 0, block.timestamp);
            vm.stopPrank();
        } else {
            (uint8 v, bytes32 r, bytes32 s) = _sig(pk, tin, amount);
            vm.prank(a);
            park.swapWithPermit(tin, amount, tout, 0, block.timestamp, block.timestamp, v, r, s);
        }
        _checkK(tin);
        _checkK(tout);
        calls["swap"]++;
    }

    function roundTrip(uint256 actorSeed, uint256 tokenSeed, uint256 amount) external {
        if (tokens.length == 0) return;
        (address a,) = _actor(actorSeed);
        address tok = tokens[tokenSeed % tokens.length];
        amount = bound(amount, 1, 1e26);
        if (park.quoteBuy(tok, amount) == 0) return;
        vm.startPrank(a);
        uint256 got = park.buy{value: amount}(tok, 0, block.timestamp);
        if (park.quoteSell(tok, got) > 0) {
            ParkToken(tok).approve(address(park), got);
            uint256 back = park.sell(tok, got, 0, block.timestamp);
            if (back > amount) roundTripProfit = true;
        }
        vm.stopPrank();
        _checkK(tok);
        calls["roundTrip"]++;
    }

    function transfer(uint256 fromSeed, uint256 toSeed, uint256 tokenSeed, uint256 seed) external {
        if (tokens.length == 0) return;
        (address from,) = _actor(fromSeed);
        (address to,) = _actor(toSeed);
        address tok = tokens[tokenSeed % tokens.length];
        uint256 amount = _amountOf(from, tok, seed);
        vm.prank(from);
        ParkToken(tok).transfer(to, amount);
        calls["transfer"]++;
    }

    function donateTokens(uint256 actorSeed, uint256 tokenSeed, uint256 seed) external {
        if (tokens.length == 0) return;
        (address a,) = _actor(actorSeed);
        address tok = tokens[tokenSeed % tokens.length];
        uint256 amount = _amountOf(a, tok, seed);
        vm.prank(a);
        try ParkToken(tok).transfer(address(park), amount) {
            donationAccepted = true;
        } catch {}
        calls["donateTokens"]++;
    }

    function forceDoge(uint256 amount) external {
        amount = bound(amount, 1, 1e24);
        vm.deal(address(this), amount);
        new ForceSend{value: amount}(payable(address(park)));
        forced += amount;
        calls["forceDoge"]++;
    }

    function warp(uint256 secs) external {
        vm.warp(block.timestamp + bound(secs, 1, 1 days));
    }
}

/// @dev The five properties from the spec, checked after every call of every run.
abstract contract ParkInvariants is InvariantTest {
    uint256 internal constant SUPPLY = 1_000_000_000 ether;
    Park internal park;
    Handler internal handler;

    function _params() internal pure virtual returns (uint256 virtualDoge, uint256 feeBps);

    function setUp() public {
        (uint256 v, uint256 f) = _params();
        park = new Park(v, f, 0, 0, address(0));
        handler = new Handler(park);
        // Start with two tokens so trades happen from the first call.
        handler.launch(0, 1e24);
        handler.launch(1, 1e24);
        targetContract(address(handler));
    }

    /// (1) Park's DOGE balance == sum of realDoge over all pools (+ DOGE forced in, which no pool counts).
    function invariant_dogeAccounting() public view {
        uint256 sum;
        uint256 n = park.tokenCount();
        for (uint256 i; i < n; ++i) sum += park.info(park.tokenAt(i)).realDoge;
        vm.assertEq(address(park).balance, sum + handler.forced(), "balance == sum(realDoge) + forced");
    }

    /// (2) reserveToken == token.balanceOf(Park), and reserve + everyone else's tokens == TOTAL_SUPPLY.
    function invariant_tokenAccounting() public view {
        uint256 n = park.tokenCount();
        uint256 m = handler.actorCount();
        for (uint256 i; i < n; ++i) {
            ParkToken tok = ParkToken(park.tokenAt(i));
            uint256 reserve = park.info(address(tok)).reserveToken;
            vm.assertEq(reserve, tok.balanceOf(address(park)), "reserve == balanceOf(park)");
            uint256 outside;
            for (uint256 j; j < m; ++j) outside += tok.balanceOf(handler.actors(j));
            vm.assertEq(reserve + outside, SUPPLY, "reserve + holders == supply");
        }
        vm.assertFalse(handler.donationAccepted(), "tokens can't be sent to the Park directly");
    }

    /// (3) Selling every token outside the pool at once pays at most realDoge; a buy-then-sell never profits.
    function invariant_sellsWithinRealDoge() public view {
        uint256 n = park.tokenCount();
        for (uint256 i; i < n; ++i) {
            address tok = park.tokenAt(i);
            Park.Info memory info = park.info(tok);
            uint256 outside = SUPPLY - info.reserveToken;
            vm.assertLe(park.quoteSell(tok, outside), info.realDoge, "all outside tokens pay <= realDoge");
        }
        vm.assertFalse(handler.roundTripProfit(), "round trip profit");
    }

    /// (4) k = x * y never decreases.
    function invariant_kNeverDecreases() public view {
        vm.assertFalse(handler.kDecreased(), "k decreased");
        uint256 n = park.tokenCount();
        for (uint256 i; i < n; ++i) {
            Park.Info memory info = park.info(park.tokenAt(i));
            vm.assertGe((park.VIRTUAL_DOGE() + info.realDoge) * info.reserveToken, park.VIRTUAL_DOGE() * SUPPLY, "k >= k0");
        }
    }

    /// (5) If every holder sells everything (one by one), every sell goes through and the pool keeps >= 0 DOGE.
    function invariant_everyoneCanSellEverything() public {
        uint256 snap = vm.snapshotState();
        uint256 n = park.tokenCount();
        uint256 m = handler.actorCount();
        for (uint256 i; i < n; ++i) {
            address tok = park.tokenAt(i);
            for (uint256 j; j < m; ++j) {
                address a = handler.actors(j);
                uint256 bal = ParkToken(tok).balanceOf(a);
                if (bal == 0 || park.quoteSell(tok, bal) == 0) continue; // dust that is worth 0 wei
                vm.startPrank(a);
                ParkToken(tok).approve(address(park), bal);
                park.sell(tok, bal, 0, block.timestamp); // reverts (fails the run) if the pool cannot pay
                vm.stopPrank();
            }
        }
        uint256 sum;
        for (uint256 i; i < n; ++i) sum += park.info(park.tokenAt(i)).realDoge;
        vm.assertEq(address(park).balance, sum + handler.forced(), "after everyone sold");
        vm.revertToState(snap);
    }
}

contract InvariantDefault is ParkInvariants {
    function _params() internal pure override returns (uint256, uint256) {
        return (3000 ether, 100);
    }
}

contract InvariantNoFeeShallow is ParkInvariants {
    function _params() internal pure override returns (uint256, uint256) {
        return (1, 0); // worst case for rounding: no fee, 1 wei virtual reserve
    }
}

contract InvariantMaxFee is ParkInvariants {
    function _params() internal pure override returns (uint256, uint256) {
        return (1e30, 300);
    }
}
