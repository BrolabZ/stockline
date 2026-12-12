// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {StocklinePool} from "./StocklinePool.sol";
import {IB20Asset} from "./interfaces/IExternal.sol";

/// @title StocklineLens
/// @notice Read-only aggregation for the UI, SDK and MCP server (kept out of the pool for contract-size reasons).
contract StocklineLens {
    uint256 internal constant PRICE_TO_USDC = 1e10;

    struct CollateralView {
        uint256 assetId;
        address token;
        address feed;
        uint256 raw;
        uint256 price;
        uint256 updatedAt;
        bool paused;
        bool fresh;
        uint256 valueUsdc;
        uint256 ltvBpsNow;
        uint256 gapBufferBps;
        uint256 ltvBpsOpen;
        uint256 liqLtvBps;
        uint256 dailyVolBps;
        uint256 uiMultiplier; // display only (0 if the token does not expose it)
    }

    struct AccountView {
        address agent;
        address owner;
        address router;
        bool active;
        bool airbag;
        uint256 debt;
        uint256 borrowPower;
        uint256 borrowPowerOpen;
        uint256 liqPower;
        uint8 tier;
        uint32 cleanCycles;
        uint32 lateCycles;
        uint32 drawCount;
        uint128 spentToday;
        uint128 totalDrawn;
        uint128 totalRepaid;
        uint64 cycleStart;
        uint256 routerBalance;
        uint8 session;
        uint256 nextReopen;
        uint8 liquidation;
        StocklinePool.Mandate mandate;
        CollateralView[] collateral;
    }

    struct MarketView {
        uint8 session;
        uint256 nextReopen;
        uint256 lastReopen;
        uint256 timestamp;
        uint256 cash;
        uint256 debt;
        uint256 supplyRateBps;
        uint256 borrowRateBps;
        uint256 utilizationBps;
        uint256 agents;
        CollateralView[] assets;
    }

    function collateralView(StocklinePool pool, uint256 id, uint256 raw, uint8 tier)
        public
        view
        returns (CollateralView memory c)
    {
        StocklinePool.Asset memory a = pool.assetConfig(id);
        StocklinePool.AssetState memory st = pool.assetState(id);
        c.assetId = id;
        c.token = a.token;
        c.feed = a.feed;
        c.raw = raw;
        c.price = st.price;
        c.updatedAt = st.updatedAt;
        c.paused = st.paused;
        c.fresh = st.fresh;
        c.valueUsdc = raw * st.price / PRICE_TO_USDC;
        (c.ltvBpsNow, c.gapBufferBps, c.ltvBpsOpen) = pool.ltvFor(id, tier, st);
        c.liqLtvBps = a.liqLtvBps;
        c.dailyVolBps = a.dailyVolBps;
        // B20 tokens are precompiles without bytecode: use a raw staticcall, never a high-level call.
        (bool ok, bytes memory data) = a.token.staticcall{gas: 50_000}(abi.encodeWithSelector(IB20Asset.uiMultiplier.selector));
        if (ok && data.length >= 32) c.uiMultiplier = abi.decode(data, (uint256));
    }

    function accountView(StocklinePool pool, address agent) external view returns (AccountView memory v) {
        StocklinePool.Account memory a = pool.accountInfo(agent);
        v.agent = agent;
        v.owner = a.owner;
        v.router = a.router;
        v.active = a.active;
        v.airbag = a.airbag;
        v.debt = pool.debtOf(agent);
        (v.borrowPower, v.borrowPowerOpen, v.liqPower) = pool.borrowPowerOf(agent);
        v.tier = pool.tierFor(a.cleanCycles);
        v.cleanCycles = a.cleanCycles;
        v.lateCycles = a.lateCycles;
        v.drawCount = a.drawCount;
        v.spentToday = a.spentDay == uint32(block.timestamp / 1 days) ? a.spentToday : 0;
        v.totalDrawn = a.totalDrawn;
        v.totalRepaid = a.totalRepaid;
        v.cycleStart = a.cycleStart;
        if (a.router != address(0)) v.routerBalance = pool.asset() == address(0) ? 0 : _bal(pool.asset(), a.router);
        (v.session, v.nextReopen,) = pool.currentSession();
        v.liquidation = uint8(pool.liquidationStatus(agent));
        v.mandate = pool.mandateOf(agent);

        uint256 n = pool.assetCount();
        uint256 count;
        for (uint256 id; id < n; id++) {
            if (pool.collateralOf(agent, id) != 0) count++;
        }
        v.collateral = new CollateralView[](count);
        uint256 k;
        for (uint256 id; id < n; id++) {
            uint256 raw = pool.collateralOf(agent, id);
            if (raw != 0) v.collateral[k++] = collateralView(pool, id, raw, v.tier);
        }
    }

    function marketView(StocklinePool pool) external view returns (MarketView memory m) {
        (m.session, m.nextReopen, m.lastReopen) = pool.currentSession();
        m.timestamp = block.timestamp;
        (m.cash, m.debt, m.supplyRateBps, m.borrowRateBps, m.utilizationBps, m.agents) = pool.poolView();
        uint256 n = pool.assetCount();
        m.assets = new CollateralView[](n);
        for (uint256 id; id < n; id++) {
            m.assets[id] = collateralView(pool, id, 0, 0);
        }
    }

    function _bal(address token, address who) internal view returns (uint256 b) {
        (bool ok, bytes memory data) = token.staticcall(abi.encodeWithSignature("balanceOf(address)", who));
        if (ok && data.length >= 32) b = abi.decode(data, (uint256));
    }
}
