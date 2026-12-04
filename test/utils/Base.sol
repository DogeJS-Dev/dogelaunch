// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "./Test.sol";
import {Park} from "../../contracts/Park.sol";
import {ParkToken} from "../../contracts/ParkToken.sol";

/// @dev Shared set-up: a Park like the default deployment (3000 DOGE virtual reserve, 1% fee) and a few funded users
///      with known private keys (for permits).
abstract contract Base is Test {
    uint256 internal constant VIRTUAL = 3000 ether;
    uint256 internal constant FEE = 100;
    uint256 internal constant SUPPLY = 1_000_000_000 ether;

    Park internal park;

    uint256 internal constant ALICE_PK = 0xA11CE;
    uint256 internal constant BOB_PK = 0xB0B;
    uint256 internal constant CAROL_PK = 0xCA401;
    address internal alice;
    address internal bob;
    address internal carol;

    bytes32 internal constant PERMIT_TYPEHASH =
        keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)");

    function setUp() public virtual {
        park = new Park(VIRTUAL, FEE, 0, 0, address(0));
        alice = vm.addr(ALICE_PK);
        bob = vm.addr(BOB_PK);
        carol = vm.addr(CAROL_PK);
        vm.label(alice, "alice");
        vm.label(bob, "bob");
        vm.label(carol, "carol");
        vm.deal(alice, 1_000_000 ether);
        vm.deal(bob, 1_000_000 ether);
        vm.deal(carol, 1_000_000 ether);
        vm.warp(1_800_000_000);
    }

    function _launch(address who, string memory name, string memory symbol) internal returns (ParkToken) {
        vm.prank(who);
        return ParkToken(park.launch(name, symbol, "", "", 0));
    }

    function _buy(address who, ParkToken t, uint256 doge) internal returns (uint256 out) {
        vm.prank(who);
        out = park.buy{value: doge}(address(t), 0, block.timestamp);
    }

    function _sell(address who, ParkToken t, uint256 amount) internal returns (uint256 out) {
        vm.startPrank(who);
        t.approve(address(park), amount);
        out = park.sell(address(t), amount, 0, block.timestamp);
        vm.stopPrank();
    }

    function _permitSig(uint256 pk, ParkToken t, address spender, uint256 value, uint256 nonce, uint256 deadline)
        internal
        view
        returns (uint8 v, bytes32 r, bytes32 s)
    {
        bytes32 structHash = keccak256(abi.encode(PERMIT_TYPEHASH, vm.addr(pk), spender, value, nonce, deadline));
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", t.DOMAIN_SEPARATOR(), structHash));
        (v, r, s) = vm.sign(pk, digest);
    }

    function _reserves(ParkToken t) internal view returns (uint256 realDoge, uint256 reserveToken) {
        Park.Info memory i = park.info(address(t));
        return (i.realDoge, i.reserveToken);
    }

    /// @dev k = (VIRTUAL + realDoge) * reserveToken, which fits easily in uint256 for test-sized amounts.
    function _k(ParkToken t) internal view returns (uint256) {
        (uint256 d, uint256 r) = _reserves(t);
        return (VIRTUAL + d) * r;
    }
}
