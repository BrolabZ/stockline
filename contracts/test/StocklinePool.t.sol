// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test, Vm} from "forge-std/Test.sol";
import {StocklinePool} from "../src/StocklinePool.sol";
import {StocklineLens} from "../src/StocklineLens.sol";
import {RevenueRouter} from "../src/RevenueRouter.sol";
import {MarketClock} from "../src/MarketClock.sol";
import {MockB20, MockNavFeed, MockOnchainRegistry, MockUSDC} from "../src/mocks/Mocks.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

contract StocklinePoolTest is Test {
    MockUSDC usdc;
    MockB20 googl;
    MockNavFeed feed;
    MockOnchainRegistry registry;
    StocklinePool pool;
    StocklineLens lens;

    address admin = makeAddr("admin");
    address lender = makeAddr("lender");
    address owner = makeAddr("owner");
    address agent = makeAddr("agent");
    address seller = makeAddr("filingdesk");
    address stranger = makeAddr("stranger");
    address liquidator = makeAddr("liquidator");

    int256 constant PRICE = 268_09606591; // $268.09606591, 8 dp (live GOOGLc NAV on 2026-12-11)

    function utc(uint256 y, uint256 m, uint256 d, uint256 hh, uint256 mm) internal pure returns (uint256) {
        return MarketClock.daysFromCivil(y, m, d) * 1 days + hh * 1 hours + mm * 1 minutes;
    }

    function setUp() public {
        vm.warp(utc(2026, 12, 11, 17, 0)); // Friday 12:00 EST, REGULAR
        usdc = new MockUSDC();
        googl = new MockB20("Mock Alphabet (Stockline test)", "GOOGLc", admin, 10e8);
        registry = new MockOnchainRegistry(admin);
        feed = new MockNavFeed("Coinbase GOOGL (mock)", PRICE, admin);
        RevenueRouter impl = new RevenueRouter();
        pool = new StocklinePool(IERC20(address(usdc)), admin, address(impl), true, 1_000e6, 50_000e6);
        lens = new StocklineLens();

        vm.prank(admin);
        pool.listAsset(
            StocklinePool.Asset({
                token: address(googl),
                feed: address(feed),
                registry: address(registry),
                baseLtvBps: 5000,
                liqLtvBps: 7000,
                dailyVolBps: 200,
                maxAgeOpen: 26 hours,
                supplyCap: 1_000_000e8,
                totalRaw: 0,
                enabled: true
            })
        );

        usdc.mint(lender, 10_000e6);
        vm.startPrank(lender);
        usdc.approve(address(pool), type(uint256).max);
        pool.deposit(10_000e6, lender);
        vm.stopPrank();

        vm.prank(admin);
        googl.mint(owner, 10e8);
        vm.startPrank(owner);
        pool.openAccount(agent, _mandate(2e6, 10e6, false));
        googl.approve(address(pool), type(uint256).max);
        pool.depositCollateral(agent, 0, 1e8); // 1 GOOGLc ~ $268.10
        vm.stopPrank();
    }

    function _mandate(uint128 perDraw, uint128 daily, bool any) internal view returns (StocklinePool.Mandate memory m) {
        address[] memory payees = new address[](1);
        payees[0] = seller;
        m = StocklinePool.Mandate({perDrawCap: perDraw, dailyCap: daily, expiry: 0, allowAnyPayee: any, payees: payees});
    }

    function _setPrice(int256 p) internal {
        vm.prank(admin);
        feed.setAnswer(p, block.timestamp);
    }

    // ------------------------------------------------------------ draws and mandate
    function test_drawFor402_sendsUsdcToAgent_andEmits() public {
        bytes32 ref = keccak256("https://filingdesk/GOOGLc#1");
        vm.expectEmit(true, true, true, true);
        emit StocklinePool.Drawn(agent, seller, 20_000, ref, 20_000);
        vm.prank(agent);
        pool.drawFor402(20_000, seller, ref);
        assertEq(usdc.balanceOf(agent), 20_000);
        assertEq(pool.debtOf(agent), 20_000);
    }

    function test_mandateErrors() public {
        vm.startPrank(agent);
        vm.expectRevert(abi.encodeWithSelector(StocklinePool.PayeeNotAllowed.selector, stranger));
        pool.drawFor402(10_000, stranger, bytes32(0));
        vm.expectRevert(abi.encodeWithSelector(StocklinePool.PerDrawCapExceeded.selector, 3e6, 2e6));
        pool.drawFor402(3e6, seller, bytes32(0));
        for (uint256 i; i < 5; i++) pool.drawFor402(2e6, seller, bytes32(i));
        vm.expectRevert(abi.encodeWithSelector(StocklinePool.DailyCapExceeded.selector, 10e6, 10e6));
        pool.drawFor402(1, seller, bytes32(0));
        vm.stopPrank();
        // next day the window resets
        vm.warp(block.timestamp + 1 days);
        _setPrice(PRICE);
        vm.prank(agent);
        pool.drawFor402(1e6, seller, bytes32(0));
    }

    function test_killSwitch() public {
        vm.prank(owner);
        pool.revokeAgent(agent);
        vm.prank(agent);
        vm.expectRevert(StocklinePool.AgentNotActive.selector);
        pool.drawFor402(1e4, seller, bytes32(0));
    }

    function test_onlyAgentCanDraw_onlyOwnerManages() public {
        vm.prank(stranger);
        vm.expectRevert(StocklinePool.AgentNotActive.selector);
        pool.drawFor402(1e4, seller, bytes32(0));
        vm.prank(stranger);
        vm.expectRevert(StocklinePool.NotAccountOwner.selector);
        pool.revokeAgent(agent);
    }

    // ------------------------------------------------------------ repay, router, tiers
    function test_routerSweep_repaysAndForwards_andTiersUp() public {
        vm.prank(agent);
        pool.drawFor402(20_000, seller, bytes32("a"));
        address router = pool.routerOf(agent);
        usdc.mint(router, 50_000); // x402 customers paid the agent's report
        (uint256 repaid, uint256 forwarded) = RevenueRouter(router).sweep();
        assertEq(repaid, 20_000);
        assertEq(forwarded, 30_000);
        assertEq(usdc.balanceOf(owner), 30_000);
        assertEq(pool.debtOf(agent), 0);
        assertEq(pool.tierFor(pool.accountInfo(agent).cleanCycles), 1);
    }

    function test_lateCycleDoesNotTierUp() public {
        vm.prank(agent);
        pool.drawFor402(20_000, seller, bytes32("a"));
        vm.warp(block.timestamp + 8 days);
        _setPrice(PRICE);
        uint256 debt = pool.debtOf(agent);
        usdc.mint(address(this), debt);
        usdc.approve(address(pool), debt);
        pool.repay(agent, debt);
        StocklinePool.Account memory a = pool.accountInfo(agent);
        assertEq(a.cleanCycles, 0);
        assertEq(a.lateCycles, 1);
    }

    function test_interestAccrues() public {
        vm.prank(agent);
        pool.drawFor402(2e6, seller, bytes32("a"));
        vm.warp(block.timestamp + 30 days);
        assertGt(pool.debtOf(agent), 2e6);
        assertGt(pool.totalAssets(), 10_000e6);
    }

    // ------------------------------------------------------------ session-aware risk
    function test_borrowPower_regular_extended_closed() public {
        (uint256 nowP, uint256 openP, uint256 liqP) = pool.borrowPowerOf(agent);
        uint256 value = 268_096065; // 1 GOOGLc in USDC (6 dp)
        assertEq(openP, value * 5000 / 10_000);
        assertEq(nowP, openP); // REGULAR
        assertEq(liqP, value * 7000 / 10_000);

        vm.warp(utc(2026, 12, 11, 22, 0)); // Fri 17:00 EST, EXTENDED
        (nowP,,) = pool.borrowPowerOf(agent);
        assertEq(nowP, value * 4700 / 10_000);

        vm.warp(utc(2026, 12, 12, 12, 0)); // Saturday: CLOSED, reopen Mon 01:00 UTC (37 h)
        (nowP, openP,) = pool.borrowPowerOf(agent);
        uint256 gap = pool.gapBufferBps(200, 37 hours);
        assertEq(gap, 578); // 2.33 * 2% * sqrt(37/24) = 5.785%
        assertEq(nowP, value * (5000 - gap) / 10_000);
        assertLt(nowP, openP);
    }

    function test_gapBufferVector() public view {
        assertEq(pool.gapBufferBps(400, 2 days), 1318); // 2.33 * 4% * sqrt(2) = 13.18%
        assertEq(pool.gapBufferBps(200, 0), 0);
    }

    function test_drawAboveWeekendPowerIsRefused() public {
        vm.prank(owner);
        pool.setMandate(agent, _mandate(200e6, 500e6, false));
        vm.warp(utc(2026, 12, 12, 12, 0)); // Saturday
        (uint256 nowP,,) = pool.borrowPowerOf(agent);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(StocklinePool.InsufficientBorrowPower.selector, nowP + 1, nowP));
        pool.drawFor402(nowP + 1, seller, bytes32(0));
    }

    function test_corporateActionPauseUsesFrozenPath() public {
        vm.prank(admin);
        registry.setPaused(address(googl), true);
        (uint256 nowP, uint256 openP,) = pool.borrowPowerOf(agent);
        uint256 gap72 = pool.gapBufferBps(200, 72 hours);
        assertEq(nowP, 268_096065 * (5000 - gap72) / 10_000);
        assertLt(nowP, openP);
    }

    function test_tierBonusRaisesLtv() public {
        vm.startPrank(admin);
        uint16[5] memory bonus = [uint16(0), 250, 500, 750, 1000];
        uint32[5] memory thr = [uint32(0), 1, 2, 3, 4];
        pool.setRiskParams(bonus, thr, 300, 7 days);
        vm.stopPrank();
        for (uint256 i; i < 2; i++) {
            vm.prank(agent);
            pool.drawFor402(10_000, seller, bytes32(i));
            usdc.mint(address(this), 10_000);
            usdc.approve(address(pool), 10_000);
            pool.repay(agent, 10_000);
        }
        (, uint256 openP,) = pool.borrowPowerOf(agent);
        assertEq(openP, uint256(268_096065) * 5500 / 10_000); // tier 2 -> +500 bps
    }

    // ------------------------------------------------------------ liquidation guards
    function _underwater() internal {
        vm.prank(owner);
        pool.setMandate(agent, _mandate(200e6, 500e6, true));
        vm.prank(agent);
        pool.drawFor402(134e6, seller, bytes32("big")); // ~50% LTV
        _setPrice(PRICE * 60 / 100); // -40%: debt 134 > liqPower 0.7*160.9 = 112.6
    }

    function test_liquidation_allowedWhenOpenAndFresh() public {
        _underwater();
        assertEq(uint8(pool.liquidationStatus(agent)), uint8(StocklinePool.LiqStatus.LIQUIDATABLE));
        pool.startAuction(agent, 0, false);
        vm.warp(block.timestamp + 15 minutes);
        uint256 px = pool.auctionPrice(agent, 0);
        assertEq(px, uint256(PRICE * 60 / 100) * (10_000 - 400) / 10_000); // 4% after half the auction
        usdc.mint(liquidator, 200e6);
        vm.startPrank(liquidator);
        usdc.approve(address(pool), type(uint256).max);
        (uint256 raw, uint256 cost) = pool.buyAuction(agent, 0, 1e8, 200e6);
        vm.stopPrank();
        assertGt(raw, 0);
        assertEq(googl.balanceOf(liquidator), raw);
        assertLt(pool.debtOf(agent), 134e6 + 1e6 - cost + 1);
    }

    function test_noLiquidationWhileMarketClosed() public {
        _underwater();
        vm.warp(utc(2026, 12, 12, 12, 0)); // Saturday
        assertEq(uint8(pool.liquidationStatus(agent)), uint8(StocklinePool.LiqStatus.BLOCKED_MARKET_CLOSED));
        vm.expectRevert(StocklinePool.MarketClosedNoLiquidation.selector);
        pool.startAuction(agent, 0, false);
    }

    function test_noLiquidationUntilFirstPrintAfterReopen() public {
        _underwater();
        // Last print Friday 19:59 EST. With the default 26 h max age the feed is simply stale on Sunday night:
        vm.warp(utc(2026, 12, 12, 0, 59));
        _setPrice(PRICE * 60 / 100);
        vm.warp(utc(2026, 12, 14, 2, 0)); // Sunday 21:00 EST: reopened
        vm.expectRevert(StocklinePool.FrozenFeedNoLiquidation.selector);
        pool.startAuction(agent, 0, false);
        // Even with a lax max age, the pre-weekend print is not enough: we need a print after the reopen.
        vm.prank(admin);
        pool.updateAsset(0, 5000, 7000, 200, 72 hours, 1_000_000e8, true);
        vm.expectRevert(StocklinePool.AwaitingFirstPrintAfterReopen.selector);
        pool.startAuction(agent, 0, false);
        _setPrice(PRICE * 60 / 100); // first fresh print after reopen
        pool.startAuction(agent, 0, false);
    }

    function test_noLiquidationAgainstPausedFeed() public {
        _underwater();
        vm.prank(admin);
        registry.setPaused(address(googl), true);
        vm.expectRevert(StocklinePool.FrozenFeedNoLiquidation.selector);
        pool.startAuction(agent, 0, false);
        // unpause: the old print predates the observed pause, so we still wait for a new one
        pool.pokeAsset(0);
        vm.prank(admin);
        registry.setPaused(address(googl), false);
        vm.warp(block.timestamp + 1);
        vm.expectRevert(StocklinePool.AwaitingFirstPrintAfterReopen.selector);
        pool.startAuction(agent, 0, false);
        _setPrice(PRICE * 60 / 100);
        pool.startAuction(agent, 0, false);
    }

    function test_airbagSellsQuarterEarly() public {
        vm.startPrank(owner);
        pool.setMandate(agent, _mandate(200e6, 500e6, true));
        pool.setAirbag(agent, true);
        vm.stopPrank();
        vm.prank(agent);
        pool.drawFor402(134e6, seller, bytes32("big"));
        _setPrice(PRICE * 75 / 100); // liqPower = 0.7*201 = 140.7; debt 134 > 90% of that, not liquidatable
        assertEq(uint8(pool.liquidationStatus(agent)), uint8(StocklinePool.LiqStatus.HEALTHY));
        vm.expectRevert(StocklinePool.NotLiquidatable.selector);
        pool.startAuction(agent, 0, false);
        pool.startAuction(agent, 0, true);
        (,,,, uint128 lot,) = pool.auctions(agent, 0);
        assertEq(lot, 0.25e8);
    }

    // ------------------------------------------------------------ admin, lenders, views
    function test_sessionOverride_testnetOnly() public {
        vm.prank(admin);
        pool.setSessionOverride(3, uint64(block.timestamp + 10 hours));
        (uint8 s, uint256 reopen,) = pool.currentSession();
        assertEq(s, 2);
        assertEq(reopen, block.timestamp + 10 hours);

        RevenueRouter impl = new RevenueRouter();
        StocklinePool mainnetLike = new StocklinePool(IERC20(address(usdc)), admin, address(impl), false, 25e6, 300e6);
        vm.prank(admin);
        vm.expectRevert(StocklinePool.OverrideNotAllowed.selector);
        mainnetLike.setSessionOverride(3, 0);
    }

    function test_lenderWithdrawLimitedByCash() public {
        vm.prank(owner);
        pool.setMandate(agent, _mandate(200e6, 500e6, true));
        vm.prank(agent);
        pool.drawFor402(100e6, seller, bytes32(0));
        assertEq(pool.maxWithdraw(lender), 9_900e6);
    }

    function test_caps() public {
        vm.prank(admin);
        pool.setCaps(1e6, 50_000e6);
        vm.prank(agent);
        vm.expectRevert(StocklinePool.AccountDebtCapExceeded.selector);
        pool.drawFor402(2e6, seller, bytes32(0));
    }

    function test_withdrawCollateralKeepsLimit() public {
        vm.prank(owner);
        pool.setMandate(agent, _mandate(200e6, 500e6, true));
        vm.prank(agent);
        pool.drawFor402(100e6, seller, bytes32(0));
        vm.prank(owner);
        vm.expectRevert(StocklinePool.WithdrawWouldBreachLimit.selector);
        pool.withdrawCollateral(agent, 0, 0.5e8, owner);
    }

    function test_lensViews() public {
        vm.prank(agent);
        pool.drawFor402(20_000, seller, bytes32("a"));
        StocklineLens.AccountView memory v = lens.accountView(pool, agent);
        assertEq(v.owner, owner);
        assertEq(v.debt, 20_000);
        assertEq(v.collateral.length, 1);
        assertEq(v.collateral[0].uiMultiplier, 1e18);
        assertEq(v.mandate.payees[0], seller);
        StocklineLens.MarketView memory m = lens.marketView(pool);
        assertEq(m.assets.length, 1);
        assertEq(m.session, 0);
    }

    function test_faucet() public {
        vm.prank(stranger);
        googl.faucet();
        assertEq(googl.balanceOf(stranger), 10e8);
        vm.prank(stranger);
        vm.expectRevert(bytes("faucet: once per day"));
        googl.faucet();
    }
}
