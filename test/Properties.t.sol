// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Base} from "./utils/Base.sol";
import {Park} from "../contracts/Park.sol";
import {ParkToken} from "../contracts/ParkToken.sol";

/// @dev Fuzzed properties of single trades and short sequences, on the default parameters.
contract PropertiesTest is Base {
    ParkToken internal t;
    ParkToken internal u;

    function setUp() public override {
        super.setUp();
        t = _launch(alice, "Fuzz One", "F1");
        u = _launch(bob, "Fuzz Two", "F2");
        vm.deal(alice, 1e31);
        vm.deal(bob, 1e31);
        vm.deal(carol, 1e31);
    }

    /// @dev Puts the pool in some state that other people's trading could have left it in.
    function _prior(ParkToken tok, uint256 a, uint256 b) internal {
        a = bound(a, 0, 1e28);
        if (a > 0 && park.quoteBuy(address(tok), a) > 0) _buy(carol, tok, a);
        uint256 have = tok.balanceOf(carol);
        b = bound(b, 0, have);
        if (b > 0 && park.quoteSell(address(tok), b) > 0) _sell(carol, tok, b);
    }

    function testFuzz_buyMatchesQuoteAndFormula(uint256 a, uint256 b, uint256 dogeIn) public {
        _prior(t, a, b);
        dogeIn = bound(dogeIn, 1, 1e30);
        (uint256 d, uint256 r) = _reserves(t);
        uint256 net = dogeIn - dogeIn * FEE / 10_000;
        uint256 expected = r * net / (VIRTUAL + d + net);
        vm.assertEq(park.quoteBuy(address(t), dogeIn), expected, "quote == formula");
        if (expected == 0) {
            vm.prank(alice);
            vm.expectRevert(Park.ZeroOutput.selector);
            park.buy{value: dogeIn}(address(t), 0, block.timestamp);
            return;
        }
        uint256 k0 = _k(t);
        vm.assertEq(_buy(alice, t, dogeIn), expected, "buy == formula");
        vm.assertGe(_k(t), k0, "k never decreases (buy)");
        (uint256 d2, uint256 r2) = _reserves(t);
        vm.assertEq(d2, d + dogeIn, "realDoge += whole dogeIn");
        vm.assertEq(r2, r - expected, "reserve -= out");
        vm.assertGt(r2, 0, "reserve never empties");
    }

    function testFuzz_sellMatchesQuoteAndFormula(uint256 a, uint256 b, uint256 c, uint256 amount) public {
        _prior(t, a, b);
        c = bound(c, 1, 1e30);
        if (park.quoteBuy(address(t), c) == 0) return;
        _buy(alice, t, c);
        amount = bound(amount, 1, t.balanceOf(alice));
        (uint256 d, uint256 r) = _reserves(t);
        uint256 net = amount - amount * FEE / 10_000;
        uint256 expected = (VIRTUAL + d) * net / (r + net);
        vm.assertEq(park.quoteSell(address(t), amount), expected, "quote == formula");
        vm.assertLe(expected, d, "never more than realDoge");
        if (expected == 0) {
            vm.startPrank(alice);
            t.approve(address(park), amount);
            vm.expectRevert(Park.ZeroOutput.selector);
            park.sell(address(t), amount, 0, block.timestamp);
            vm.stopPrank();
            return;
        }
        uint256 k0 = _k(t);
        uint256 bal0 = alice.balance;
        vm.assertEq(_sell(alice, t, amount), expected, "sell == formula");
        vm.assertEq(alice.balance, bal0 + expected, "paid exactly");
        vm.assertGe(_k(t), k0, "k never decreases (sell)");
        vm.assertEq(address(park).balance, _realDogeSum(), "balance == sum realDoge");
    }

    function testFuzz_roundTripNeverProfits(uint256 a, uint256 b, uint256 dogeIn) public {
        _prior(t, a, b);
        dogeIn = bound(dogeIn, 1, 1e30);
        if (park.quoteBuy(address(t), dogeIn) == 0) return;
        uint256 got = _buy(alice, t, dogeIn);
        uint256 q = park.quoteSell(address(t), got);
        if (q == 0) return; // dust: a sell would revert, nothing comes back
        uint256 back = _sell(alice, t, got);
        vm.assertLe(back, dogeIn, "round trip never returns more than was put in");
    }

    function testFuzz_roundTripNeverProfitsNoFee(uint256 a, uint256 dogeIn) public {
        // The riskiest case for rounding: no fee at all, small virtual reserve.
        Park p0 = new Park(1 ether, 0, 0, 0, address(0));
        vm.prank(carol);
        address tok = p0.launch("NoFee", "NF", "", "", 0);
        a = bound(a, 0, 1e27);
        if (a > 0) {
            vm.prank(carol);
            p0.buy{value: a}(tok, 0, block.timestamp);
        }
        dogeIn = bound(dogeIn, 1, 1e27);
        if (p0.quoteBuy(tok, dogeIn) == 0) return; // would revert ZeroOutput (tested elsewhere)
        vm.startPrank(alice);
        uint256 got = p0.buy{value: dogeIn}(tok, 0, block.timestamp);
        ParkToken(tok).approve(address(p0), got);
        if (p0.quoteSell(tok, got) > 0) {
            uint256 back = p0.sell(tok, got, 0, block.timestamp);
            vm.assertLe(back, dogeIn, "no-fee round trip never profits");
        }
        vm.stopPrank();
        Park.Info memory i = p0.info(tok);
        vm.assertEq(address(p0).balance, i.realDoge, "balance == realDoge");
    }

    function testFuzz_swapEqualsSellThenBuy(uint256 a, uint256 b, uint256 c, uint256 amount) public {
        _prior(t, a, b);
        _prior(u, b, a);
        c = bound(c, 1 ether, 1e29);
        _buy(alice, t, c);
        amount = bound(amount, 1, t.balanceOf(alice));
        uint256 q = park.quoteSwap(address(t), amount, address(u));
        if (q == 0) return;

        uint256 snap = vm.snapshotState();
        uint256 doge = _sell(alice, t, amount);
        uint256 two = _buy(alice, u, doge);
        vm.revertToState(snap);

        vm.startPrank(alice);
        t.approve(address(park), amount);
        uint256 one = park.swap(address(t), amount, address(u), 0, block.timestamp);
        vm.stopPrank();
        vm.assertEq(one, two, "swap == sell + buy");
        vm.assertEq(one, q, "swap == quote");
    }

    function testFuzz_everyoneSellsEverything(uint256 a, uint256 b, uint256 c, uint256 order) public {
        a = bound(a, 1, 1e29);
        b = bound(b, 1, 1e29);
        c = bound(c, 1, 1e29);
        _buy(alice, t, a);
        if (park.quoteBuy(address(t), b) > 0) _buy(bob, t, b);
        if (park.quoteSell(address(t), t.balanceOf(alice) / 2) > 0) _sell(alice, t, t.balanceOf(alice) / 2);
        if (park.quoteBuy(address(t), c) > 0) _buy(carol, t, c);
        address[3] memory who = [alice, bob, carol];
        for (uint256 i; i < 3; ++i) {
            address w = who[(order % 3 + i) % 3];
            uint256 bal = t.balanceOf(w);
            if (bal == 0) continue;
            if (park.quoteSell(address(t), bal) == 0) continue; // dust that rounds to nothing stays with the holder
            _sell(w, t, bal);
        }
        (uint256 d, uint256 r) = _reserves(t);
        vm.assertEq(address(park).balance, d, "balance == realDoge");
        vm.assertEq(r + t.balanceOf(alice) + t.balanceOf(bob) + t.balanceOf(carol), SUPPLY, "supply");
        vm.assertGe(_k(t), VIRTUAL * SUPPLY, "k >= k0");
        emit log_named_uint("dust DOGE left in pool (wei)", d);
    }

    function _realDogeSum() internal view returns (uint256 s) {
        for (uint256 i; i < park.tokenCount(); ++i) s += park.info(park.tokenAt(i)).realDoge;
    }
}
