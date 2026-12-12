// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// Chainlink AggregatorV3 (the Coinbase NAV feeds on Base implement this; answer = total-return price per raw token, 8 decimals).
interface IAggregatorV3 {
    function decimals() external view returns (uint8);
    function description() external view returns (string memory);
    function latestRoundData()
        external
        view
        returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound);
}

/// Coinbase Onchain (oracle) Registry on Base mainnet: 0x3f3E8cf41cdd3b1D118c16471aB0113DfDDd5CaD.
/// paused = true during a corporate action, while the NAV feed holds its last value.
interface IOnchainRegistry {
    function getOracleParams(address token) external view returns (uint256 multiplier, bool paused);
}

/// The ERC-8056 subset of a B20 Asset used for display only (collateral is always accounted in raw units).
interface IB20Asset {
    function uiMultiplier() external view returns (uint256);
    function newUIMultiplier() external view returns (uint256);
    function effectiveAt() external view returns (uint256);
}
