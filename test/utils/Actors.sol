// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Park} from "../../contracts/Park.sol";
import {ParkToken} from "../../contracts/ParkToken.sol";

/// @dev A trader contract that tries to re-enter the Park when it receives DOGE from a sell.
contract Reenterer {
    Park public immutable park;
    ParkToken public immutable token;
    ParkToken public immutable other;
    uint256 public mode; // 0 none, 1 sell, 2 buy, 3 swap, 4 launch, 5 sellWithPermit
    bool public bubble; // true: let the re-entry revert bubble up (the payout then fails)
    bytes public lastError;
    uint256 public attempts;

    constructor(Park p, ParkToken t, ParkToken o) {
        park = p;
        token = t;
        other = o;
    }

    function setMode(uint256 m, bool b) external {
        mode = m;
        bubble = b;
    }

    function buy(uint256 doge) external {
        park.buy{value: doge}(address(token), 0, block.timestamp);
        token.approve(address(park), type(uint256).max);
    }

    function sell(uint256 amount) external returns (uint256) {
        return park.sell(address(token), amount, 0, block.timestamp);
    }

    receive() external payable {
        if (mode == 0) return;
        attempts++;
        bytes memory data;
        if (mode == 1) data = abi.encodeCall(Park.sell, (address(token), 1e18, 0, block.timestamp));
        else if (mode == 2) data = abi.encodeCall(Park.buy, (address(token), 0, block.timestamp));
        else if (mode == 3) data = abi.encodeCall(Park.swap, (address(token), 1e18, address(other), 0, block.timestamp));
        else if (mode == 4) data = abi.encodeCall(Park.launch, ("Again", "AGN", "", "", 0));
        else data = abi.encodeCall(
            Park.sellWithPermit, (address(token), 1e18, 0, block.timestamp, block.timestamp, 27, bytes32(0), bytes32(0))
        );
        uint256 value = mode == 2 || mode == 4 ? 1 ether : 0;
        (bool ok, bytes memory err) = address(park).call{value: value}(data);
        require(!ok, "re-entry succeeded");
        lastError = err;
        if (bubble) {
            assembly {
                revert(add(err, 32), mload(err))
            }
        }
    }
}

/// @dev A trader contract that cannot receive DOGE.
contract DogeRejecter {
    Park public immutable park;
    ParkToken public immutable token;

    constructor(Park p, ParkToken t) {
        park = p;
        token = t;
    }

    function buyAndApprove() external payable {
        park.buy{value: msg.value}(address(token), 0, block.timestamp);
        token.approve(address(park), type(uint256).max);
    }

    function sell(uint256 amount) external returns (uint256) {
        return park.sell(address(token), amount, 0, block.timestamp);
    }
}

/// @dev Something that looks like an ERC-20 but was not launched by the Park. Records whether it was ever called.
contract FakeToken {
    uint256 public calls;
    mapping(address => uint256) public balanceOf;

    constructor() {
        balanceOf[msg.sender] = 1e30;
    }

    function name() external returns (string memory) {
        calls++;
        return "Fake";
    }

    function transfer(address to, uint256 v) external returns (bool) {
        calls++;
        balanceOf[msg.sender] -= v;
        balanceOf[to] += v;
        return true;
    }

    function transferFrom(address, address to, uint256 v) external returns (bool) {
        calls++;
        balanceOf[to] += v;
        return true;
    }

    function approve(address, uint256) external returns (bool) {
        calls++;
        return true;
    }

    function permit(address, address, uint256, uint256, uint8, bytes32, bytes32) external {
        calls++;
    }
}

/// @dev Sends its DOGE to a target with SELFDESTRUCT (works even without receive/fallback).
contract ForceSend {
    constructor(address payable target) payable {
        selfdestruct(target);
    }
}
