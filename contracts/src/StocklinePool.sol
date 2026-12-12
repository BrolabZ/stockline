// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ERC4626, ERC20, IERC20} from "@openzeppelin/contracts/token/ERC20/extensions/ERC4626.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

import {MarketClock} from "./MarketClock.sol";
import {IAggregatorV3, IOnchainRegistry} from "./interfaces/IExternal.sol";
import {RevenueRouter} from "./RevenueRouter.sol";

/// @title StocklinePool
/// @notice USDC credit lines for AI agents, collateralised by B20 tokenized stocks on Base.
///  - Lenders deposit USDC into an ERC-4626 vault (slUSDC) and earn the borrow rate.
///  - A human owner opens a credit account for an agent EOA, posts stock collateral and sets a mandate.
///  - The agent draws exactly what an x402 payment needs (`drawFor402`) and repays from revenue (RevenueRouter).
///  - Risk is market-session aware: Chainlink NAV feeds freeze on weekends/holidays and during corporate actions,
///    so borrowing power shrinks by a gap-risk buffer while frozen, and liquidation is refused until the first
///    fresh NAV print after the market reopens ("never liquidate against a frozen feed").
contract StocklinePool is ERC4626, Ownable2Step, Pausable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    // ---------------------------------------------------------------- types
    struct Asset {
        address token; // B20 tokenized stock (8 decimals, non-rebasing)
        address feed; // Chainlink total-return NAV feed (8 decimals)
        address registry; // Coinbase onchain registry (paused flag), zero to skip
        uint16 baseLtvBps;
        uint16 liqLtvBps;
        uint16 dailyVolBps; // 1-day volatility used for the gap buffer
        uint32 maxAgeOpen; // max feed age while the market is open (heartbeat is 24h)
        uint128 supplyCap; // raw units
        uint128 totalRaw;
        bool enabled;
    }

    struct Mandate {
        uint128 perDrawCap; // USDC 6 dp
        uint128 dailyCap; // USDC 6 dp
        uint64 expiry; // 0 = never
        bool allowAnyPayee;
        address[] payees; // max 8
    }

    struct Account {
        address owner;
        address router;
        bool active;
        bool airbag;
        uint64 cycleStart;
        uint32 cleanCycles;
        uint32 lateCycles;
        uint32 spentDay;
        uint32 drawCount;
        uint128 spentToday;
        uint256 debtScaled;
        uint128 totalDrawn;
        uint128 totalRepaid;
    }

    struct Auction {
        uint64 start;
        bool airbag;
        uint16 maxDiscountBps;
        uint128 startPrice; // feed answer, 8 dp
        uint128 lotRaw;
        uint128 soldRaw;
    }

    struct AssetState {
        uint256 price;
        uint256 updatedAt;
        bool paused;
        bool fresh;
    }

    enum LiqStatus {
        HEALTHY,
        LIQUIDATABLE,
        BLOCKED_MARKET_CLOSED,
        BLOCKED_FROZEN_FEED,
        BLOCKED_AWAITING_FIRST_PRINT
    }

    // ---------------------------------------------------------------- constants
    uint256 internal constant RAY = 1e27;
    uint256 internal constant BPS = 10_000;
    uint256 internal constant YEAR = 365 days;
    uint256 internal constant PRICE_TO_USDC = 1e10; // raw(8) * price(8) / 1e10 = USDC(6)
    uint256 internal constant FROZEN_UNKNOWN_SECS = 72 hours;
    uint256 public constant Z_X100 = 233; // 99% one-sided normal quantile
    uint8 public constant MAX_PAYEES = 8;

    // ---------------------------------------------------------------- config
    Asset[] internal _assets;
    mapping(address token => uint256 idPlusOne) public assetIdOf;
    mapping(uint256 nyDay => bool) public holidays;

    uint16[5] public tierBonusBps = [0, 250, 500, 750, 1000];
    uint32[5] public tierThresholds = [0, 1, 3, 7, 15];
    uint16 public extendedPenaltyBps = 300;
    uint64 public termSeconds = 7 days;

    uint16 public baseRateBps = 200;
    uint16 public slope1Bps = 800;
    uint16 public slope2Bps = 10_000;
    uint16 public kinkBps = 8_000;

    uint256 public accountDebtCap;
    uint256 public globalDebtCap;

    uint32 public auctionDuration = 30 minutes;
    uint16 public liqMaxDiscountBps = 800;
    uint16 public airbagMaxDiscountBps = 200;
    uint16 public airbagTriggerBps = 9_000; // debt > 90% of liqPower

    address public immutable routerImplementation;
    bool public immutable allowSessionOverride;

    // testnet-only demo override of the market clock
    uint8 public overrideSession; // 0 none, else Session + 1
    uint64 public overrideReopen;
    uint64 public overrideLastReopen;

    // ---------------------------------------------------------------- state
    uint256 public borrowIndex = RAY;
    uint256 public totalScaledDebt;
    uint64 public lastAccrual;

    mapping(address agent => Account) internal _accounts;
    mapping(address agent => Mandate) internal _mandates;
    mapping(address agent => mapping(uint256 assetId => uint256 raw)) public collateralOf;
    mapping(address agent => mapping(uint256 assetId => Auction)) public auctions;
    mapping(uint256 assetId => uint256) public lastPausedSeen;

    address[] public agents;

    // ---------------------------------------------------------------- events
    event AssetListed(uint256 indexed assetId, address indexed token, address feed);
    event AssetUpdated(uint256 indexed assetId);
    event AccountOpened(address indexed agent, address indexed owner, address router);
    event MandateSet(address indexed agent, uint256 perDrawCap, uint256 dailyCap, uint64 expiry, bool allowAnyPayee, address[] payees);
    event AgentRevoked(address indexed agent);
    event AgentReactivated(address indexed agent);
    event AirbagSet(address indexed agent, bool enabled);
    event CollateralDeposited(address indexed agent, uint256 indexed assetId, uint256 raw);
    event CollateralWithdrawn(address indexed agent, uint256 indexed assetId, uint256 raw);
    event Drawn(address indexed agent, address indexed payee, uint256 amount, bytes32 indexed ref, uint256 debtAfter);
    event Repaid(address indexed agent, address indexed payer, uint256 amount, uint256 debtAfter);
    event CycleClosed(address indexed agent, bool clean, uint256 duration, uint32 cleanCycles);
    event TierChanged(address indexed agent, uint8 oldTier, uint8 newTier);
    event AuctionStarted(address indexed agent, uint256 indexed assetId, bool airbag, uint256 startPrice, uint256 lotRaw);
    event AuctionFill(address indexed agent, uint256 indexed assetId, address indexed buyer, uint256 raw, uint256 cost);
    event PauseSeen(uint256 indexed assetId, uint256 at);
    event SessionOverride(uint8 session, uint64 reopenAt);
    event HolidaySet(uint256 nyDay, bool closed);
    event CapsSet(uint256 accountDebtCap, uint256 globalDebtCap);
    event Accrued(uint256 borrowIndex, uint256 ratePerYearBps);

    // ---------------------------------------------------------------- errors
    error AccountExists();
    error NotAccountOwner();
    error AgentNotActive();
    error UnknownAsset();
    error AssetDisabled();
    error SupplyCapExceeded();
    error ZeroAmount();
    error MandateExpired();
    error PerDrawCapExceeded(uint256 amount, uint256 cap);
    error DailyCapExceeded(uint256 spent, uint256 cap);
    error PayeeNotAllowed(address payee);
    error TooManyPayees();
    error InsufficientBorrowPower(uint256 debtAfter, uint256 borrowPower);
    error AccountDebtCapExceeded();
    error GlobalDebtCapExceeded();
    error InsufficientLiquidity();
    error WithdrawWouldBreachLimit();
    error MarketClosedNoLiquidation();
    error FrozenFeedNoLiquidation();
    error AwaitingFirstPrintAfterReopen();
    error NotLiquidatable();
    error AirbagNotEligible();
    error AuctionLive();
    error AuctionNotLive();
    error NoCollateral();
    error NothingToCover();
    error Slippage();
    error OverrideNotAllowed();
    error BadParams();

    constructor(IERC20 usdc_, address owner_, address routerImpl_, bool allowSessionOverride_, uint256 accountDebtCap_, uint256 globalDebtCap_)
        ERC4626(usdc_)
        ERC20("Stockline USDC", "slUSDC")
        Ownable(owner_)
    {
        routerImplementation = routerImpl_;
        allowSessionOverride = allowSessionOverride_;
        accountDebtCap = accountDebtCap_;
        globalDebtCap = globalDebtCap_;
        lastAccrual = uint64(block.timestamp);
        // NYSE closed days in the demo window.
        holidays[MarketClock.daysFromCivil(2026, 12, 25)] = true;
        holidays[MarketClock.daysFromCivil(2027, 1, 1)] = true;
    }

    // ================================================================ admin
    function listAsset(Asset calldata a) external onlyOwner returns (uint256 id) {
        if (a.token == address(0) || a.feed == address(0) || assetIdOf[a.token] != 0) revert BadParams();
        if (a.baseLtvBps >= a.liqLtvBps || a.liqLtvBps > 9_000) revert BadParams();
        _assets.push(a);
        id = _assets.length - 1;
        _assets[id].totalRaw = 0;
        assetIdOf[a.token] = id + 1;
        emit AssetListed(id, a.token, a.feed);
    }

    function updateAsset(uint256 id, uint16 baseLtv, uint16 liqLtv, uint16 dailyVol, uint32 maxAge, uint128 cap, bool enabled)
        external
        onlyOwner
    {
        if (id >= _assets.length || baseLtv >= liqLtv || liqLtv > 9_000) revert BadParams();
        Asset storage a = _assets[id];
        (a.baseLtvBps, a.liqLtvBps, a.dailyVolBps, a.maxAgeOpen, a.supplyCap, a.enabled) =
            (baseLtv, liqLtv, dailyVol, maxAge, cap, enabled);
        emit AssetUpdated(id);
    }

    function setCaps(uint256 accountCap, uint256 globalCap) external onlyOwner {
        (accountDebtCap, globalDebtCap) = (accountCap, globalCap);
        emit CapsSet(accountCap, globalCap);
    }

    function setRiskParams(uint16[5] calldata bonus, uint32[5] calldata thresholds, uint16 extPenalty, uint64 term)
        external
        onlyOwner
    {
        tierBonusBps = bonus;
        tierThresholds = thresholds;
        extendedPenaltyBps = extPenalty;
        termSeconds = term;
    }

    function setRateModel(uint16 base, uint16 s1, uint16 s2, uint16 kink) external onlyOwner {
        if (kink == 0 || kink >= BPS) revert BadParams();
        _accrue();
        (baseRateBps, slope1Bps, slope2Bps, kinkBps) = (base, s1, s2, kink);
    }

    function setAuctionParams(uint32 duration, uint16 liqDiscount, uint16 airbagDiscount, uint16 airbagTrigger) external onlyOwner {
        if (duration == 0 || liqDiscount >= BPS || airbagDiscount >= BPS) revert BadParams();
        (auctionDuration, liqMaxDiscountBps, airbagMaxDiscountBps, airbagTriggerBps) = (duration, liqDiscount, airbagDiscount, airbagTrigger);
    }

    function setHoliday(uint256 nyDay, bool closed) external onlyOwner {
        holidays[nyDay] = closed;
        emit HolidaySet(nyDay, closed);
    }

    /// Testnet demo only: force a session (0 = clear, 1 REGULAR, 2 EXTENDED, 3 CLOSED) and, for CLOSED, the reopen time.
    function setSessionOverride(uint8 s, uint64 reopenAt) external onlyOwner {
        if (!allowSessionOverride) revert OverrideNotAllowed();
        if (s > 3) revert BadParams();
        bool wasClosed = _session() == MarketClock.Session.CLOSED;
        overrideSession = s;
        overrideReopen = reopenAt;
        if (wasClosed && _session() != MarketClock.Session.CLOSED) overrideLastReopen = uint64(block.timestamp);
        emit SessionOverride(s, reopenAt);
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    // ================================================================ session
    function _session() internal view returns (MarketClock.Session) {
        if (overrideSession != 0) return MarketClock.Session(overrideSession - 1);
        return MarketClock.session(block.timestamp, holidays);
    }

    function _nextReopen() internal view returns (uint256) {
        if (overrideSession != 0) {
            if (overrideSession - 1 != uint8(MarketClock.Session.CLOSED)) return block.timestamp;
            return overrideReopen > block.timestamp ? overrideReopen : block.timestamp + 1 hours;
        }
        return MarketClock.nextReopen(block.timestamp, holidays);
    }

    function _lastReopen() internal view returns (uint256) {
        uint256 natural = MarketClock.lastReopen(block.timestamp, holidays);
        return overrideLastReopen > natural ? overrideLastReopen : natural;
    }

    function currentSession() external view returns (uint8 session, uint256 nextReopen, uint256 lastReopen) {
        return (uint8(_session()), _nextReopen(), _lastReopen());
    }

    // ================================================================ oracle
    function assetCount() external view returns (uint256) {
        return _assets.length;
    }

    function assetConfig(uint256 id) external view returns (Asset memory) {
        return _assets[id];
    }

    function assetState(uint256 id) public view returns (AssetState memory s) {
        Asset storage a = _assets[id];
        (, int256 answer,, uint256 updatedAt,) = IAggregatorV3(a.feed).latestRoundData();
        s.price = answer > 0 ? uint256(answer) : 0;
        s.updatedAt = updatedAt;
        if (a.registry != address(0)) {
            try IOnchainRegistry(a.registry).getOracleParams{gas: 200_000}(a.token) returns (uint256, bool p) {
                s.paused = p;
            } catch {
                s.paused = true; // fail closed
            }
        }
        s.fresh = !s.paused && s.price > 0 && updatedAt <= block.timestamp && block.timestamp - updatedAt <= a.maxAgeOpen;
    }

    /// Anyone (the keeper) may record that a corporate-action pause was observed; liquidation then needs a print after it.
    function pokeAsset(uint256 id) public returns (bool paused) {
        paused = assetState(id).paused;
        if (paused) {
            lastPausedSeen[id] = block.timestamp;
            emit PauseSeen(id, block.timestamp);
        }
    }

    // ================================================================ risk math
    function tierFor(uint32 cleanCycles) public view returns (uint8 t) {
        for (uint8 i = 4; i > 0; i--) {
            if (cleanCycles >= tierThresholds[i]) return i;
        }
        return 0;
    }

    /// Gap buffer in bps: z * dailyVol * sqrt(secondsFrozen / 1 day).
    function gapBufferBps(uint256 dailyVolBps, uint256 secondsFrozen) public pure returns (uint256) {
        uint256 sqrtDays1e9 = Math.sqrt(secondsFrozen * 1e18 / 1 days);
        return Z_X100 * dailyVolBps * sqrtDays1e9 / (100 * 1e9);
    }

    /// LTV now (session aware), the gap buffer applied, and the open-market LTV for comparison.
    function ltvFor(uint256 id, uint8 tier, AssetState memory st)
        public
        view
        returns (uint256 ltvNow, uint256 gap, uint256 ltvOpen)
    {
        Asset storage a = _assets[id];
        ltvOpen = uint256(a.baseLtvBps) + tierBonusBps[tier];
        uint256 ceiling = uint256(a.liqLtvBps) - 500;
        if (ltvOpen > ceiling) ltvOpen = ceiling;
        ltvNow = ltvOpen;
        MarketClock.Session s = _session();
        if (s == MarketClock.Session.EXTENDED) ltvNow -= Math.min(ltvNow, extendedPenaltyBps);
        if (s == MarketClock.Session.CLOSED || !st.fresh) {
            uint256 secs = s == MarketClock.Session.CLOSED ? _nextReopen() - block.timestamp : 0;
            if (!st.fresh && s != MarketClock.Session.CLOSED) secs = FROZEN_UNKNOWN_SECS;
            if (st.paused && secs < FROZEN_UNKNOWN_SECS) secs = FROZEN_UNKNOWN_SECS;
            gap = gapBufferBps(a.dailyVolBps, secs);
            ltvNow -= Math.min(ltvNow, gap);
        }
    }

    function _powers(address agent)
        internal
        view
        returns (uint256 borrowPower, uint256 borrowPowerOpen, uint256 liqPower)
    {
        uint8 tier = tierFor(_accounts[agent].cleanCycles);
        uint256 n = _assets.length;
        for (uint256 id; id < n; id++) {
            uint256 raw = collateralOf[agent][id];
            if (raw == 0) continue;
            AssetState memory st = assetState(id);
            uint256 value = raw * st.price / PRICE_TO_USDC;
            (uint256 ltvNow,, uint256 ltvOpen) = ltvFor(id, tier, st);
            borrowPower += value * ltvNow / BPS;
            borrowPowerOpen += value * ltvOpen / BPS;
            liqPower += value * _assets[id].liqLtvBps / BPS;
        }
    }

    /// Can this account be liquidated right now, and if not, why.
    function liquidationStatus(address agent) public view returns (LiqStatus) {
        return _liqStatus(agent, BPS);
    }

    function _liqStatus(address agent, uint256 triggerBps) internal view returns (LiqStatus) {
        uint256 debt = debtOf(agent);
        (,, uint256 liqPower) = _powers(agent);
        if (debt == 0 || debt * BPS <= liqPower * triggerBps) return LiqStatus.HEALTHY;
        if (_session() == MarketClock.Session.CLOSED) return LiqStatus.BLOCKED_MARKET_CLOSED;
        uint256 reopen = _lastReopen();
        uint256 n = _assets.length;
        for (uint256 id; id < n; id++) {
            if (collateralOf[agent][id] == 0) continue;
            AssetState memory st = assetState(id);
            if (!st.fresh) return LiqStatus.BLOCKED_FROZEN_FEED;
            if (st.updatedAt < reopen || st.updatedAt <= lastPausedSeen[id]) return LiqStatus.BLOCKED_AWAITING_FIRST_PRINT;
        }
        return LiqStatus.LIQUIDATABLE;
    }

    function _requireLiquidationAllowed(LiqStatus s) internal pure {
        if (s == LiqStatus.LIQUIDATABLE) return;
        if (s == LiqStatus.BLOCKED_MARKET_CLOSED) revert MarketClosedNoLiquidation();
        if (s == LiqStatus.BLOCKED_FROZEN_FEED) revert FrozenFeedNoLiquidation();
        if (s == LiqStatus.BLOCKED_AWAITING_FIRST_PRINT) revert AwaitingFirstPrintAfterReopen();
        revert NotLiquidatable();
    }

    // ================================================================ interest
    function _cash() internal view returns (uint256) {
        return IERC20(asset()).balanceOf(address(this));
    }

    function ratePerYearBps(uint256 cash, uint256 debt) public view returns (uint256) {
        if (debt == 0) return baseRateBps;
        uint256 u = debt * BPS / (cash + debt);
        if (u <= kinkBps) return baseRateBps + uint256(slope1Bps) * u / kinkBps;
        return uint256(baseRateBps) + slope1Bps + uint256(slope2Bps) * (u - kinkBps) / (BPS - kinkBps);
    }

    function currentBorrowIndex() public view returns (uint256) {
        uint256 dt = block.timestamp - lastAccrual;
        if (dt == 0 || totalScaledDebt == 0) return borrowIndex;
        uint256 debt = Math.mulDiv(totalScaledDebt, borrowIndex, RAY);
        uint256 rate = ratePerYearBps(_cash(), debt);
        return borrowIndex + Math.mulDiv(borrowIndex, rate * dt, BPS * YEAR);
    }

    function _accrue() internal {
        uint256 idx = currentBorrowIndex();
        if (idx != borrowIndex) {
            borrowIndex = idx;
            emit Accrued(idx, ratePerYearBps(_cash(), totalDebt()));
        }
        lastAccrual = uint64(block.timestamp);
    }

    function totalDebt() public view returns (uint256) {
        return Math.mulDiv(totalScaledDebt, currentBorrowIndex(), RAY, Math.Rounding.Ceil);
    }

    function debtOf(address agent) public view returns (uint256) {
        return Math.mulDiv(_accounts[agent].debtScaled, currentBorrowIndex(), RAY, Math.Rounding.Ceil);
    }

    // ================================================================ ERC-4626 (lenders)
    function totalAssets() public view override returns (uint256) {
        return _cash() + totalDebt();
    }

    function _decimalsOffset() internal pure override returns (uint8) {
        return 6;
    }

    function maxWithdraw(address owner_) public view override returns (uint256) {
        return Math.min(super.maxWithdraw(owner_), _cash());
    }

    function maxRedeem(address owner_) public view override returns (uint256) {
        return Math.min(super.maxRedeem(owner_), convertToShares(_cash()));
    }

    function _deposit(address caller, address receiver, uint256 assets, uint256 shares) internal override nonReentrant {
        _accrue();
        super._deposit(caller, receiver, assets, shares);
    }

    function _withdraw(address caller, address receiver, address owner_, uint256 assets, uint256 shares)
        internal
        override
        nonReentrant
    {
        _accrue();
        if (assets > _cash()) revert InsufficientLiquidity();
        super._withdraw(caller, receiver, owner_, assets, shares);
    }

    // ================================================================ accounts
    function openAccount(address agent, Mandate calldata m) external whenNotPaused returns (address router) {
        Account storage a = _accounts[agent];
        if (a.owner != address(0)) revert AccountExists();
        if (agent == address(0)) revert BadParams();
        router = Clones.clone(routerImplementation);
        RevenueRouter(router).initialize(address(this), asset(), agent);
        a.owner = msg.sender;
        a.router = router;
        a.active = true;
        agents.push(agent);
        emit AccountOpened(agent, msg.sender, router);
        _setMandate(agent, m);
    }

    modifier onlyAccountOwner(address agent) {
        if (_accounts[agent].owner != msg.sender) revert NotAccountOwner();
        _;
    }

    function setMandate(address agent, Mandate calldata m) external onlyAccountOwner(agent) {
        _setMandate(agent, m);
    }

    function _setMandate(address agent, Mandate calldata m) internal {
        if (m.payees.length > MAX_PAYEES) revert TooManyPayees();
        _mandates[agent] = m;
        emit MandateSet(agent, m.perDrawCap, m.dailyCap, m.expiry, m.allowAnyPayee, m.payees);
    }

    /// Kill switch: every later draw by this agent reverts. Repayment still works.
    function revokeAgent(address agent) external onlyAccountOwner(agent) {
        _accounts[agent].active = false;
        emit AgentRevoked(agent);
    }

    function reactivateAgent(address agent) external onlyAccountOwner(agent) {
        _accounts[agent].active = true;
        emit AgentReactivated(agent);
    }

    function setAirbag(address agent, bool enabled) external onlyAccountOwner(agent) {
        _accounts[agent].airbag = enabled;
        emit AirbagSet(agent, enabled);
    }

    function depositCollateral(address agent, uint256 id, uint256 raw) external nonReentrant onlyAccountOwner(agent) {
        if (id >= _assets.length) revert UnknownAsset();
        Asset storage a = _assets[id];
        if (!a.enabled) revert AssetDisabled();
        if (raw == 0) revert ZeroAmount();
        if (uint256(a.totalRaw) + raw > a.supplyCap) revert SupplyCapExceeded();
        IERC20(a.token).safeTransferFrom(msg.sender, address(this), raw);
        a.totalRaw += uint128(raw);
        collateralOf[agent][id] += raw;
        emit CollateralDeposited(agent, id, raw);
    }

    function withdrawCollateral(address agent, uint256 id, uint256 raw, address to)
        external
        nonReentrant
        onlyAccountOwner(agent)
    {
        _accrue();
        if (raw == 0 || collateralOf[agent][id] < raw) revert ZeroAmount();
        if (auctions[agent][id].start != 0 && _auctionLive(auctions[agent][id])) revert AuctionLive();
        collateralOf[agent][id] -= raw;
        _assets[id].totalRaw -= uint128(raw);
        uint256 debt = debtOf(agent);
        if (debt > 0) {
            (uint256 power,,) = _powers(agent);
            if (debt > power) revert WithdrawWouldBreachLimit();
        }
        IERC20(_assets[id].token).safeTransfer(to, raw);
        emit CollateralWithdrawn(agent, id, raw);
    }

    // ================================================================ draw / repay
    /// Draw USDC to the agent EOA for an x402 payment (exact/EIP-3009 must be signed by the holder of the USDC).
    /// `ref` = keccak256(resourceUrl, nonce) from the SDK, so each draw is tied to one paid API call.
    function drawFor402(uint256 amount, address payee, bytes32 ref) external nonReentrant whenNotPaused {
        _accrue();
        address agent = msg.sender;
        Account storage a = _accounts[agent];
        if (!a.active) revert AgentNotActive();
        if (amount == 0) revert ZeroAmount();
        Mandate storage m = _mandates[agent];
        if (m.expiry != 0 && block.timestamp > m.expiry) revert MandateExpired();
        if (amount > m.perDrawCap) revert PerDrawCapExceeded(amount, m.perDrawCap);
        uint32 day = uint32(block.timestamp / 1 days);
        if (a.spentDay != day) {
            a.spentDay = day;
            a.spentToday = 0;
        }
        if (uint256(a.spentToday) + amount > m.dailyCap) revert DailyCapExceeded(a.spentToday, m.dailyCap);
        if (!m.allowAnyPayee && !_isPayee(m, payee)) revert PayeeNotAllowed(payee);

        uint256 debt = debtOf(agent);
        (uint256 power,,) = _powers(agent);
        if (debt + amount > power) revert InsufficientBorrowPower(debt + amount, power);
        if (debt + amount > accountDebtCap) revert AccountDebtCapExceeded();
        if (totalDebt() + amount > globalDebtCap) revert GlobalDebtCapExceeded();
        if (amount > _cash()) revert InsufficientLiquidity();

        if (debt == 0) a.cycleStart = uint64(block.timestamp);
        uint256 scaled = Math.mulDiv(amount, RAY, borrowIndex, Math.Rounding.Ceil);
        a.debtScaled += scaled;
        totalScaledDebt += scaled;
        a.spentToday += uint128(amount);
        a.totalDrawn += uint128(amount);
        a.drawCount += 1;

        IERC20(asset()).safeTransfer(agent, amount);
        emit Drawn(agent, payee, amount, ref, debt + amount);
    }

    function _isPayee(Mandate storage m, address payee) internal view returns (bool) {
        uint256 n = m.payees.length;
        for (uint256 i; i < n; i++) {
            if (m.payees[i] == payee) return true;
        }
        return false;
    }

    /// Anyone may repay an agent's debt (its RevenueRouter does this from x402 income).
    function repay(address agent, uint256 amount) external nonReentrant returns (uint256 paid) {
        _accrue();
        uint256 debt = debtOf(agent);
        if (debt == 0 || amount == 0) return 0;
        paid = amount >= debt ? debt : amount;
        IERC20(asset()).safeTransferFrom(msg.sender, address(this), paid);
        _reduceDebt(agent, paid, debt, true);
        _accounts[agent].totalRepaid += uint128(paid);
        emit Repaid(agent, msg.sender, paid, debt - paid);
    }

    function _reduceDebt(address agent, uint256 paid, uint256 debt, bool voluntary) internal {
        Account storage a = _accounts[agent];
        if (paid >= debt) {
            totalScaledDebt -= a.debtScaled;
            a.debtScaled = 0;
            _closeCycle(agent, a, voluntary);
        } else {
            uint256 scaled = Math.mulDiv(paid, RAY, borrowIndex);
            if (scaled > a.debtScaled) scaled = a.debtScaled;
            a.debtScaled -= scaled;
            totalScaledDebt -= scaled;
        }
    }

    function _closeCycle(address agent, Account storage a, bool voluntary) internal {
        uint256 duration = block.timestamp - a.cycleStart;
        bool clean = voluntary && duration <= termSeconds;
        uint8 oldTier = tierFor(a.cleanCycles);
        if (clean) a.cleanCycles += 1;
        else a.lateCycles += 1;
        emit CycleClosed(agent, clean, duration, a.cleanCycles);
        uint8 newTier = tierFor(a.cleanCycles);
        if (newTier != oldTier) emit TierChanged(agent, oldTier, newTier);
    }

    // ================================================================ auctions (liquidation + airbag)
    function _auctionLive(Auction storage au) internal view returns (bool) {
        return au.start != 0 && block.timestamp <= au.start + auctionDuration && au.soldRaw < au.lotRaw;
    }

    function _pokeCollateral(address agent) internal {
        uint256 n = _assets.length;
        for (uint256 id; id < n; id++) {
            if (collateralOf[agent][id] != 0) pokeAsset(id);
        }
    }

    /// Start a Dutch auction of an agent's collateral. Liquidation needs the account underwater AND a live,
    /// fresh market (first NAV print after reopen). Airbag (opt-in) sells at most 25% at a small discount earlier.
    function startAuction(address agent, uint256 id, bool airbag) external nonReentrant whenNotPaused {
        _accrue();
        _pokeCollateral(agent);
        Auction storage au = auctions[agent][id];
        if (_auctionLive(au)) revert AuctionLive();
        uint256 raw = collateralOf[agent][id];
        if (raw == 0) revert NoCollateral();
        if (airbag) {
            if (!_accounts[agent].airbag) revert AirbagNotEligible();
            LiqStatus s = _liqStatus(agent, airbagTriggerBps);
            if (s == LiqStatus.HEALTHY) revert AirbagNotEligible();
            _requireLiquidationAllowed(s);
        } else {
            _requireLiquidationAllowed(_liqStatus(agent, BPS));
        }
        AssetState memory st = assetState(id);
        uint256 lot = airbag ? raw / 4 : raw;
        auctions[agent][id] = Auction({
            start: uint64(block.timestamp),
            airbag: airbag,
            maxDiscountBps: airbag ? airbagMaxDiscountBps : liqMaxDiscountBps,
            startPrice: uint128(st.price),
            lotRaw: uint128(lot),
            soldRaw: 0
        });
        emit AuctionStarted(agent, id, airbag, st.price, lot);
    }

    function auctionPrice(address agent, uint256 id) public view returns (uint256) {
        Auction storage au = auctions[agent][id];
        if (au.start == 0) return 0;
        uint256 elapsed = Math.min(block.timestamp - au.start, auctionDuration);
        uint256 discount = uint256(au.maxDiscountBps) * elapsed / auctionDuration;
        return uint256(au.startPrice) * (BPS - discount) / BPS;
    }

    /// Buy collateral from a live auction; the USDC repays the agent's debt.
    function buyAuction(address agent, uint256 id, uint256 maxRaw, uint256 maxCost)
        external
        nonReentrant
        returns (uint256 raw, uint256 cost)
    {
        _accrue();
        _pokeCollateral(agent);
        Auction storage au = auctions[agent][id];
        if (!_auctionLive(au)) revert AuctionNotLive();
        // Re-check the guards at fill time: the market may have closed or a feed frozen since the start.
        _requireLiquidationAllowed(_liqStatus(agent, au.airbag ? airbagTriggerBps : BPS));
        uint256 debt = debtOf(agent);
        if (debt == 0) revert NothingToCover();
        uint256 px = auctionPrice(agent, id);
        raw = Math.min(maxRaw, Math.min(au.lotRaw - au.soldRaw, collateralOf[agent][id]));
        uint256 maxRawForDebt = debt * PRICE_TO_USDC / px;
        if (raw > maxRawForDebt) raw = maxRawForDebt;
        if (raw == 0) revert ZeroAmount();
        cost = Math.mulDiv(raw, px, PRICE_TO_USDC, Math.Rounding.Ceil);
        if (cost > debt) cost = debt;
        if (cost > maxCost) revert Slippage();

        IERC20(asset()).safeTransferFrom(msg.sender, address(this), cost);
        _reduceDebt(agent, cost, debt, false);
        au.soldRaw += uint128(raw);
        collateralOf[agent][id] -= raw;
        _assets[id].totalRaw -= uint128(raw);
        IERC20(_assets[id].token).safeTransfer(msg.sender, raw);
        emit AuctionFill(agent, id, msg.sender, raw, cost);
    }

    // ================================================================ views
    function agentCount() external view returns (uint256) {
        return agents.length;
    }

    function ownerOfAgent(address agent) external view returns (address) {
        return _accounts[agent].owner;
    }

    function routerOf(address agent) external view returns (address) {
        return _accounts[agent].router;
    }

    function mandateOf(address agent) external view returns (Mandate memory) {
        return _mandates[agent];
    }

    function borrowPowerOf(address agent) external view returns (uint256 now_, uint256 open, uint256 liq) {
        return _powers(agent);
    }

    function accountInfo(address agent) external view returns (Account memory) {
        return _accounts[agent];
    }

    function poolView()
        external
        view
        returns (uint256 cash, uint256 debt, uint256 supplyRateBps, uint256 borrowRateBps, uint256 utilizationBps, uint256 agentsCount)
    {
        cash = _cash();
        debt = totalDebt();
        borrowRateBps = ratePerYearBps(cash, debt);
        utilizationBps = debt == 0 ? 0 : debt * BPS / (cash + debt);
        supplyRateBps = borrowRateBps * utilizationBps / BPS;
        agentsCount = agents.length;
    }
}
