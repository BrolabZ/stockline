// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/// Testnet stand-in for a Coinbase B20 tokenized stock: 8 decimals, non-rebasing, ERC-8056 UI multiplier,
/// plus a public faucet so anyone can try Stockline on Base Sepolia.
contract MockB20 is ERC20, Ownable {
    uint256 public multiplier = 1e18;
    uint256 public newUIMultiplier;
    uint256 public effectiveAt;
    uint256 public faucetAmount;
    mapping(address => uint256) public lastFaucet;

    event UIMultiplierUpdated(uint256 oldMultiplier, uint256 newMultiplier, uint256 effectiveAtTimestamp);

    constructor(string memory name_, string memory symbol_, address owner_, uint256 faucetAmount_)
        ERC20(name_, symbol_)
        Ownable(owner_)
    {
        faucetAmount = faucetAmount_;
    }

    function decimals() public pure override returns (uint8) {
        return 8;
    }

    function uiMultiplier() public view returns (uint256) {
        if (effectiveAt != 0 && block.timestamp >= effectiveAt) return newUIMultiplier;
        return multiplier;
    }

    function balanceOfUI(address account) external view returns (uint256) {
        return balanceOf(account) * uiMultiplier() / 1e18;
    }

    function totalSupplyUI() external view returns (uint256) {
        return totalSupply() * uiMultiplier() / 1e18;
    }

    function updateUIMultiplier(uint256 newMultiplier, uint256 at) external onlyOwner {
        multiplier = uiMultiplier();
        newUIMultiplier = newMultiplier;
        effectiveAt = at;
        emit UIMultiplierUpdated(multiplier, newMultiplier, at);
    }

    function mint(address to, uint256 amount) external onlyOwner {
        _mint(to, amount);
    }

    /// Public faucet: `faucetAmount` raw units per address per 24h.
    function faucet() external {
        require(block.timestamp >= lastFaucet[msg.sender] + 1 days, "faucet: once per day");
        lastFaucet[msg.sender] = block.timestamp;
        _mint(msg.sender, faucetAmount);
    }
}

/// Testnet stand-in for a Coinbase/Chainlink total-return NAV feed (8 decimals). The keeper mirrors the live
/// Base mainnet feed into it so testnet prices track the real ones.
contract MockNavFeed is Ownable {
    string public description;
    int256 public answer;
    uint256 public updatedAt;
    uint80 public roundId;
    mapping(address => bool) public updaters;

    constructor(string memory description_, int256 answer_, address owner_) Ownable(owner_) {
        description = description_;
        answer = answer_;
        updatedAt = block.timestamp;
        roundId = 1;
    }

    function decimals() external pure returns (uint8) {
        return 8;
    }

    function setUpdater(address who, bool ok) external onlyOwner {
        updaters[who] = ok;
    }

    function setAnswer(int256 answer_, uint256 updatedAt_) external {
        require(msg.sender == owner() || updaters[msg.sender], "feed: not updater");
        answer = answer_;
        updatedAt = updatedAt_ == 0 ? block.timestamp : updatedAt_;
        roundId++;
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        return (roundId, answer, updatedAt, updatedAt, roundId);
    }
}

/// Testnet stand-in for the Coinbase onchain registry (corporate-action pause flag).
contract MockOnchainRegistry is Ownable {
    mapping(address => bool) public paused;
    mapping(address => uint256) public multiplierOf;

    constructor(address owner_) Ownable(owner_) {}

    function setPaused(address token, bool p) external onlyOwner {
        paused[token] = p;
    }

    function getOracleParams(address token) external view returns (uint256 multiplier, bool isPaused) {
        uint256 m = multiplierOf[token];
        return (m == 0 ? 1e18 : m, paused[token]);
    }
}

/// Local-only USDC (6 decimals). Base Sepolia uses real Sepolia USDC so x402 works.
contract MockUSDC is ERC20 {
    constructor() ERC20("USD Coin", "USDC") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}
