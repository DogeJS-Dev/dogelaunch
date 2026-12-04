// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @title ParkToken
/// @notice A plain, fixed-supply ERC-20 with EIP-2612 permit. One is deployed by the Park for every launch.
/// @dev The whole supply is minted to the deployer (the Park) in the constructor. There is no mint, no burn, no owner,
///      no pause, no blacklist, no fee and no hook. The one rule beyond plain ERC-20: tokens can reach the Park only
///      when the Park itself moves them (a sell), so nobody can lose tokens by sending them to the Park by mistake and
///      the Park's stored reserve always equals its balance.
contract ParkToken {
    /// @notice Every launch has exactly this many tokens (18 decimals).
    uint256 public constant totalSupply = 1_000_000_000 * 1e18;

    /// @notice The EIP-2612 permit type hash.
    bytes32 public constant PERMIT_TYPEHASH =
        keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)");

    bytes32 private constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");

    /// @dev Upper bound for `s` in a non-malleable secp256k1 signature (secp256k1n / 2).
    uint256 private constant HALF_N = 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    /// @notice The Park that deployed this token and holds the pool's reserve.
    address public immutable park;

    bytes32 private immutable nameHash;
    uint256 private immutable initialChainId;
    bytes32 private immutable initialDomainSeparator;

    /// @notice The token's name, set once.
    string public name;
    /// @notice The token's symbol, set once.
    string public symbol;

    /// @notice Balance of each holder.
    mapping(address => uint256) public balanceOf;
    /// @notice Allowance given by an owner to a spender.
    mapping(address => mapping(address => uint256)) public allowance;
    /// @notice The next permit nonce of each owner.
    mapping(address => uint256) public nonces;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    error InsufficientBalance();
    error InsufficientAllowance();
    error InvalidReceiver();
    error InvalidSpender();
    error PermitExpired();
    error InvalidSignature();

    /// @param name_ The token name (checked by the Park).
    /// @param symbol_ The token symbol (checked by the Park).
    constructor(string memory name_, string memory symbol_) {
        park = msg.sender;
        name = name_;
        symbol = symbol_;
        nameHash = keccak256(bytes(name_));
        initialChainId = block.chainid;
        initialDomainSeparator = _domainSeparator(keccak256(bytes(name_)));
        balanceOf[msg.sender] = totalSupply;
        emit Transfer(address(0), msg.sender, totalSupply);
    }

    /// @notice Number of decimals: always 18.
    /// @return The number 18.
    function decimals() external pure returns (uint8) {
        return 18;
    }

    /// @notice Move `value` tokens from the caller to `to`.
    /// @param to The receiver. Not the zero address, this token, or the Park.
    /// @param value The amount.
    /// @return Always true (failures revert).
    function transfer(address to, uint256 value) external returns (bool) {
        _transfer(msg.sender, to, value);
        return true;
    }

    /// @notice Move `value` tokens from `from` to `to` using the caller's allowance.
    /// @dev An allowance of type(uint256).max is never decreased.
    /// @param from The owner of the tokens.
    /// @param to The receiver. Not the zero address or this token; the Park only when the Park is the caller.
    /// @param value The amount.
    /// @return Always true (failures revert).
    function transferFrom(address from, address to, uint256 value) external returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        if (allowed != type(uint256).max) {
            if (allowed < value) revert InsufficientAllowance();
            unchecked {
                allowance[from][msg.sender] = allowed - value;
            }
        }
        _transfer(from, to, value);
        return true;
    }

    /// @notice Let `spender` move up to `value` of the caller's tokens.
    /// @param spender The spender (not the zero address).
    /// @param value The allowance; type(uint256).max means unlimited.
    /// @return Always true.
    function approve(address spender, uint256 value) external returns (bool) {
        _approve(msg.sender, spender, value);
        return true;
    }

    /// @notice EIP-2612: set an allowance with the owner's signature instead of a transaction from the owner.
    /// @param owner The token owner who signed.
    /// @param spender The spender.
    /// @param value The allowance.
    /// @param deadline Last timestamp at which the signature is valid.
    /// @param v Signature recovery id (27 or 28).
    /// @param r Signature r.
    /// @param s Signature s (lower half of the curve order only).
    function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)
        external
    {
        if (deadline < block.timestamp) revert PermitExpired();
        if (uint256(s) > HALF_N || (v != 27 && v != 28)) revert InvalidSignature();
        bytes32 digest;
        unchecked {
            digest = keccak256(
                abi.encodePacked(
                    "\x19\x01",
                    DOMAIN_SEPARATOR(),
                    keccak256(abi.encode(PERMIT_TYPEHASH, owner, spender, value, nonces[owner]++, deadline))
                )
            );
        }
        address signer = ecrecover(digest, v, r, s);
        if (signer == address(0) || signer != owner) revert InvalidSignature();
        _approve(owner, spender, value);
    }

    /// @notice The EIP-712 domain separator for permit signatures (follows the current chain id).
    /// @return The domain separator.
    function DOMAIN_SEPARATOR() public view returns (bytes32) {
        return block.chainid == initialChainId ? initialDomainSeparator : _domainSeparator(nameHash);
    }

    function _domainSeparator(bytes32 nameHash_) private view returns (bytes32) {
        return keccak256(abi.encode(DOMAIN_TYPEHASH, nameHash_, keccak256("1"), block.chainid, address(this)));
    }

    function _approve(address owner, address spender, uint256 value) private {
        if (spender == address(0)) revert InvalidSpender();
        allowance[owner][spender] = value;
        emit Approval(owner, spender, value);
    }

    function _transfer(address from, address to, uint256 value) private {
        if (to == address(0) || to == address(this)) revert InvalidReceiver();
        // Tokens enter the Park only through the Park's own sell path, so its stored reserve equals its balance.
        if (to == park && msg.sender != park) revert InvalidReceiver();
        uint256 bal = balanceOf[from];
        if (bal < value) revert InsufficientBalance();
        unchecked {
            balanceOf[from] = bal - value;
            // Cannot overflow: the sum of all balances is the fixed totalSupply.
            balanceOf[to] += value;
        }
        emit Transfer(from, to, value);
    }
}
