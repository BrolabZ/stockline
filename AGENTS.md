# Stockline: stock-backed credit lines for AI agents (Base, B20 tokenized stocks)

Hackathon entry for Base **Stocks Maxxing Season**, track **Agentic Stock Finance**. Hard deadline **2026-12-12 23:59 UTC**: the build must be demoable many hours before that. Read `docs/RESEARCH.md` first: it holds every verified fact (addresses, ABIs, feed behaviour, x402 packages). `docs/base/*.md` are the official Base docs pages. Do not invent APIs: when unsure, read installed package types in `node_modules` and record what you found in `docs/NOTES.md`.

## Product in one paragraph
An agent's treasury sits in tokenized stocks (NVDAc, GOOGLc, TSLAc, … Coinbase B20 tokens on Base). When the agent must pay for an x402 API, selling stock is the wrong move (taxable, timing risk, and it shrinks the treasury). **Stockline** lets the agent **draw USDC against its stock, just-in-time, for exactly the amount a 402 asks for**, then repays automatically from its own x402 revenue, and every clean repayment cycle raises its credit tier. The risk engine follows Base's own guidance for B20 lending: it is **market-session aware**. Chainlink NAV feeds freeze on nights/weekends/holidays and during corporate actions, so Stockline (1) shrinks borrowing power by a **gap-risk buffer** that grows with the time until the market reopens, and (2) **never liquidates against a frozen feed**: liquidation unlocks only after the first fresh print after reopen. A human owner sets a **mandate** (per-draw cap, daily cap, payee allowlist, expiry) that the contract enforces on every draw.

Tagline: **"Your agent's stocks keep working. Its bills still get paid."**

## Demo story (everything serves this; keep it working end to end)
1. Owner opens a credit account for agent **"Analyst"**, deposits GOOGLc as collateral, sets a mandate ($2/draw, $10/day, payees = FilingDesk + GapWatch).
2. Analyst calls **FilingDesk** (x402, $0.02). It has $0 USDC → the SDK sees the 402, draws exactly the shortfall from Stockline (onchain `Drawn` event with the x402 resource ref), pays, gets the data.
3. Analyst sells its own research report via x402; buyers' USDC lands in its **RevenueRouter**; `sweep()` repays the debt and the remainder goes to the owner. Clean cycle → tier up → LTV bonus.
4. **Weekend mode** (live on mainnet after Fri 21:00 UTC; on Sepolia via the test-only session override): market clock flips to CLOSED, borrowing power shrinks by the gap buffer, draws above it are refused, liquidations are refused ("never liquidate against a frozen feed"), the UI shows the countdown to reopen.
5. **Corporate action**: registry `paused=true` (simulated on Sepolia; real MSFTc dividend data shown from the API) → that asset's borrowing power uses the frozen-feed path and the UI explains why.
6. **Mandate refusal**: a draw to a non-allowlisted payee or above cap reverts with a named error.
7. `/stats` shows traction straight from onchain events: accounts, draws, USDC drawn/repaid, distinct x402 payees, clean cycles.

## Repository layout (pnpm workspace, TypeScript, Node 22; Foundry for contracts)
```
stockline/
  contracts/            # Foundry project (src/, test/, script/), solc 0.8.28, OpenZeppelin v5 via forge install or npm
  packages/sdk          # @stockline/sdk: ABIs, addresses per chain, viem helpers, createCreditFetch (x402 + JIT draw), risk math mirror
  packages/mcp          # stockline-mcp: MCP stdio server exposing the SDK as agent tools
  services/sellers      # Hono: x402 demo sellers FilingDesk + GapWatch (and the Analyst's own report endpoint)
  services/agent        # Analyst agent loop (buys data on credit, writes report, sells it, triggers sweep)
  services/keeper       # sweeps routers, runs airbag + liquidation auctions only when allowed
  apps/web              # Vite + React + wagmi/viem frontend, small Hono API (event index cache, SSE console, API proxy)
  deployments/          # base-sepolia.json, base.json (addresses + block numbers), written by deploy scripts
  docs/                 # RESEARCH.md, NOTES.md (your findings), SUBMISSION.md, VIDEO.md, THREAD.md
```
One `pnpm dev` from the root must run web + API + sellers. `.env.example` lists every variable; never commit `.env`.

## Contracts (contracts/src)
All amounts: USDC 6 decimals; B20 raw units 8 decimals; feed answers 8 decimals; WAD = 1e18; bps = 1e4.

### `StockOracle` (library or contract)
Per asset config `{token, feed, registry, baseLtvBps, liqLtvBps, dailyVolBps, maxAgeOpen, supplyCap}`. `read(asset)` returns `{price, updatedAt, paused, fresh}`: `paused` from `IOnchainRegistry(registry).getOracleParams(token)` (returns `(uint256 multiplier, bool paused)`); `fresh = !paused && answer > 0 && block.timestamp - updatedAt <= maxAgeOpen` (default 26 h because of the 24 h heartbeat). Value of collateral = `raw * price / 1e10` (8+8 → 6 decimals). No multiplier math on value (the feed is total-return per raw token); multiplier is read only for display.

### `MarketClock` (library)
Computes the US equity session from `block.timestamp`, with US DST rules (DST from 2nd Sunday of March 07:00 UTC to 1st Sunday of November 06:00 UTC). States:
- `REGULAR`: Mon–Fri 09:30–16:00 America/New_York.
- `EXTENDED`: Mon 00:00 ET … Fri 20:00 ET outside REGULAR (24/5 feeds may still update), excluding holidays.
- `CLOSED`: Fri 20:00 ET → Sun 20:00 ET, plus owner-set holiday dates (`mapping(uint32 dayIndex => bool)`; seed 2026-12-25 and 2027-01-01).
Exposes `session(ts)`, `nextReopen(ts)` (next REGULAR open) and `lastReopen(ts)` (most recent transition out of CLOSED or most recent REGULAR open, whichever is later). Must be unit-tested across DST boundaries, weekends, holidays.
Testnet-only: `StocklinePool` constructor flag `allowSessionOverride`; when true the owner may `setSessionOverride(state, reopenAt)` for demos. On mainnet the flag is false and the function reverts.

### Risk math (in `StocklinePool`, mirrored exactly in `packages/sdk/src/risk.ts`)
For asset i in the current session:
- `ltv_i = baseLtv_i + tierBonus(tier)`, capped at `liqLtv_i - 500`.
- If session == EXTENDED: `ltv_i -= extendedPenaltyBps` (default 300).
- If session == CLOSED **or** `!fresh_i`: `ltv_i -= gapBuffer_i`, `gapBuffer_i = z * dailyVol_i * sqrt(hoursUntilReopen / 24)` with `z = 2.33` (store 233/100), hours from `MarketClock.nextReopen`. If paused (corporate action) and the reopen time is unknown, use 72 h. Floor at 0.
- `borrowPower = Σ value_i * ltv_i / 1e4`; `liqPower = Σ value_i * liqLtv_i / 1e4` (no buffer).
- Draws require `debt + amount <= borrowPower`.
- **Liquidatable** only if `debt > liqPower` AND session != CLOSED AND every collateral asset of the account is fresh AND `updatedAt_i >= lastReopen` for each asset (first fresh print after reopen). Otherwise `liquidate` reverts `FrozenFeedNoLiquidation()` or `MarketClosedNoLiquidation()`.
Default params (owner-settable): baseLtv 5000 bps, liqLtv 7000 bps, tier bonus [0, 250, 500, 750, 1000] bps; dailyVol bps per asset: NVDAc 320, TSLAc 400, MSTRc 550, SNDKc 500, CRCLc 600, ANTc 450, SPCXc 450, INTCc 300, AMZNc 220, GOOGLc 200, METAc 230, MSFTc 160, AAPLc 160.

### `StocklinePool`
- **Lenders**: `supply(assets)` / `withdraw(shares)`; ERC-20 share token `slUSDC`; kinked rate model (base 2%, slope1 8% to 80% util, slope2 100%); `borrowIndex` accrual per second.
- **Accounts**: `openAccount(agent, mandate)` by the owner (msg.sender = owner); one account per agent EOA. `depositCollateral(asset, raw)`, `withdrawCollateral(asset, raw)` (owner only, must keep `debt <= borrowPower`).
- **Mandate** `{perDrawCap, dailyCap, expiry, allowAnyPayee, payees[] (max 8)}`; `setMandate` by owner; `revokeAgent` by owner (kill switch: every later draw reverts).
- `drawFor402(uint256 amount, address payee, bytes32 ref)`: msg.sender must be the account's agent. Checks mandate (payee allowlisted, caps, expiry, daily window), borrow power, liquidity, global debt cap and per-account debt cap. Sends USDC to the agent EOA (x402 exact/EIP-3009 must be signed by the payer that holds the USDC). Emits `Drawn(agent, amount, payee, ref)`, where `ref = keccak256(resourceUrl, nonce)` computed by the SDK.
- `repay(agent, amount)` (anyone). Clean cycle: when debt returns to 0 within `termSeconds` (default 7 days) of the first draw of the cycle → `cleanCycles++`; tier from cleanCycles thresholds [0,1,3,7,15]. Emit `Repaid`, `CycleClosed`, `TierChanged`.
- **RevenueRouter**: `RouterFactory` deploys a minimal clone per account (OZ Clones); the router address is the agent's x402 `payTo`. `sweep()` (anyone): uses its USDC balance to repay the agent's debt, forwards the rest to the owner. Emit `Swept`.
- **Liquidation / Airbag**: Dutch auction per (account, asset): price starts at NAV and decays linearly to NAV × (1 − maxDiscount) over `auctionDuration` (default 30 min, maxDiscount 8%). `liquidate(agent, asset, maxRaw)` callable when liquidatable (rules above); liquidator pays USDC, gets collateral. **Airbag** (opt-in per account): when `debt > 0.9 * liqPower` and liquidation would be allowed, a keeper may start a soft auction of at most 25% of collateral with maxDiscount 2%. Same frozen-feed and closed-market guards.
- Safety: `Ownable2Step`, `Pausable` (pause draws; repay always works), global debt cap, per-account debt cap (mainnet defaults $25 per account, $300 global), supply cap. ReentrancyGuard. SafeERC20.
- Views for the UI/SDK: `accountView(agent)` returns collateral list with value, price, updatedAt, paused, fresh, ltv used now, gap buffer; debt; borrowPower; liqPower; health; tier; mandate; router; session; nextReopen. `assetsView()` and `poolView()`.

### Mocks (contracts/src/mocks, Sepolia + tests only)
`MockB20` (ERC-20, 8 decimals, `uiMultiplier/newUIMultiplier/effectiveAt/balanceOfUI`, owner can schedule multiplier), `MockNavFeed` (AggregatorV3, owner sets answer/updatedAt), `MockOnchainRegistry` (`getOracleParams`, owner sets paused), `MockUSDC` only for local anvil (Sepolia uses real Sepolia USDC so x402 works).

### Tests and scripts
- Foundry tests: MarketClock (DST, weekend, holiday, nextReopen/lastReopen), risk math (gap buffer values, tier bonus, extended penalty), draw/mandate errors, repay/cycle/tier, router sweep, liquidation guards (closed, stale, paused, before first fresh print), auctions, interest accrual, caps, kill switch. Fork test (`--fork-url https://mainnet.base.org`) for StockOracle reading the real NAV feeds and the registry; B20 tokens themselves cannot run on a fork (precompiles).
- `script/DeploySepolia.s.sol`: mocks for 3 assets (GOOGLc, NVDAc, TSLAc names with prices copied from the live feeds), pool with `allowSessionOverride=true`, router factory, writes `deployments/base-sepolia.json`.
- `script/DeployBase.s.sol`: real tokens/feeds/registry from `docs/collateral-universe.json` (all 13), real USDC, `allowSessionOverride=false`, mainnet caps, writes `deployments/base.json`.

## SDK (`packages/sdk`)
- ABIs generated from Foundry `out/`; addresses loaded from `deployments/*.json`.
- `createCreditFetch({ walletClient, publicClient, pool, policy })`: builds an x402 v2 client (`@x402/fetch`, `@x402/evm` 2.34.0) and registers `onBeforePaymentCreation`: verify network/asset (USDC of the chain), local spend policy, then `shortfall = amount - usdcBalance(agent)`; if > 0 call `drawFor402(shortfall, payTo, ref)` and wait for the receipt before the signature is created. Returns `{ fetch, events }`, where events emit steps (`402`, `quote`, `draw_tx`, `paid`, `response`) for the console.
- `readAccount`, `quoteBorrowPower(asset, raw, at?)`, `marketSession(ts)` (TS mirror of MarketClock + risk math; a unit test checks TS == Solidity on shared vectors), `fetchCollateralUniverse()` (Tokenized Stocks API), `fetchCorporateActions()`.

## MCP (`packages/mcp`)
`@modelcontextprotocol/sdk` stdio server. Tools: `stockline_status` (account view), `stockline_quote` (borrow power now and at the next reopen), `stockline_paid_fetch(url, maxUsd)` (credit-funded x402 call), `stockline_repay(amountUsd)`, `stockline_market_session`, `stockline_collateral_universe`. README shows a Claude Desktop / Codex config snippet.

## Sellers (`services/sellers`, Hono + `@x402/hono`)
- `GET /filingdesk/:ticker` ($0.02): latest corporate actions + token metadata + multiplier for the ticker from the Tokenized Stocks API, summarized as JSON.
- `GET /gapwatch/:ticker` ($0.01): current session, feed age, gap buffer and next-reopen countdown, computed from live feeds.
- `GET /analyst/report/:ticker` ($0.05): the Analyst's report (written by services/agent, cached on disk); `payTo` = the Analyst's RevenueRouter.
Sepolia: facilitator `https://x402.org/facilitator`. Mainnet: self-facilitation (x402 repo example) unless `CDP_API_KEY_ID`/`CDP_API_KEY_SECRET` are set, then CDP facilitator. Routes must be idempotent.

## Agent (`services/agent`)
Analyst loop (`pnpm agent:once`, `pnpm agent:loop` with a 15-min interval): pick a ticker from its collateral, buy FilingDesk + GapWatch via `createCreditFetch`, compose a short report (template text; optional LLM if `ANTHROPIC_API_KEY` set, model `claude-sonnet-5-5`), publish it to the sellers' report cache, log every step as JSONL in `.data/console.jsonl` (the web console streams it). `pnpm agent:buy-report` buys the Analyst's report from a second funded wallet (a real paying customer path), then calls `sweep()`.

## Keeper (`services/keeper`)
Every 60 s: sweep routers with balance > $0.01; check airbag/liquidation eligibility using the same rules and act only when the contract would allow it; log decisions (including "refused: market closed / frozen feed").

## Web (`apps/web`)
Vite + React + TypeScript + wagmi/viem (injected + Coinbase Wallet connectors), Base and Base Sepolia, chain switcher. Hono API at `/api/*` caches event logs (getLogs from the deployment block) and proxies the Tokenized Stocks API (CORS). Pages:
1. `/`: hero with the **Market Clock** (session, countdown to reopen, "feeds frozen since …"), the 13-asset table (price, feed age, paused, LTV right now vs. at reopen, gap buffer), the one-paragraph pitch, a 3-step diagram (402 → draw → repay), the live stats strip.
2. `/account/:agent` (and "My accounts" for the connected owner): collateral, debt, two health bars (now vs. at reopen), tier ladder with the next threshold, mandate editor, kill switch, draws list with x402 refs and Basescan links, router balance + sweep button. Owner actions: open account, deposit/withdraw collateral, set mandate, revoke.
3. `/lend`: supply/withdraw USDC, utilization, APY.
4. `/console`: live SSE stream of the Analyst's steps with tx links; a "Run once" button (server-side, rate-limited, testnet only).
5. `/integrate`: SDK 10-line snippet, MCP config, risk math explained with the real formula and the live numbers.
6. `/stats`: traction from onchain events only (accounts, draws, volume, repaid, distinct payees, clean cycles, by day).
Footer and lend/account pages: "Not available to US persons. Stockline does not offer stock trading. Testnet/mainnet caps apply. Unaudited hackathon software."
Design: editorial-financial, not generic crypto: off-white paper background, ink-black type, one accent (Base blue #0000FF) for live states, amber for CLOSED/frozen; tabular numerals; a serif display face for headings and a mono face for numbers; no gradients, no glassmorphism. Must work at 1440 px and 390 px.

## Definition of done per phase
Each phase ends with: `forge test` green (contracts), `pnpm -r build` green, `pnpm -r test` green, notes appended to `docs/NOTES.md` (what was built, what is verified, open issues). Never mark something verified that you did not run.
