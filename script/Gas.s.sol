// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "../test/utils/Test.sol";
import {Park} from "../contracts/Park.sol";
import {ParkToken} from "../contracts/ParkToken.sol";

/// @dev Real transactions for the gas table, run against a throw-away anvil by scripts/gas.mjs. The order of the
///      transactions is fixed: scripts/gas.mjs labels the receipts in this order.
contract Gas is Test {
    string internal constant DESC =
        "A token with a full 280 byte description. Much gas, very measure. A token with a full 280 byte description. Much gas, very measure. A token with a full 280 byte description. Much gas, very measure. A token with a full 280 byte description. Much gas, very measure. 280 bytes, ok!!!";

    Park internal park;
    address internal a;
    address internal b;
    uint256 internal soon;

    function run() external {
        uint256 k0 = vm.envUint("DEV_KEY_0");
        uint256 k1 = vm.envUint("DEV_KEY_1");
        soon = block.timestamp + 1 hours;
        bytes memory img = _image();

        vm.startBroadcast(k0);
        park = new Park(3000 ether, 100, 0, 0, address(0)); //                                          0 deploy
        a = park.launch("No Image", "NOIMG", "", "", 0); //                            1 launch, no image
        b = park.launch("Image Four KB", "IMG4K", "", img, 0); //                      2 launch, 4 KB image
        park.launch{value: 10 ether}("Image And Buy", "IMGBUY", DESC, img, 0); //      3 launch, 4 KB + 280 B + first buy
        park.buy{value: 10 ether}(a, 0, soon); //                                      4 buy, first trade of a pool
        park.buy{value: 10 ether}(a, 0, soon); //                                      5 buy, later trade
        vm.stopBroadcast();

        vm.startBroadcast(k1);
        park.buy{value: 10 ether}(b, 0, soon); //                                      6 buy, new holder
        vm.stopBroadcast();

        uint256 quarter = ParkToken(a).balanceOf(vm.addr(k0)) / 4;
        vm.startBroadcast(k0);
        ParkToken(a).approve(address(park), quarter); //                               7 approve
        park.sell(a, quarter, 0, soon); //                                             8 sell
        vm.stopBroadcast();

        _sellWithPermit(k0, quarter); //                                               9 sellWithPermit

        vm.startBroadcast(k0);
        ParkToken(a).approve(address(park), quarter); //                               10 approve
        park.swap(a, quarter, b, 0, soon); //                                          11 swap
        vm.stopBroadcast();
    }

    function _sellWithPermit(uint256 key, uint256 amount) internal {
        address owner = vm.addr(key);
        ParkToken t = ParkToken(a);
        bytes32 structHash = keccak256(abi.encode(t.PERMIT_TYPEHASH(), owner, address(park), amount, t.nonces(owner), soon));
        (uint8 v, bytes32 r, bytes32 s) =
            vm.sign(key, keccak256(abi.encodePacked("\x19\x01", t.DOMAIN_SEPARATOR(), structHash)));
        vm.startBroadcast(key);
        park.sellWithPermit(a, amount, 0, soon, soon, v, r, s);
        vm.stopBroadcast();
    }

    /// @dev 4096 non-zero bytes, like real compressed image data.
    function _image() internal pure returns (bytes memory img) {
        img = new bytes(4096);
        for (uint256 i; i < 4096; ++i) {
            uint8 x = uint8(uint256(keccak256(abi.encode(i))));
            img[i] = bytes1(x == 0 ? 1 : x);
        }
    }
}
