// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Base} from "./utils/Base.sol";
import {ParkToken} from "../contracts/ParkToken.sol";

contract ParkTokenTest is Base {
    ParkToken internal t;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    function setUp() public override {
        super.setUp();
        t = _launch(alice, "Doge Park", "PARK");
        _buy(alice, t, 100 ether);
        _buy(bob, t, 100 ether);
    }

    // ------------------------------------------------------------ metadata

    function test_metadata() public view {
        vm.assertEq(t.name(), "Doge Park", "name");
        vm.assertEq(t.symbol(), "PARK", "symbol");
        vm.assertEq(uint256(t.decimals()), 18, "decimals");
        vm.assertEq(t.totalSupply(), SUPPLY, "supply");
        vm.assertEq(t.park(), address(park), "park");
        vm.assertEq(
            t.PERMIT_TYPEHASH(),
            keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)"),
            "typehash"
        );
    }

    function test_constructorMintsAllToDeployer() public {
        vm.expectEmit(true, true, false, true);
        emit Transfer(address(0), address(this), SUPPLY);
        ParkToken x = new ParkToken("X", "X");
        vm.assertEq(x.balanceOf(address(this)), SUPPLY, "all minted to deployer");
        vm.assertEq(x.park(), address(this), "deployer is park");
    }

    function test_domainSeparator() public {
        bytes32 expected = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("Doge Park"),
                keccak256("1"),
                block.chainid,
                address(t)
            )
        );
        vm.assertEq(t.DOMAIN_SEPARATOR(), expected, "domain");
        vm.chainId(6281971);
        bytes32 other = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("Doge Park"),
                keccak256("1"),
                uint256(6281971),
                address(t)
            )
        );
        vm.assertEq(t.DOMAIN_SEPARATOR(), other, "domain follows chain id");
    }

    // ------------------------------------------------------------ transfer

    function test_transfer() public {
        uint256 a = t.balanceOf(alice);
        vm.expectEmit(true, true, false, true, address(t));
        emit Transfer(alice, carol, 5);
        vm.prank(alice);
        vm.assertTrue(t.transfer(carol, 5), "returns true");
        vm.assertEq(t.balanceOf(alice), a - 5, "from");
        vm.assertEq(t.balanceOf(carol), 5, "to");
    }

    function test_transferToSelfAndZeroAmount() public {
        uint256 a = t.balanceOf(alice);
        vm.startPrank(alice);
        t.transfer(alice, a);
        t.transfer(carol, 0);
        vm.stopPrank();
        vm.assertEq(t.balanceOf(alice), a, "self transfer keeps balance");
    }

    function test_transfer_revertsOnInsufficientBalance() public {
        uint256 a = t.balanceOf(alice);
        vm.prank(alice);
        vm.expectRevert(ParkToken.InsufficientBalance.selector);
        t.transfer(carol, a + 1);
    }

    function test_transfer_revertsToZeroTokenOrPark() public {
        vm.startPrank(alice);
        vm.expectRevert(ParkToken.InvalidReceiver.selector);
        t.transfer(address(0), 1);
        vm.expectRevert(ParkToken.InvalidReceiver.selector);
        t.transfer(address(t), 1);
        vm.expectRevert(ParkToken.InvalidReceiver.selector);
        t.transfer(address(park), 1);
        vm.stopPrank();
    }

    // ------------------------------------------------------------ approve / transferFrom

    function test_approveAndTransferFrom() public {
        vm.expectEmit(true, true, false, true, address(t));
        emit Approval(alice, bob, 100);
        vm.prank(alice);
        vm.assertTrue(t.approve(bob, 100), "approve true");
        vm.prank(bob);
        vm.assertTrue(t.transferFrom(alice, carol, 60), "transferFrom true");
        vm.assertEq(t.allowance(alice, bob), 40, "allowance decreased");
        vm.assertEq(t.balanceOf(carol), 60, "moved");
    }

    function test_infiniteAllowanceIsNotDecreased() public {
        vm.prank(alice);
        t.approve(bob, type(uint256).max);
        vm.prank(bob);
        t.transferFrom(alice, carol, 1000);
        vm.assertEq(t.allowance(alice, bob), type(uint256).max, "still max");
    }

    function test_transferFrom_revertsOnInsufficientAllowance() public {
        vm.prank(alice);
        t.approve(bob, 10);
        vm.prank(bob);
        vm.expectRevert(ParkToken.InsufficientAllowance.selector);
        t.transferFrom(alice, carol, 11);
    }

    function test_transferFrom_revertsOnInsufficientBalance() public {
        uint256 a = t.balanceOf(alice);
        vm.prank(alice);
        t.approve(bob, type(uint256).max);
        vm.prank(bob);
        vm.expectRevert(ParkToken.InsufficientBalance.selector);
        t.transferFrom(alice, carol, a + 1);
    }

    function test_transferFrom_toParkOnlyByPark() public {
        vm.prank(alice);
        t.approve(bob, type(uint256).max);
        vm.prank(bob);
        vm.expectRevert(ParkToken.InvalidReceiver.selector);
        t.transferFrom(alice, address(park), 1);
    }

    function test_approve_revertsForZeroSpender() public {
        vm.prank(alice);
        vm.expectRevert(ParkToken.InvalidSpender.selector);
        t.approve(address(0), 1);
    }

    // ------------------------------------------------------------ permit

    function test_permit() public {
        uint256 deadline = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = _permitSig(ALICE_PK, t, bob, 777, 0, deadline);
        vm.expectEmit(true, true, false, true, address(t));
        emit Approval(alice, bob, 777);
        vm.prank(carol); // anyone may submit it
        t.permit(alice, bob, 777, deadline, v, r, s);
        vm.assertEq(t.allowance(alice, bob), 777, "allowance");
        vm.assertEq(t.nonces(alice), 1, "nonce");
    }

    function test_permit_deadlineEqualToNowWorks() public {
        (uint8 v, bytes32 r, bytes32 s) = _permitSig(ALICE_PK, t, bob, 1, 0, block.timestamp);
        t.permit(alice, bob, 1, block.timestamp, v, r, s);
        vm.assertEq(t.allowance(alice, bob), 1, "allowance");
    }

    function test_permit_replayFails() public {
        uint256 deadline = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = _permitSig(ALICE_PK, t, bob, 777, 0, deadline);
        t.permit(alice, bob, 777, deadline, v, r, s);
        vm.expectRevert(ParkToken.InvalidSignature.selector);
        t.permit(alice, bob, 777, deadline, v, r, s);
    }

    function test_permit_wrongSignerFails() public {
        uint256 deadline = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = _permitSig(BOB_PK, t, bob, 777, 0, deadline);
        vm.expectRevert(ParkToken.InvalidSignature.selector);
        t.permit(alice, bob, 777, deadline, v, r, s);
    }

    function test_permit_changedFieldsFail() public {
        uint256 deadline = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = _permitSig(ALICE_PK, t, bob, 777, 0, deadline);
        vm.expectRevert(ParkToken.InvalidSignature.selector);
        t.permit(alice, bob, 778, deadline, v, r, s);
        vm.expectRevert(ParkToken.InvalidSignature.selector);
        t.permit(alice, carol, 777, deadline, v, r, s);
        vm.expectRevert(ParkToken.InvalidSignature.selector);
        t.permit(alice, bob, 777, deadline + 1, v, r, s);
    }

    function test_permit_expiredFails() public {
        uint256 deadline = block.timestamp - 1;
        (uint8 v, bytes32 r, bytes32 s) = _permitSig(ALICE_PK, t, bob, 777, 0, deadline);
        vm.expectRevert(ParkToken.PermitExpired.selector);
        t.permit(alice, bob, 777, deadline, v, r, s);
    }

    function test_permit_otherChainFails() public {
        uint256 deadline = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = _permitSig(ALICE_PK, t, bob, 777, 0, deadline);
        vm.chainId(6281971);
        vm.expectRevert(ParkToken.InvalidSignature.selector);
        t.permit(alice, bob, 777, deadline, v, r, s);
    }

    function test_permit_otherTokenFails() public {
        ParkToken other = _launch(bob, "Doge Park", "PARK"); // same name, different address
        uint256 deadline = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = _permitSig(ALICE_PK, t, bob, 777, 0, deadline);
        vm.expectRevert(ParkToken.InvalidSignature.selector);
        other.permit(alice, bob, 777, deadline, v, r, s);
    }

    function test_permit_malleableSignatureFails() public {
        uint256 deadline = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = _permitSig(ALICE_PK, t, bob, 777, 0, deadline);
        // The other valid signature for the same digest: s' = n - s, v flipped.
        uint256 n = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;
        bytes32 s2 = bytes32(n - uint256(s));
        uint8 v2 = v == 27 ? 28 : 27;
        vm.expectRevert(ParkToken.InvalidSignature.selector);
        t.permit(alice, bob, 777, deadline, v2, r, s2);
        // the original still works
        t.permit(alice, bob, 777, deadline, v, r, s);
    }

    function test_permit_badVFails() public {
        uint256 deadline = block.timestamp + 1 hours;
        (, bytes32 r, bytes32 s) = _permitSig(ALICE_PK, t, bob, 777, 0, deadline);
        vm.expectRevert(ParkToken.InvalidSignature.selector);
        t.permit(alice, bob, 777, deadline, 0, r, s);
        vm.expectRevert(ParkToken.InvalidSignature.selector);
        t.permit(alice, bob, 777, deadline, 1, r, s);
    }

    function test_permit_zeroOwnerWithGarbageSignatureFails() public {
        // ecrecover returns address(0) for an invalid signature: must not approve for owner 0.
        vm.expectRevert(ParkToken.InvalidSignature.selector);
        t.permit(address(0), bob, 777, block.timestamp, 27, bytes32(0), bytes32(0));
        vm.expectRevert(ParkToken.InvalidSignature.selector);
        t.permit(address(0), bob, 777, block.timestamp, 27, bytes32(uint256(1)), bytes32(uint256(1)));
    }

    function test_permit_zeroSpenderFails() public {
        uint256 deadline = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = _permitSig(ALICE_PK, t, address(0), 777, 0, deadline);
        vm.expectRevert(ParkToken.InvalidSpender.selector);
        t.permit(alice, address(0), 777, deadline, v, r, s);
    }

    function testFuzz_permitOnlyByOwnerKey(uint256 pk, uint256 value, uint256 deadline) public {
        pk = bound(pk, 1, 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364140);
        deadline = bound(deadline, block.timestamp, type(uint64).max);
        address owner = vm.addr(pk);
        (uint8 v, bytes32 r, bytes32 s) = _permitSig(pk, t, bob, value, 0, deadline);
        if (owner != alice) {
            vm.expectRevert(ParkToken.InvalidSignature.selector);
            t.permit(alice, bob, value, deadline, v, r, s);
        }
        t.permit(owner, bob, value, deadline, v, r, s);
        vm.assertEq(t.allowance(owner, bob), value, "allowance");
    }

    // ------------------------------------------------------------ supply

    function testFuzz_transfersKeepSupply(uint256 a, uint256 b) public {
        a = bound(a, 0, t.balanceOf(alice));
        b = bound(b, 0, t.balanceOf(bob));
        vm.prank(alice);
        t.transfer(carol, a);
        vm.prank(bob);
        t.transfer(alice, b);
        uint256 sum = t.balanceOf(alice) + t.balanceOf(bob) + t.balanceOf(carol) + t.balanceOf(address(park));
        vm.assertEq(sum, SUPPLY, "supply");
    }
}
