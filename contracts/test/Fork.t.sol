// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {StocklinePool} from "../src/StocklinePool.sol";
import {StocklineLens} from "../src/StocklineLens.sol";
import {RevenueRouter} from "../src/RevenueRouter.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// Reads the real Coinbase NAV feeds + onchain registry on Base mainnet through StocklinePool.
/// B20 tokens are precompiles that anvil cannot execute, and the registry calls them, so on a fork the registry
/// read fails and the pool fails closed (paused). We check that, then read the feeds with the registry disabled.
contract ForkTest is Test {
    address constant USDC = 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913;
    address constant REGISTRY = 0x3f3E8cf41cdd3b1D118c16471aB0113DfDDd5CaD;
    address constant GOOGLC = 0xb2000000000000000000002D0BA3164cc74f58B7;
    address constant GOOGLC_FEED = 0x5bF49E0ffA937CE2FfF033c739aD7C634c4D34F2;
    address constant TSLAC = 0xb2000000000000000000001e800a7f5189430cD0;
    address constant TSLAC_FEED = 0xFaf869185383a24F8cb00e27BdA6b63B9905DCb4;

    function test_readsRealFeeds() public {
        try vm.createSelectFork("https://mainnet.base.org") {}
        catch {
            vm.skip(true);
        }
        StocklinePool probe = new StocklinePool(IERC20(USDC), address(this), address(new RevenueRouter()), false, 25e6, 300e6);
        probe.listAsset(StocklinePool.Asset(GOOGLC, GOOGLC_FEED, REGISTRY, 5000, 7000, 200, 26 hours, 1e12, 0, true));
        assertTrue(probe.assetState(0).paused); // fail-closed when the registry cannot be read
        StocklinePool pool = new StocklinePool(IERC20(USDC), address(this), address(new RevenueRouter()), false, 25e6, 300e6);
        pool.listAsset(StocklinePool.Asset(GOOGLC, GOOGLC_FEED, address(0), 5000, 7000, 200, 26 hours, 1e12, 0, true));
        pool.listAsset(StocklinePool.Asset(TSLAC, TSLAC_FEED, address(0), 5000, 7000, 400, 26 hours, 1e12, 0, true));
        StocklinePool.AssetState memory g = pool.assetState(0);
        StocklinePool.AssetState memory t = pool.assetState(1);
        assertGt(g.price, 50e8);
        assertGt(t.price, 50e8);
        assertGt(g.updatedAt, 0);
        emit log_named_uint("GOOGLc NAV (8dp)", g.price);
        emit log_named_uint("TSLAc NAV (8dp)", t.price);
        emit log_named_uint("GOOGLc feed age (s)", block.timestamp - g.updatedAt);
        StocklineLens.MarketView memory m = new StocklineLens().marketView(pool);
        emit log_named_uint("session (0 regular, 1 extended, 2 closed)", m.session);
        emit log_named_uint("TSLAc LTV now (bps)", m.assets[1].ltvBpsNow);
        emit log_named_uint("TSLAc gap buffer (bps)", m.assets[1].gapBufferBps);
    }
}
