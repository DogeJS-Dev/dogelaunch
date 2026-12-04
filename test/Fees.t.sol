// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "./utils/Test.sol";
import {Park} from "../contracts/Park.sol";
import {ParkToken} from "../contracts/ParkToken.sol";

/// @dev The fixed fee share for FEE_TO and the launch fee: 1% trading fee of which 0.5% is set aside, 5 DOGE a launch.
contract FeesTest is Test {
    uint256 internal constant VIRTUAL = 1000 ether;
    uint256 internal constant LAUNCH = 5 ether;
    Park internal park;
    address internal feeTo = address(0xFEE70);
    address internal alice = address(0xA11CE);
    address internal bob = address(0xB0B);
    uint256 internal soon;

    function setUp() public {
        park = new Park(VIRTUAL, 100, 50, LAUNCH, feeTo);
        vm.deal(alice, 1_000_000 ether);
        vm.deal(bob, 1_000_000 ether);
        vm.warp(1_800_000_000);
        soon = block.timestamp + 1 hours;
    }

    function _launch(address who, uint256 buy) internal returns (ParkToken t) {
        vm.prank(who);
        t = ParkToken(park.launch{value: LAUNCH + buy}("Much Wow", "WOW", "", "", 0));
    }

    function _sum(ParkToken[] memory ts) internal view returns (uint256 s) {
        for (uint256 i; i < ts.length; ++i) s += park.info(address(ts[i])).realDoge;
    }

    function test_constructor_rules() public {
        vm.expectRevert(Park.BadFee.selector);
        new Park(1, 100, 101, 0, feeTo);
        vm.expectRevert(Park.BadFeeTo.selector);
        new Park(1, 100, 50, 0, address(0));
        vm.expectRevert(Park.BadFeeTo.selector);
        new Park(1, 100, 0, 1, address(0));
        Park p = new Park(1, 100, 100, 7, feeTo);
        vm.assertEq(p.PROTOCOL_BPS(), 100, "");
        vm.assertEq(p.LAUNCH_FEE(), 7, "");
        vm.assertEq(p.FEE_TO(), feeTo, "");
    }

    function test_launch_needs_the_fee() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Park.LaunchFeeNotPaid.selector, LAUNCH - 1, LAUNCH));
        park.launch{value: LAUNCH - 1}("A", "A", "", "", 0);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Park.LaunchFeeNotPaid.selector, 0, LAUNCH));
        park.launch("A", "A", "", "", 0);
    }

    function test_launch_fee_is_set_aside_and_the_rest_buys() public {
        ParkToken t = _launch(alice, 0);
        vm.assertEq(park.protocolFees(), LAUNCH, "");
        vm.assertEq(park.info(address(t)).realDoge, 0, "");
        vm.assertEq(t.balanceOf(alice), 0, "");
        vm.assertEq(address(park).balance, LAUNCH, "");

        ParkToken u = _launch(bob, 10 ether);
        // 10 DOGE bought tokens: 0.05 set aside, 9.95 in the pool, priced on 9.9
        vm.assertEq(park.protocolFees(), 2 * LAUNCH + 0.05 ether, "");
        vm.assertEq(park.info(address(u)).realDoge, 9.95 ether, "");
        vm.assertEq(u.balanceOf(bob), (uint256(1e27) * 9.9 ether) / (VIRTUAL + 9.9 ether), "");
    }

    function test_buy_splits_the_fee() public {
        ParkToken t = _launch(alice, 0);
        uint256 quote = park.quoteBuy(address(t), 100 ether);
        vm.prank(bob);
        uint256 got = park.buy{value: 100 ether}(address(t), 0, soon);
        vm.assertEq(got, quote, "");
        vm.assertEq(got, (uint256(1e27) * 99 ether) / (VIRTUAL + 99 ether), "");
        vm.assertEq(park.info(address(t)).realDoge, 99.5 ether, "");
        vm.assertEq(park.protocolFees(), LAUNCH + 0.5 ether, "");
        vm.assertEq(address(park).balance, LAUNCH + 100 ether, "");
    }

    function test_sell_pays_out_after_the_cut() public {
        ParkToken t = _launch(alice, 0);
        vm.startPrank(bob);
        uint256 got = park.buy{value: 100 ether}(address(t), 0, soon);
        uint256 quote = park.quoteSell(address(t), got);
        t.approve(address(park), got);
        uint256 before = bob.balance;
        uint256 poolBefore = park.info(address(t)).realDoge;
        uint256 feesBefore = park.protocolFees();
        uint256 out = park.sell(address(t), got, 0, soon);
        vm.stopPrank();
        vm.assertEq(out, quote, "");
        vm.assertEq(bob.balance - before, out, "");
        uint256 gross = poolBefore - park.info(address(t)).realDoge;
        vm.assertEq(park.protocolFees() - feesBefore, gross - out, "");
        vm.assertEq(gross - out, (gross * 50) / 10_000, "");
        // a round trip costs about 2%: 1% in, 1% out
        vm.assertLt(out, 98.2 ether, "");
        vm.assertGt(out, 97.8 ether, "");
        // what is left in the contract is exactly the pool plus what is set aside
        vm.assertEq(address(park).balance, park.info(address(t)).realDoge + park.protocolFees(), "");
    }

    function test_swap_sets_aside_on_both_legs() public {
        ParkToken a = _launch(alice, 0);
        ParkToken b = _launch(alice, 0);
        vm.startPrank(bob);
        uint256 got = park.buy{value: 50 ether}(address(a), 0, soon);
        a.approve(address(park), got);
        uint256 feesBefore = park.protocolFees();
        uint256 quote = park.quoteSwap(address(a), got, address(b));
        uint256 out = park.swap(address(a), got, address(b), 0, soon);
        vm.stopPrank();
        vm.assertEq(out, quote, "");
        vm.assertGt(park.protocolFees(), feesBefore, "");
        vm.assertEq(address(park).balance, park.info(address(a)).realDoge + park.info(address(b)).realDoge + park.protocolFees(), "");
    }

    function test_collect_pays_only_feeTo_and_anyone_can_call() public {
        ParkToken t = _launch(alice, 20 ether);
        uint256 owed = park.protocolFees();
        vm.assertEq(owed, LAUNCH + 0.1 ether, "");
        vm.expectEmit(true, false, false, true);
        emit Park.Collected(feeTo, owed);
        vm.prank(bob); // not FEE_TO: still fine, the money can only go to FEE_TO
        vm.assertEq(park.collect(), owed, "");
        vm.assertEq(feeTo.balance, owed, "");
        vm.assertEq(bob.balance, 1_000_000 ether, "");
        vm.assertEq(park.protocolFees(), 0, "");
        vm.assertEq(address(park).balance, park.info(address(t)).realDoge, "");
        vm.expectRevert(Park.ZeroAmount.selector);
        park.collect();
    }

    function test_collect_never_touches_the_pools() public {
        ParkToken t = _launch(alice, 0);
        vm.prank(bob);
        uint256 got = park.buy{value: 300 ether}(address(t), 0, soon);
        park.collect();
        // after collecting, the seller can still take out everything the pool owes
        vm.startPrank(bob);
        t.approve(address(park), got);
        uint256 out = park.sell(address(t), got, 0, soon);
        vm.stopPrank();
        vm.assertGt(out, 290 ether, "");
        vm.assertEq(address(park).balance, park.info(address(t)).realDoge + park.protocolFees(), "");
    }

    function test_a_feeTo_that_refuses_money_cannot_block_trades() public {
        Refuser r = new Refuser();
        Park p = new Park(VIRTUAL, 100, 50, LAUNCH, address(r));
        vm.startPrank(alice);
        ParkToken t = ParkToken(p.launch{value: LAUNCH + 10 ether}("A", "A", "", "", 0));
        uint256 bal = t.balanceOf(alice);
        t.approve(address(p), bal);
        vm.assertGt(p.sell(address(t), bal, 0, soon), 9.7 ether, "");
        vm.stopPrank();
        vm.expectRevert(Park.TransferFailed.selector);
        p.collect();
    }

    function testFuzz_balance_always_covers_pools_and_fees(uint96 buy1, uint96 buy2, uint16 sellPct) public {
        uint256 b1 = bound(buy1, 1e12, 100_000 ether);
        uint256 b2 = bound(buy2, 1e12, 100_000 ether);
        ParkToken t = _launch(alice, 0);
        uint256 k0 = VIRTUAL * 1e27;
        vm.prank(alice);
        uint256 g1 = park.buy{value: b1}(address(t), 0, soon);
        vm.prank(bob);
        park.buy{value: b2}(address(t), 0, soon);
        uint256 part = (g1 * bound(sellPct, 1, 100)) / 100;
        if (part > 0 && park.quoteSell(address(t), part) > 0) {
            vm.startPrank(alice);
            t.approve(address(park), part);
            park.sell(address(t), part, 0, soon);
            vm.stopPrank();
        }
        Park.Info memory i = park.info(address(t));
        vm.assertEq(address(park).balance, i.realDoge + park.protocolFees(), "");
        vm.assertGe((VIRTUAL + i.realDoge) * i.reserveToken, k0, "");
    }
}

contract Refuser {
    receive() external payable {
        revert("no");
    }
}
