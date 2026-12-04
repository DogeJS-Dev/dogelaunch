// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "../test/utils/Test.sol";
import {Park} from "../contracts/Park.sol";
import {ParkToken} from "../contracts/ParkToken.sol";

/// @dev Fills a local development chain with sample data for the web page: deploys the Park (3000 DOGE virtual
///      reserve, 1% fee split half and half, 5 DOGE launch fee), launches three tokens and trades them from several accounts. Run by scripts/chain.mjs,
///      which passes the local test keys in DEV_KEY_0..DEV_KEY_4.
contract Dev is Test {
    bytes internal constant COIN_PNG = hex"89504e470d0a1a0a0000000d4948445200000020000000200806000000737a7af40000007c4944415478da6360180524801d6ddaff89c1036631d51d82cbe04f07fdb062aa3a84584b89750c5d2da7c811d4b29c6c4750d3726c8ea0bbe52439825696a33b82eebe272a14068d03686539c1681875c0a803068d03466e3930e045f1a0a88c06bc3a1e140d92016f920d8a46e9a068960f8a8ec9a0e99a0d6b0000956921aa4326903d0000000049454e44ae426082";

    function run() external {
        uint256[5] memory k;
        for (uint256 i; i < 5; ++i) k[i] = vm.envUint(string.concat("DEV_KEY_", vm.toString(i)));
        uint256 soon = block.timestamp + 1 days; // the chain script spaces blocks 10 minutes apart

        vm.startBroadcast(k[0]);
        // 1% fee: half stays in each pool, half is set aside for the first dev account; 5 DOGE per launch
        Park park = new Park(3000 ether, 100, 50, 5 ether, vm.addr(k[0]));
        ParkToken a = ParkToken(
            park.launch{value: 105 ether}(
                "Doge Park", "PARK", "The first token in the park. Much test, very local.", COIN_PNG, 0
            )
        );
        vm.stopBroadcast();

        vm.startBroadcast(k[1]);
        ParkToken b = ParkToken(park.launch{value: 5 ether}("Moon Shiba", "MSHIB", "To the moon, then a nap.", "", 0));
        park.buy{value: 50 ether}(address(a), 0, soon);
        vm.stopBroadcast();

        vm.startBroadcast(k[2]);
        ParkToken c = ParkToken(park.launch{value: 30 ether}("Much Wow", "WOW", "Wow.", COIN_PNG, 0));
        park.buy{value: 30 ether}(address(b), 0, soon);
        vm.stopBroadcast();

        vm.startBroadcast(k[3]);
        park.buy{value: 200 ether}(address(a), 0, soon);
        park.buy{value: 10 ether}(address(c), 0, soon);
        vm.stopBroadcast();

        vm.startBroadcast(k[4]);
        park.buy{value: 500 ether}(address(b), 0, soon);
        vm.stopBroadcast();

        // Sells: one with approve + sell, one with a permit, one swap.
        vm.startBroadcast(k[1]);
        uint256 half = a.balanceOf(vm.addr(k[1])) / 2;
        a.approve(address(park), half);
        park.sell(address(a), half, 0, soon);
        vm.stopBroadcast();

        _permitSell(park, b, k[4], soon);

        vm.startBroadcast(k[3]);
        uint256 some = a.balanceOf(vm.addr(k[3])) / 4;
        a.approve(address(park), some);
        park.swap(address(a), some, address(c), 0, soon);
        park.buy{value: 42 ether}(address(c), 0, soon);
        vm.stopBroadcast();
    }

    function _permitSell(Park park, ParkToken b, uint256 key, uint256 soon) internal {
        address owner = vm.addr(key);
        uint256 part = b.balanceOf(owner) / 3;
        bytes32 structHash =
            keccak256(abi.encode(b.PERMIT_TYPEHASH(), owner, address(park), part, b.nonces(owner), soon));
        (uint8 v, bytes32 r, bytes32 s) =
            vm.sign(key, keccak256(abi.encodePacked("\x19\x01", b.DOMAIN_SEPARATOR(), structHash)));
        vm.startBroadcast(key);
        park.sellWithPermit(address(b), part, 0, soon, soon, v, r, s);
        vm.stopBroadcast();
    }
}
