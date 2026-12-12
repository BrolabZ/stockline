# Verified facts (checked 2026-12-11 ~17:20 UTC). Do not invent anything beyond this file and docs/base/*.md

## Contest: Base "Stocks Maxxing Season"
- Page: https://www.base.org/stocksmaxxing · Rules: https://www.base.org/stocksmaxxing/rules
- Deadline: **2026-12-12 23:59 UTC**. Submit = Loom demo posted on X tagging @buildonbase + submission form.
- Track: **Agentic Stock Finance** ("Build agents that research, earn or trade around tokenized stocks in novel ways"). Base's own idea list for this track includes **"Stock-backed credit for agents"** and "Agents that earn a stock treasury".
- Judging (reported in press, not in the rulebook): 50% traction (real usage verified onchain), 25% product (utility, creativity, execution), 25% building in public.
- Testnet submissions are allowed and "will not be judged less favorably". Traction manipulation = disqualification.
- Projects enabling trading for US users are ineligible → UI must show a non-US eligibility notice; do not build a stock-trading UI.

## Base chain
- Base mainnet chainId 8453, RPC https://mainnet.base.org. Base Sepolia chainId 84532, RPC https://sepolia.base.org.
- USDC Base mainnet `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` (6 decimals). USDC Base Sepolia **`0x036CbD53842c5426634e7929541eC2318f3dCF7e`** (verified onchain: symbol/name "USDC", version "2", 6 dp). WARNING: the Base x402 docs page shows ...F7c, which has NO code on Base Sepolia; ecosystem-bridges page and chain agree on ...F7e. Check what @x402/evm uses for base-sepolia.

## B20 tokenized stocks (Coinbase-issued, on Base mainnet only)
- B20 tokens are **native precompiles with no bytecode**. Foundry/anvil forks CANNOT execute them → unit tests must use a MockB20; real tokens are only exercised on live Base mainnet.
- ERC-20 compatible, **8 decimals**, **non-rebasing**: `balanceOf`, transfers, allowances never change on corporate actions. Only the ERC-8056 UI multiplier changes.
- Read: `uiMultiplier()` (WAD 1e18, alias `multiplier()`), `newUIMultiplier()`, `effectiveAt()` (a pending update exists only if `effectiveAt() > block.timestamp`), `balanceOfUI(account)`, `totalSupplyUI()`. Event to index: `UIMultiplierUpdated(oldMultiplier,newMultiplier,effectiveAtTimestamp)`; ignore deprecated `MultiplierUpdated`.
- Base guidance for lending: account collateral in **raw `balanceOf` units**, price with the Chainlink total-return NAV feed, **enforce `updatedAt` staleness bounds and never liquidate against a frozen feed (off-hours or corporate-action pauses)**.
- `approve()` is not policy gated; blocked senders/receivers revert on transfer. Transfers can be paused per feature (`paused_features`: 0 TRANSFER, 1 MINT, 2 BURN, 3 SEIZE).
- Protocol contracts (GET /chains): policy registry `0x8453000000000000000000000000000000000002`, token supply manager `0xD1Ca4dAcdf3231011D175351f1f02D15C7c5664C`, token factory `0x4bA3E29E254F25E94E61C4c9d67b37027331534D`.
- **Coinbase Onchain (oracle) Registry** `0x3f3E8cf41cdd3b1D118c16471aB0113DfDDd5CaD`: `getOracleParams(address token) view returns (uint256 multiplier, bool paused)` (selector 0xd4197e82, verified by live call: GOOGLc → (1000377118676784179, false)). `paused=true` during a corporate action → NAV feed frozen.

## Chainlink NAV feeds (Base mainnet)
- Standard AggregatorV3 (`decimals()`=8, `latestRoundData()`, `description()` e.g. "Coinbase TSLA"). Value = **total-return price per raw token** (underlying price × multiplier) → collateral value = raw balance × answer, no extra multiplier math.
- Runs 24/5; during market hours updates on 0.5% deviation or 24h heartbeat; off-hours (nights/weekends/holidays) and corporate-action pauses it holds the last value and `updatedAt` stops advancing. Verified live: TSLA feed answer 34703812499 (=$347.04), updatedAt 500 s old on Fri 17:08 UTC.
- 13 stocks with feeds = the collateral universe: see `docs/collateral-universe.json` (symbol, token, navFeed). E.g. NVDAc token `0xb20000000000000000000078ee7ce2fE4908108C` feed `0x04689a41629776563E6822F76f2e57D148d28513`; GOOGLc `0xb2000000000000000000002D0BA3164cc74f58B7` feed `0x5bF49E0ffA937CE2FfF033c739aD7C634c4D34F2`; TSLAc `0xb2000000000000000000001e800a7f5189430cD0` feed `0xFaf869185383a24F8cb00e27BdA6b63B9905DCb4`.

## Tokenized Stocks API (read-only, no key)
- Base URL `https://api.coinbase.com/v1/tokenized-stocks` (no trailing slash for the list: `?page_size=500&include_zero_supply=false` → `{tokens:[...]}`, 236 tokens).
- `/nav-feeds` → `{nav_feeds:[{contract_address,nav_feed_address}]}`; `/corporate-actions` → `{corporate_actions:[{id,contract_address,symbol,description,status:"CORPORATE_ACTION_STATUS_ANNOUNCED"|"..._APPLIED",announced_at,applied_at}]}` (live: MSFTc cash dividend applied 2026-12-10); `/metadata/{ticker}`; `/images/{symbol}`.
- `nav_price` is reference only, not an execution price.

## x402 (Base docs: docs/base/charge-for-an-api.md, call-a-paid-service.md, settle-usage-based-payments.md)
- npm `@x402/core @x402/evm @x402/fetch @x402/hono @x402/express` all at **2.34.0** (x402 v2). Headers: 402 response carries base64 `PAYMENT-REQUIRED`; client retries with `PAYMENT-SIGNATURE`.
- Buyer: `new x402Client().register("eip155:*", new ExactEvmScheme(account))`, `client.onBeforePaymentCreation(async ({selectedRequirements}) => { ... return {abort:true,reason} to refuse })`, `wrapFetchWithPayment(fetch, client)`. `selectedRequirements.amount` is atomic units string, `.asset`, `.network`, `.payTo`.
- Seller: `paymentMiddleware({"GET /route": {accepts:[{scheme:"exact", price:"$0.01", network, payTo}], description, mimeType}}, resourceServer)`.
- Facilitator: public `https://x402.org/facilitator` = **testnets only**. Mainnet: CDP facilitator (needs CDP API key) or self-facilitation (see x402 repo examples/typescript/servers/self-facilitation). Exact scheme for USDC uses EIP-3009 `transferWithAuthorization` **signed by the payer EOA** (so the payer EOA must hold the USDC at payment time).
- Verify exact import paths against installed package types in node_modules; write findings to docs/NOTES.md.

## Patterns that won past hackathons (from the user's idea pool)
- Tab (Metropolis, Nansen 1st): buy-now-pay-later for agents, settle in USDC, every repayment raises the limit.
- Airbag (Metropolis, Perpl 1st): auto-trim positions before liquidation.
- KAVREN (NEAR 1st): escrow released on acceptance criteria.
