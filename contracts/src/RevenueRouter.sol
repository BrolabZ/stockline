// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

interface IStocklinePoolForRouter {
    function debtOf(address agent) external view returns (uint256);
    function repay(address agent, uint256 amount) external returns (uint256);
    function ownerOfAgent(address agent) external view returns (address);
}

/// @title RevenueRouter
/// @notice One minimal clone per credit account. The agent uses this address as its x402 `payTo`.
/// `sweep()` (callable by anyone, e.g. the keeper) repays the agent's debt first and forwards the rest to the owner.
contract RevenueRouter {
    using SafeERC20 for IERC20;

    address public pool;
    IERC20 public usdc;
    address public agent;

    event Swept(address indexed agent, uint256 repaid, uint256 forwarded, address indexed owner);

    error AlreadyInitialized();

    function initialize(address pool_, address usdc_, address agent_) external {
        if (pool != address(0)) revert AlreadyInitialized();
        pool = pool_;
        usdc = IERC20(usdc_);
        agent = agent_;
    }

    function sweep() external returns (uint256 repaid, uint256 forwarded) {
        uint256 bal = usdc.balanceOf(address(this));
        if (bal == 0) return (0, 0);
        IStocklinePoolForRouter p = IStocklinePoolForRouter(pool);
        uint256 debt = p.debtOf(agent);
        if (debt > 0) {
            uint256 amt = bal < debt ? bal : debt;
            usdc.forceApprove(pool, amt);
            repaid = p.repay(agent, amt);
        }
        forwarded = usdc.balanceOf(address(this));
        address owner = p.ownerOfAgent(agent);
        if (forwarded > 0) usdc.safeTransfer(owner, forwarded);
        emit Swept(agent, repaid, forwarded, owner);
    }
}
