// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Base} from "./utils/Base.sol";
import {Vm} from "./utils/Test.sol";
import {Park} from "../contracts/Park.sol";
import {ParkToken} from "../contracts/ParkToken.sol";
import {Reenterer, DogeRejecter, FakeToken, ForceSend} from "./utils/Actors.sol";

contract ParkTest is Base {
    ParkToken internal t;
    ParkToken internal u;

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

    function setUp() public override {
        super.setUp();
        t = _launch(alice, "Shiba Park", "SHIBP");
        u = _launch(bob, "Moon Doge", "MOON");
    }

    // ================================================================ constructor

    function test_constructor() public {
        vm.assertEq(park.VIRTUAL_DOGE(), VIRTUAL, "virtual");
        vm.assertEq(park.FEE_BPS(), FEE, "fee");
        vm.assertEq(park.TOTAL_SUPPLY(), SUPPLY, "supply");
        vm.assertEq(park.MAX_IMAGE_BYTES(), 8192, "image");
        new Park(1, 0, 0, 0, address(0));
        new Park(1, 300, 0, 0, address(0));
        vm.expectRevert(Park.BadFee.selector);
        new Park(1, 301, 0, 0, address(0));
        vm.expectRevert(Park.BadVirtualDoge.selector);
        new Park(0, 100, 0, 0, address(0));
    }

    function test_rejectsPlainDoge() public {
        vm.prank(alice);
        (bool ok,) = address(park).call{value: 1 ether}("");
        vm.assertFalse(ok, "plain transfer rejected");
        vm.prank(alice);
        (ok,) = address(park).call{value: 1 ether}(hex"12345678");
        vm.assertFalse(ok, "unknown call rejected");
        vm.assertEq(address(park).balance, 0, "nothing held");
    }

    // ================================================================ launch

    function test_launch_createsPool() public {
        vm.roll(1234);
        vm.warp(1_900_000_000);
        vm.recordLogs();
        vm.prank(carol);
        address tok = park.launch("Carol Coin", "CRL", "A coin for Carol.", hex"89504e47", 0);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        vm.assertTrue(park.isToken(tok), "isToken");
        vm.assertEq(park.tokenCount(), 3, "count");
        vm.assertEq(park.tokenAt(2), tok, "tokenAt");
        Park.Info memory i = park.info(tok);
        vm.assertEq(i.token, tok, "token");
        vm.assertEq(i.creator, carol, "creator");
        vm.assertEq(i.name, "Carol Coin", "name");
        vm.assertEq(i.symbol, "CRL", "symbol");
        vm.assertEq(uint256(i.launchedAt), 1_900_000_000, "launchedAt");
        vm.assertEq(uint256(i.launchBlock), 1234, "launchBlock");
        vm.assertEq(i.realDoge, 0, "realDoge");
        vm.assertEq(i.reserveToken, SUPPLY, "reserve");
        vm.assertEq(i.volumeDoge, 0, "volume");
        vm.assertEq(uint256(i.trades), 0, "trades");
        vm.assertEq(uint256(i.lastTradeAt), 0, "lastTradeAt");
        vm.assertEq(ParkToken(tok).balanceOf(address(park)), SUPPLY, "park holds all");

        // Logs: token Transfer (mint), then Launched. No Trade.
        vm.assertEq(logs.length, 2, "two logs");
        Vm.Log memory l = logs[1];
        vm.assertEq(l.emitter, address(park), "emitter");
        vm.assertEq(l.topics[0], Launched.selector, "Launched topic");
        vm.assertEq(l.topics[1], bytes32(uint256(uint160(tok))), "token topic");
        vm.assertEq(l.topics[2], bytes32(uint256(uint160(carol))), "creator topic");
        (string memory n, string memory s, string memory d, bytes memory img) =
            abi.decode(l.data, (string, string, string, bytes));
        vm.assertEq(n, "Carol Coin", "event name");
        vm.assertEq(s, "CRL", "event symbol");
        vm.assertEq(d, "A coin for Carol.", "event description");
        vm.assertEq(img, hex"89504e47", "event image");
    }

    function test_launch_withFirstBuy() public {
        uint256 expected = park.quoteBuy(address(t), 50 ether); // same fresh state as a new pool
        uint256 fee = 50 ether * FEE / 10_000;
        vm.assertEq(expected, SUPPLY * (50 ether - fee) / (VIRTUAL + 50 ether - fee), "formula");

        vm.recordLogs();
        vm.prank(carol);
        address tok = park.launch{value: 50 ether}("First Buy", "FB", "", "", expected);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        vm.assertEq(ParkToken(tok).balanceOf(carol), expected, "creator got tokens");
        Park.Info memory i = park.info(tok);
        vm.assertEq(i.realDoge, 50 ether, "realDoge includes fee");
        vm.assertEq(i.reserveToken, SUPPLY - expected, "reserve");
        vm.assertEq(uint256(i.trades), 1, "one trade");
        vm.assertEq(i.volumeDoge, 50 ether, "volume");
        vm.assertEq(address(park).balance, 50 ether, "DOGE held");
        // Order: mint Transfer, Launched, Trade, Transfer to buyer.
        vm.assertEq(logs[1].topics[0], Launched.selector, "Launched first");
        vm.assertEq(logs[2].topics[0], Trade.selector, "then Trade");
    }

    function test_launch_firstBuySlippage() public {
        uint256 expected = park.quoteBuy(address(t), 50 ether);
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(Park.Slippage.selector, expected, expected + 1));
        park.launch{value: 50 ether}("First Buy", "FB", "", "", expected + 1);
    }

    function test_launch_minOutWithoutValueReverts() public {
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(Park.Slippage.selector, 0, 1));
        park.launch("No Buy", "NB", "", "", 1);
    }

    function test_launch_dustFirstBuyReverts() public {
        Park deep = new Park(1e40, 100, 0, 0, address(0)); // so deep that 1 wei buys 0 tokens
        vm.prank(carol);
        vm.expectRevert(Park.ZeroOutput.selector);
        deep.launch{value: 1}("Dust", "DST", "", "", 0);
    }

    function test_launch_nameLimits() public {
        vm.startPrank(carol);
        park.launch("x", "A", "", "", 0);
        park.launch("12345678901234567890123456789012", "A", "", "", 0); // 32 bytes
        vm.expectRevert(Park.BadName.selector);
        park.launch("", "A", "", "", 0);
        vm.expectRevert(Park.BadName.selector);
        park.launch("123456789012345678901234567890123", "A", "", "", 0); // 33 bytes
        vm.stopPrank();
    }

    function test_launch_symbolLimits() public {
        vm.startPrank(carol);
        park.launch("N", "1234567890", "", "", 0);
        vm.expectRevert(Park.BadSymbol.selector);
        park.launch("N", "", "", "", 0);
        vm.expectRevert(Park.BadSymbol.selector);
        park.launch("N", "12345678901", "", "", 0);
        vm.stopPrank();
    }

    function test_launch_controlCharacters() public {
        bytes1[5] memory bad = [bytes1(0x00), bytes1(0x0a), bytes1(0x1b), bytes1(0x1f), bytes1(0x7f)];
        vm.startPrank(carol);
        for (uint256 i; i < bad.length; ++i) {
            vm.expectRevert(Park.BadName.selector);
            park.launch(string(abi.encodePacked("ab", bad[i], "cd")), "OK", "", "", 0);
            vm.expectRevert(Park.BadSymbol.selector);
            park.launch("OK", string(abi.encodePacked(bad[i])), "", "", 0);
        }
        // Space, tilde and UTF-8 (bytes >= 0x80) are fine.
        park.launch(" ~ ", "~", "", "", 0);
        park.launch(unicode"Doge Ðoge 🐕", unicode"Ð🐕", "", "", 0);
        // Control characters are allowed in the description (line breaks).
        park.launch("Desc", "D", "line one\nline two", "", 0);
        vm.stopPrank();
    }

    function test_launch_descriptionLimit() public {
        vm.startPrank(carol);
        park.launch("N", "S", string(new bytes(280)), "", 0);
        vm.expectRevert(Park.DescriptionTooLong.selector);
        park.launch("N", "S", string(new bytes(281)), "", 0);
        vm.stopPrank();
    }

    function test_launch_imageLimit() public {
        vm.startPrank(carol);
        park.launch("N", "S", "", new bytes(8192), 0);
        vm.expectRevert(Park.ImageTooLarge.selector);
        park.launch("N", "S", "", new bytes(8193), 0);
        vm.stopPrank();
    }

    function test_launch_imageNotStored() public {
        // Storage written by a launch is the same with and without an 8 KB image: the image only goes to the log.
        vm.prank(carol);
        address a = park.launch("A", "A", "", "", 0);
        vm.prank(carol);
        address b = park.launch("A", "A", string(new bytes(280)), new bytes(8192), 0);
        Park.Info memory ia = park.info(a);
        Park.Info memory ib = park.info(b);
        vm.assertEq(keccak256(abi.encode(ia.name, ia.symbol, ia.realDoge, ia.reserveToken)),
            keccak256(abi.encode(ib.name, ib.symbol, ib.realDoge, ib.reserveToken)), "same pool state");
    }

    // ================================================================ buy

    function test_buy() public {
        uint256 q = park.quoteBuy(address(t), 10 ether);
        vm.expectEmit(true, true, false, true, address(park));
        emit Trade(address(t), alice, true, 10 ether, q, 10 ether, SUPPLY - q);
        vm.prank(alice);
        uint256 out = park.buy{value: 10 ether}(address(t), q, block.timestamp);
        vm.assertEq(out, q, "quote matches");
        vm.assertEq(t.balanceOf(alice), q, "received");
        (uint256 d, uint256 r) = _reserves(t);
        vm.assertEq(d, 10 ether, "realDoge");
        vm.assertEq(r, SUPPLY - q, "reserve");
        Park.Info memory i = park.info(address(t));
        vm.assertEq(uint256(i.trades), 1, "trades");
        vm.assertEq(uint256(i.lastTradeAt), block.timestamp, "lastTradeAt");
        vm.assertEq(i.volumeDoge, 10 ether, "volume");
    }

    function test_buy_formula() public {
        _buy(bob, t, 123 ether);
        (uint256 d, uint256 r) = _reserves(t);
        uint256 dogeIn = 7.77 ether;
        uint256 fee = dogeIn * FEE / 10_000;
        uint256 expected = r * (dogeIn - fee) / (VIRTUAL + d + dogeIn - fee);
        vm.assertEq(_buy(alice, t, dogeIn), expected, "formula");
    }

    function test_buy_slippage() public {
        uint256 q = park.quoteBuy(address(t), 10 ether);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Park.Slippage.selector, q, q + 1));
        park.buy{value: 10 ether}(address(t), q + 1, block.timestamp);
    }

    function test_buy_frontRunTriggersSlippage() public {
        uint256 q = park.quoteBuy(address(t), 10 ether);
        _buy(bob, t, 100 ether); // someone buys first
        vm.prank(alice);
        vm.expectRevert();
        park.buy{value: 10 ether}(address(t), q * 99 / 100, block.timestamp);
    }

    function test_buy_deadline() public {
        vm.prank(alice);
        vm.expectRevert(Park.Expired.selector);
        park.buy{value: 1 ether}(address(t), 0, block.timestamp - 1);
        vm.prank(alice);
        park.buy{value: 1 ether}(address(t), 0, block.timestamp); // equal is fine
    }

    function test_buy_zero() public {
        vm.prank(alice);
        vm.expectRevert(Park.ZeroAmount.selector);
        park.buy(address(t), 0, block.timestamp);
    }

    function test_buy_dustReverts() public {
        Park deep = new Park(1e40, 100, 0, 0, address(0));
        vm.prank(carol);
        address tok = deep.launch("Deep", "DEEP", "", "", 0);
        vm.prank(carol);
        vm.expectRevert(Park.ZeroOutput.selector);
        deep.buy{value: 1}(tok, 0, block.timestamp);
    }

    function test_buy_unknownToken() public {
        FakeToken fake = new FakeToken();
        vm.startPrank(alice);
        vm.expectRevert(Park.UnknownToken.selector);
        park.buy{value: 1 ether}(address(fake), 0, block.timestamp);
        vm.expectRevert(Park.UnknownToken.selector);
        park.buy{value: 1 ether}(address(0), 0, block.timestamp);
        vm.expectRevert(Park.UnknownToken.selector);
        park.buy{value: 1 ether}(bob, 0, block.timestamp);
        // a token launched by a different Park is not ours either
        Park other = new Park(VIRTUAL, FEE, 0, 0, address(0));
        address foreign = other.launch("Foreign", "FRN", "", "", 0);
        vm.expectRevert(Park.UnknownToken.selector);
        park.buy{value: 1 ether}(foreign, 0, block.timestamp);
        vm.stopPrank();
        vm.assertEq(fake.calls(), 0, "fake never called");
    }

    function test_buy_hugeAmount() public {
        vm.deal(carol, 1e30);
        vm.prank(carol);
        uint256 out = park.buy{value: 1e30}(address(t), 0, block.timestamp);
        (uint256 d, uint256 r) = _reserves(t);
        vm.assertLt(out, SUPPLY, "never the whole supply");
        vm.assertGt(r, 0, "reserve stays positive");
        vm.assertEq(d, 1e30, "realDoge");
        // and all of it can be sold back, for less than was paid
        uint256 back = _sell(carol, t, out);
        vm.assertLe(back, 1e30, "round trip loses");
        vm.assertLe(back, d, "within realDoge");
    }

    function test_buy_absurdAmountRevertsCleanly() public {
        // y * net overflows uint256: the trade reverts (checked arithmetic), nothing moves.
        uint256 v = 2 ** 200;
        vm.deal(carol, v);
        vm.prank(carol);
        vm.expectRevert(); // Panic(0x11)
        park.buy{value: v}(address(t), 0, block.timestamp);
        vm.assertEq(address(park).balance, 0, "nothing kept");
    }

    // ================================================================ sell

    function test_sell() public {
        uint256 got = _buy(alice, t, 10 ether);
        (uint256 d0, uint256 r0) = _reserves(t);
        uint256 q = park.quoteSell(address(t), got / 2);
        uint256 fee = (got / 2) * FEE / 10_000;
        vm.assertEq(q, (VIRTUAL + d0) * (got / 2 - fee) / (r0 + got / 2 - fee), "formula");

        vm.startPrank(alice);
        t.approve(address(park), got / 2);
        uint256 balBefore = alice.balance;
        vm.expectEmit(true, true, false, true, address(park));
        emit Trade(address(t), alice, false, q, got / 2, d0 - q, r0 + got / 2);
        uint256 out = park.sell(address(t), got / 2, q, block.timestamp);
        vm.stopPrank();

        vm.assertEq(out, q, "quote matches");
        vm.assertEq(alice.balance, balBefore + q, "DOGE received");
        vm.assertEq(t.balanceOf(alice), got - got / 2, "tokens taken");
        vm.assertEq(t.allowance(alice, address(park)), 0, "allowance used");
        (uint256 d, uint256 r) = _reserves(t);
        vm.assertEq(d, d0 - q, "realDoge");
        vm.assertEq(r, r0 + got / 2, "reserve");
        vm.assertEq(address(park).balance, d, "balance == realDoge");
    }

    function test_sell_slippage() public {
        uint256 got = _buy(alice, t, 10 ether);
        uint256 q = park.quoteSell(address(t), got);
        vm.startPrank(alice);
        t.approve(address(park), got);
        vm.expectRevert(abi.encodeWithSelector(Park.Slippage.selector, q, q + 1));
        park.sell(address(t), got, q + 1, block.timestamp);
        vm.stopPrank();
    }

    function test_sell_deadline() public {
        uint256 got = _buy(alice, t, 10 ether);
        vm.startPrank(alice);
        t.approve(address(park), got);
        vm.expectRevert(Park.Expired.selector);
        park.sell(address(t), got, 0, block.timestamp - 1);
        vm.stopPrank();
    }

    function test_sell_zero() public {
        vm.prank(alice);
        vm.expectRevert(Park.ZeroAmount.selector);
        park.sell(address(t), 0, 0, block.timestamp);
    }

    function test_sell_dustReverts() public {
        uint256 got = _buy(alice, t, 10 ether);
        vm.startPrank(alice);
        t.approve(address(park), got);
        // 1 token-wei is worth ~3e-6 wei of DOGE: rounds to 0, so the sell must revert, not take the token.
        vm.expectRevert(Park.ZeroOutput.selector);
        park.sell(address(t), 1, 0, block.timestamp);
        vm.stopPrank();
        vm.assertEq(t.balanceOf(alice), got, "kept the token");
    }

    function test_sell_unknownToken() public {
        FakeToken fake = new FakeToken();
        vm.startPrank(alice);
        vm.expectRevert(Park.UnknownToken.selector);
        park.sell(address(fake), 1e18, 0, block.timestamp);
        vm.expectRevert(Park.UnknownToken.selector);
        park.sellWithPermit(address(fake), 1e18, 0, block.timestamp, block.timestamp, 27, 0, 0);
        vm.stopPrank();
        vm.assertEq(fake.calls(), 0, "fake never called");
    }

    function test_sell_withoutAllowance() public {
        uint256 got = _buy(alice, t, 10 ether);
        vm.prank(alice);
        vm.expectRevert(ParkToken.InsufficientAllowance.selector);
        park.sell(address(t), got, 0, block.timestamp);
    }

    function test_sell_moreThanBalance() public {
        uint256 got = _buy(alice, t, 10 ether);
        _buy(bob, t, 10 ether);
        vm.startPrank(alice);
        t.approve(address(park), type(uint256).max);
        vm.expectRevert(ParkToken.InsufficientBalance.selector);
        park.sell(address(t), got + 1, 0, block.timestamp);
        vm.stopPrank();
    }

    function test_sell_onlyOwnTokens() public {
        // Bob approved the Park; Alice cannot sell Bob's tokens: the Park only ever pulls from msg.sender.
        uint256 got = _buy(bob, t, 10 ether);
        vm.prank(bob);
        t.approve(address(park), type(uint256).max);
        vm.prank(alice);
        vm.expectRevert(ParkToken.InsufficientAllowance.selector);
        park.sell(address(t), got, 0, block.timestamp);
        vm.assertEq(t.balanceOf(bob), got, "bob untouched");
    }

    function test_sell_receiverRejectsDoge() public {
        DogeRejecter rj = new DogeRejecter(park, t);
        rj.buyAndApprove{value: 10 ether}();
        uint256 bal = t.balanceOf(address(rj));
        vm.expectRevert(Park.TransferFailed.selector);
        rj.sell(bal);
        vm.assertEq(t.balanceOf(address(rj)), bal, "tokens kept");
    }

    function test_sell_exceedsReserveIsChecked() public {
        // Selling more than all tokens outside the pool is impossible (nobody has them), but the quote shows the check.
        _buy(alice, t, 10 ether);
        vm.expectRevert(Park.ExceedsReserve.selector);
        park.quoteSell(address(t), SUPPLY);
    }

    function test_quoteSell_fresh() public view {
        // Fresh pool: realDoge 0. Any sell quote above 0 exceeds the reserve, a zero quote is 0.
        vm.assertEq(park.quoteSell(address(t), 0), 0, "zero");
    }

    // ================================================================ reentrancy

    function _reenterer() internal returns (Reenterer r) {
        r = new Reenterer(park, t, u);
        vm.deal(address(r), 100 ether);
        r.buy(50 ether);
        _buy(alice, u, 5 ether);
    }

    function test_reentrancy_blockedOnEveryEntry() public {
        Reenterer r = _reenterer();
        uint256 bal = t.balanceOf(address(r));
        for (uint256 m = 1; m <= 5; ++m) {
            r.setMode(m, false);
            r.sell(bal / 10);
            vm.assertEq(keccak256(r.lastError()), keccak256(abi.encodeWithSelector(Park.Reentrancy.selector)), "Reentrancy");
        }
        vm.assertEq(r.attempts(), 5, "five attempts");
        (uint256 d,) = _reserves(t);
        (uint256 d2,) = _reserves(u);
        vm.assertEq(address(park).balance, d + d2, "accounting intact");
    }

    function test_reentrancy_bubbledFailsWholeSell() public {
        Reenterer r = _reenterer();
        uint256 bal = t.balanceOf(address(r));
        r.setMode(1, true);
        vm.expectRevert(Park.TransferFailed.selector);
        r.sell(bal / 10);
        vm.assertEq(t.balanceOf(address(r)), bal, "nothing sold");
    }

    // ================================================================ sellWithPermit

    function test_sellWithPermit() public {
        uint256 got = _buy(alice, t, 10 ether);
        uint256 q = park.quoteSell(address(t), got);
        (uint8 v, bytes32 r, bytes32 s) = _permitSig(ALICE_PK, t, address(park), got, 0, block.timestamp + 600);
        uint256 balBefore = alice.balance;
        vm.prank(alice);
        uint256 out = park.sellWithPermit(address(t), got, q, block.timestamp, block.timestamp + 600, v, r, s);
        vm.assertEq(out, q, "quote");
        vm.assertEq(alice.balance, balBefore + q, "paid");
        vm.assertEq(t.balanceOf(alice), 0, "all sold");
        vm.assertEq(t.nonces(alice), 1, "nonce used");
    }

    function test_sellWithPermit_frontRunPermitStillSells() public {
        uint256 got = _buy(alice, t, 10 ether);
        (uint8 v, bytes32 r, bytes32 s) = _permitSig(ALICE_PK, t, address(park), got, 0, block.timestamp + 600);
        // An observer copies the permit from the mempool and submits it first.
        vm.prank(carol);
        t.permit(alice, address(park), got, block.timestamp + 600, v, r, s);
        vm.prank(alice);
        uint256 out = park.sellWithPermit(address(t), got, 1, block.timestamp, block.timestamp + 600, v, r, s);
        vm.assertGt(out, 0, "sold");
        vm.assertEq(t.balanceOf(alice), 0, "all sold");
    }

    function test_sellWithPermit_frontRunnerCannotUseIt() public {
        // Someone who submits Alice's permit gains nothing: the allowance is for the Park, which pulls only from
        // its caller. Carol calling sell spends Carol's tokens, never Alice's.
        uint256 got = _buy(alice, t, 10 ether);
        (uint8 v, bytes32 r, bytes32 s) = _permitSig(ALICE_PK, t, address(park), got, 0, block.timestamp + 600);
        vm.prank(carol);
        vm.expectRevert(ParkToken.InsufficientAllowance.selector);
        park.sellWithPermit(address(t), got, 0, block.timestamp, block.timestamp + 600, v, r, s);
        // Carol's attempt neither used the permit (owner is the caller, so it was checked for Carol) nor moved tokens.
        vm.assertEq(t.nonces(alice), 0, "alice nonce unused");
        vm.assertEq(t.balanceOf(alice), got, "alice untouched");
    }

    function test_sellWithPermit_wrongSigner() public {
        uint256 got = _buy(alice, t, 10 ether);
        (uint8 v, bytes32 r, bytes32 s) = _permitSig(BOB_PK, t, address(park), got, 0, block.timestamp + 600);
        vm.prank(alice);
        vm.expectRevert(ParkToken.InsufficientAllowance.selector);
        park.sellWithPermit(address(t), got, 0, block.timestamp, block.timestamp + 600, v, r, s);
    }

    function test_sellWithPermit_expiredPermit() public {
        uint256 got = _buy(alice, t, 10 ether);
        (uint8 v, bytes32 r, bytes32 s) = _permitSig(ALICE_PK, t, address(park), got, 0, block.timestamp - 1);
        vm.prank(alice);
        vm.expectRevert(ParkToken.InsufficientAllowance.selector);
        park.sellWithPermit(address(t), got, 0, block.timestamp, block.timestamp - 1, v, r, s);
        // with an existing allowance, a bad permit is simply ignored
        vm.prank(alice);
        t.approve(address(park), got);
        vm.prank(alice);
        park.sellWithPermit(address(t), got, 0, block.timestamp, block.timestamp - 1, v, r, s);
        vm.assertEq(t.balanceOf(alice), 0, "sold with allowance");
    }

    function test_sellWithPermit_replay() public {
        uint256 got = _buy(alice, t, 10 ether);
        (uint8 v, bytes32 r, bytes32 s) = _permitSig(ALICE_PK, t, address(park), got / 2, 0, block.timestamp + 600);
        vm.startPrank(alice);
        park.sellWithPermit(address(t), got / 2, 0, block.timestamp, block.timestamp + 600, v, r, s);
        vm.expectRevert(ParkToken.InsufficientAllowance.selector);
        park.sellWithPermit(address(t), got / 2, 0, block.timestamp, block.timestamp + 600, v, r, s);
        vm.stopPrank();
    }

    function test_sellWithPermit_valueMustMatch() public {
        // The Park submits the permit with value = tokensIn; a permit signed for another value does not apply.
        uint256 got = _buy(alice, t, 10 ether);
        (uint8 v, bytes32 r, bytes32 s) = _permitSig(ALICE_PK, t, address(park), got, 0, block.timestamp + 600);
        vm.prank(alice);
        vm.expectRevert(ParkToken.InsufficientAllowance.selector);
        park.sellWithPermit(address(t), got / 2, 0, block.timestamp, block.timestamp + 600, v, r, s);
    }

    function test_sellWithPermit_deadlineAndZero() public {
        vm.startPrank(alice);
        vm.expectRevert(Park.Expired.selector);
        park.sellWithPermit(address(t), 1, 0, block.timestamp - 1, block.timestamp, 27, 0, 0);
        vm.expectRevert(Park.ZeroAmount.selector);
        park.sellWithPermit(address(t), 0, 0, block.timestamp, block.timestamp, 27, 0, 0);
        vm.stopPrank();
    }

    function test_sellWithPermit_slippage() public {
        uint256 got = _buy(alice, t, 10 ether);
        uint256 q = park.quoteSell(address(t), got);
        (uint8 v, bytes32 r, bytes32 s) = _permitSig(ALICE_PK, t, address(park), got, 0, block.timestamp + 600);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Park.Slippage.selector, q, q + 1));
        park.sellWithPermit(address(t), got, q + 1, block.timestamp, block.timestamp + 600, v, r, s);
        vm.assertEq(t.nonces(alice), 0, "permit rolled back too");
    }

    // ================================================================ swap

    function test_swap_equalsSellThenBuy() public {
        _buy(bob, u, 77 ether);
        uint256 got = _buy(alice, t, 20 ether);
        uint256 amount = got / 3;
        uint256 quoted = park.quoteSwap(address(t), amount, address(u));

        // Path A: sell then buy, by hand.
        uint256 snap = vm.snapshotState();
        uint256 doge = _sell(alice, t, amount);
        uint256 viaTwo = _buy(alice, u, doge);
        (uint256 ad, uint256 ar) = _reserves(t);
        (uint256 bd, uint256 br) = _reserves(u);
        vm.revertToState(snap);

        // Path B: one swap.
        vm.startPrank(alice);
        t.approve(address(park), amount);
        vm.recordLogs();
        uint256 out = park.swap(address(t), amount, address(u), quoted, block.timestamp);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        vm.stopPrank();

        vm.assertEq(out, viaTwo, "same tokens out");
        vm.assertEq(out, quoted, "quote");
        vm.assertEq(t.balanceOf(alice), got - amount, "tokenIn taken");
        vm.assertEq(u.balanceOf(alice), out, "tokenOut given");
        (uint256 ad2, uint256 ar2) = _reserves(t);
        (uint256 bd2, uint256 br2) = _reserves(u);
        vm.assertEq(ad2, ad, "pool A doge");
        vm.assertEq(ar2, ar, "pool A tokens");
        vm.assertEq(bd2, bd, "pool B doge");
        vm.assertEq(br2, br, "pool B tokens");
        vm.assertEq(address(park).balance, ad2 + bd2, "DOGE balance unchanged by swap");

        _checkSwapLogs(logs, doge);
    }

    function _checkSwapLogs(Vm.Log[] memory logs, uint256 doge) internal view {
        // Two Trade events: sell on tokenIn then buy on tokenOut, same DOGE amount.
        uint256 seen;
        bool[2] memory isBuy;
        uint256[2] memory dogeAmt;
        address[2] memory which;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(park) && logs[i].topics[0] == Trade.selector) {
                which[seen] = address(uint160(uint256(logs[i].topics[1])));
                (isBuy[seen], dogeAmt[seen],,,) = abi.decode(logs[i].data, (bool, uint256, uint256, uint256, uint256));
                seen++;
            }
        }
        vm.assertEq(seen, 2, "two trades");
        vm.assertEq(which[0], address(t), "sell first");
        vm.assertFalse(isBuy[0], "sell");
        vm.assertEq(which[1], address(u), "then buy");
        vm.assertTrue(isBuy[1], "buy");
        vm.assertEq(dogeAmt[0], dogeAmt[1], "same DOGE");
        vm.assertEq(dogeAmt[0], doge, "DOGE amount");
    }

    function test_swap_sameToken() public {
        uint256 got = _buy(alice, t, 10 ether);
        vm.startPrank(alice);
        t.approve(address(park), got);
        vm.expectRevert(Park.SameToken.selector);
        park.swap(address(t), got, address(t), 0, block.timestamp);
        vm.stopPrank();
        vm.expectRevert(Park.SameToken.selector);
        park.quoteSwap(address(t), got, address(t));
    }

    function test_swap_unknownTokens() public {
        FakeToken fake = new FakeToken();
        uint256 got = _buy(alice, t, 10 ether);
        vm.startPrank(alice);
        t.approve(address(park), got);
        vm.expectRevert(Park.UnknownToken.selector);
        park.swap(address(fake), got, address(u), 0, block.timestamp);
        vm.expectRevert(Park.UnknownToken.selector);
        park.swap(address(t), got, address(fake), 0, block.timestamp);
        vm.expectRevert(Park.UnknownToken.selector);
        park.swapWithPermit(address(fake), got, address(u), 0, block.timestamp, block.timestamp, 27, 0, 0);
        vm.expectRevert(Park.UnknownToken.selector);
        park.swapWithPermit(address(t), got, address(fake), 0, block.timestamp, block.timestamp, 27, 0, 0);
        vm.stopPrank();
        vm.expectRevert(Park.UnknownToken.selector);
        park.quoteSwap(address(fake), got, address(u));
        vm.expectRevert(Park.UnknownToken.selector);
        park.quoteSwap(address(t), got, address(fake));
        vm.assertEq(fake.calls(), 0, "fake never called");
    }

    function test_swap_slippageDeadlineZeroDust() public {
        uint256 got = _buy(alice, t, 10 ether);
        _buy(bob, u, 10 ether);
        uint256 q = park.quoteSwap(address(t), got, address(u));
        vm.startPrank(alice);
        t.approve(address(park), got);
        vm.expectRevert(abi.encodeWithSelector(Park.Slippage.selector, q, q + 1));
        park.swap(address(t), got, address(u), q + 1, block.timestamp);
        vm.expectRevert(Park.Expired.selector);
        park.swap(address(t), got, address(u), 0, block.timestamp - 1);
        vm.expectRevert(Park.ZeroAmount.selector);
        park.swap(address(t), 0, address(u), 0, block.timestamp);
        vm.expectRevert(Park.ZeroOutput.selector);
        park.swap(address(t), 1, address(u), 0, block.timestamp);
        t.approve(address(park), type(uint256).max);
        vm.expectRevert(ParkToken.InsufficientBalance.selector);
        park.swap(address(t), got + 1, address(u), 0, block.timestamp);
        vm.stopPrank();
    }

    function test_swapWithPermit() public {
        uint256 got = _buy(alice, t, 10 ether);
        uint256 q = park.quoteSwap(address(t), got, address(u));
        (uint8 v, bytes32 r, bytes32 s) = _permitSig(ALICE_PK, t, address(park), got, 0, block.timestamp + 600);
        vm.prank(alice);
        uint256 out = park.swapWithPermit(address(t), got, address(u), q, block.timestamp, block.timestamp + 600, v, r, s);
        vm.assertEq(out, q, "quote");
        vm.assertEq(u.balanceOf(alice), q, "received");
        vm.assertEq(t.balanceOf(alice), 0, "spent");
    }

    function test_swapWithPermit_frontRunAndBadPermit() public {
        uint256 got = _buy(alice, t, 10 ether);
        (uint8 v, bytes32 r, bytes32 s) = _permitSig(ALICE_PK, t, address(park), got, 0, block.timestamp + 600);
        t.permit(alice, address(park), got, block.timestamp + 600, v, r, s); // front-run
        vm.prank(alice);
        park.swapWithPermit(address(t), got, address(u), 1, block.timestamp, block.timestamp + 600, v, r, s);
        vm.assertEq(t.balanceOf(alice), 0, "spent");

        uint256 got2 = _buy(bob, t, 10 ether);
        (v, r, s) = _permitSig(CAROL_PK, t, address(park), got2, 0, block.timestamp + 600);
        vm.prank(bob);
        vm.expectRevert(ParkToken.InsufficientAllowance.selector);
        park.swapWithPermit(address(t), got2, address(u), 1, block.timestamp, block.timestamp + 600, v, r, s);
        vm.prank(bob);
        vm.expectRevert(Park.Expired.selector);
        park.swapWithPermit(address(t), got2, address(u), 1, block.timestamp - 1, block.timestamp + 600, v, r, s);
    }

    // ================================================================ views

    function test_quotes_unknownToken() public {
        vm.expectRevert(Park.UnknownToken.selector);
        park.quoteBuy(address(0x1234), 1 ether);
        vm.expectRevert(Park.UnknownToken.selector);
        park.quoteSell(address(0x1234), 1 ether);
        vm.expectRevert(Park.UnknownToken.selector);
        park.info(address(0x1234));
        vm.assertFalse(park.isToken(address(0x1234)), "not a token");
        vm.assertFalse(park.isToken(address(0)), "zero not a token");
    }

    function test_quoteBuy_zero() public view {
        vm.assertEq(park.quoteBuy(address(t), 0), 0, "zero in, zero out");
    }

    function test_tokenAt_outOfRange() public {
        vm.expectRevert(Park.IndexOutOfRange.selector);
        park.tokenAt(2);
    }

    function test_list() public {
        vm.prank(carol);
        address c = park.launch("Third", "THR", "", "", 0);
        Park.Info[] memory all = park.list(0, 100);
        vm.assertEq(all.length, 3, "clamped");
        vm.assertEq(all[0].token, address(t), "oldest first");
        vm.assertEq(all[2].token, c, "newest last");
        vm.assertEq(all[1].symbol, "MOON", "symbol");
        Park.Info[] memory mid = park.list(1, 1);
        vm.assertEq(mid.length, 1, "one");
        vm.assertEq(mid[0].token, address(u), "middle");
        vm.assertEq(park.list(3, 5).length, 0, "start == count is empty");
        vm.assertEq(park.list(0, 0).length, 0, "count 0");
        vm.assertEq(park.list(2, type(uint256).max).length, 1, "huge count clamps");
        vm.expectRevert(Park.IndexOutOfRange.selector);
        park.list(4, 1);
    }

    // ================================================================ forced DOGE and stray tokens

    function test_forcedDogeIsIgnored() public {
        _buy(alice, t, 10 ether);
        vm.deal(address(this), 5 ether);
        new ForceSend{value: 5 ether}(payable(address(park)));
        (uint256 d,) = _reserves(t);
        vm.assertEq(address(park).balance, d + 5 ether, "forced DOGE arrived");
        // Pricing and payouts ignore it: quotes are as before, and it can never be paid out.
        uint256 bal = t.balanceOf(alice);
        uint256 q = park.quoteSell(address(t), bal);
        vm.assertEq(_sell(alice, t, bal), q, "unchanged pricing");
        (d,) = _reserves(t);
        vm.assertEq(address(park).balance, d + 5 ether, "extra stays, unused");
    }

    function test_strayTokensCannotReachPark() public {
        uint256 got = _buy(alice, t, 10 ether);
        vm.prank(alice);
        vm.expectRevert(ParkToken.InvalidReceiver.selector);
        t.transfer(address(park), got);
        (, uint256 r) = _reserves(t);
        vm.assertEq(r, t.balanceOf(address(park)), "reserve == balance");
    }

    // ================================================================ statistics counters never block trading

    function _poolSlot(address token) internal pure returns (uint256) {
        return uint256(keccak256(abi.encode(token, uint256(0)))); // `pools` is the first storage variable
    }

    function test_countersSaturate() public {
        _buy(alice, t, 1 ether);
        uint256 base = _poolSlot(address(t));
        // slot 1: launchBlock (64) | lastTradeAt (64) | trades (32)
        uint256 s1 = uint256(vm.load(address(park), bytes32(base + 1)));
        s1 = (s1 & ~(uint256(type(uint32).max) << 128)) | (uint256(type(uint32).max) << 128);
        vm.store(address(park), bytes32(base + 1), bytes32(s1));
        // slot 4: volumeDoge
        vm.store(address(park), bytes32(base + 4), bytes32(type(uint256).max - 1));
        vm.assertEq(uint256(park.info(address(t)).trades), type(uint32).max, "layout check: trades");

        _buy(alice, t, 1 ether);
        _sell(alice, t, t.balanceOf(alice));
        Park.Info memory i = park.info(address(t));
        vm.assertEq(uint256(i.trades), type(uint32).max, "trades saturates");
        vm.assertEq(i.volumeDoge, type(uint256).max, "volume saturates");
    }
}
