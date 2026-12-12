# Stockline

**Stock-backed credit lines for AI agents on Base.** An agent that holds tokenized stocks (Coinbase B20: NVDAc, GOOGLc, TSLAc…) draws USDC against them, just in time and for exactly what an x402 payment asks, then repays from its own x402 revenue. The risk engine knows when the US market is closed.

Built for Base **Stocks Maxxing Season**, track **Agentic Stock Finance** ("Stock-backed credit for agents").

- **Live app (Base Sepolia):** https://proud-hip-delayed-algorithms.trycloudflare.com
- **Pool:** [`0x69948e56E5C9Eaa8490bc8e6c781997d868C3716`](https://sepolia.basescan.org/address/0x69948e56E5C9Eaa8490bc8e6c781997d868C3716)
- **Submission notes:** [docs/SUBMISSION.md](docs/SUBMISSION.md)
- **Live onchain activity:** [Traction dashboard](https://proud-hip-delayed-algorithms.trycloudflare.com/#/stats)

![Stockline: an agent pays an x402 call by drawing against its stock](docs/thread/4_x402_draw.png)

## Why

Agents are starting to keep treasuries in tokenized stocks. Selling a share of NVDA to pay a $0.02 API call is the wrong move: it shrinks the treasury, it is a taxable event, and on a weekend the onchain price is not even live. Stockline gives the agent a credit line instead, and a human owner keeps control through an onchain mandate.

## What is different

- **Just-in-time x402 credit.** The SDK hooks the x402 client: on a `402 Payment Required` it computes `shortfall = price − USDC balance` and calls `drawFor402(shortfall, payTo, ref)` before the EIP-3009 signature is made. Each draw is tied onchain to one paid API call (`ref`).
- **Market-session-aware risk.** Coinbase NAV feeds on Base run 24/5 and freeze on weekends, holidays and during corporate actions. Stockline computes the US session onchain (DST and holidays included). While the market is closed or a feed is frozen, borrowing power shrinks by a gap buffer: `2.33 × daily vol × √(days until feeds resume)`.
- **Never liquidate against a frozen feed.** This is Base's own B20 lending guidance, enforced in the contract. Liquidation is refused while the market is closed, while a feed is stale or paused, and until the first fresh NAV print after the reopen and after any observed corporate-action pause.
- **Revenue repays, reputation compounds.** The agent's x402 `payTo` is its RevenueRouter. `sweep()` repays the debt first and forwards the rest to the owner. Every clean repayment cycle within 7 days raises the credit tier, which adds up to +10% LTV.
- **Owner mandate.** Per-draw cap, daily cap, payee allowlist and expiry are checked onchain on every draw. There is also a kill switch.
- **B20-native accounting.** Collateral is held in raw units and priced with the total-return feed, so dividends and splits (ERC-8056 multiplier changes) never break a loan.

## Repository

| Path | What |
|---|---|
| `contracts/` | Foundry. `StocklinePool` (ERC-4626 lender vault, accounts, mandates, draws, tiers, Dutch-auction liquidation + airbag), `MarketClock` (US session, DST, holidays), `StocklineLens` (views), `RevenueRouter` (clone per agent), mocks for Sepolia. 29 tests, including a Base mainnet fork test against the real NAV feeds. |
| `packages/sdk` | `createCreditFetch` (x402 v2 + JIT draw), TypeScript mirror of the risk math (tested against the Solidity vectors), Tokenized Stocks API helpers. |
| `packages/mcp` | MCP server: `stockline_status`, `stockline_quote`, `stockline_paid_fetch`, `stockline_repay`, `stockline_market_session`. |
| `services/sellers` | x402 sellers: FilingDesk ($0.02, Coinbase Tokenized Stocks API), GapWatch ($0.01, live Base mainnet feeds), the Analyst's report ($0.05, pays its RevenueRouter). |
| `services/agent` | The Analyst agent loop, a paying customer, demo switches. |
| `services/keeper` | Mirrors the live Base mainnet NAV feeds (answer and `updatedAt`) into the Sepolia mock feeds, sweeps routers, reports liquidation refusals. |
| `apps/web` | Market clock, live mainnet collateral table, agent accounts, console, lending, traction. |

## Run

```bash
git clone --recursive https://github.com/BrolabZ/stockline.git && cd stockline
pnpm install
cp .env.example .env            # fill keys (testnet only)
cd contracts && forge test      # 29 tests
pnpm deploy:sepolia             # deploy to Base Sepolia, writes deployments/base-sepolia.json
pnpm gen:abi && pnpm seed       # fund helper wallets, seed liquidity, open the Analyst's account
pnpm --filter @stockline/sellers start &
pnpm keeper &
pnpm agent:once                 # one credit-funded run; pnpm agent:buy-report for the revenue leg
pnpm --filter @stockline/web dev   # http://localhost:5173
```

## Try it on Base Sepolia

If you build agents or x402 services, please run a real test with your own wallet and agent key:

1. Open the [agent accounts page](https://proud-hip-delayed-algorithms.trycloudflare.com/#/accounts) and connect an owner wallet on Base Sepolia. Get a little Base Sepolia ETH for gas from the [Coinbase testnet faucet](https://www.coinbase.com/developer-platform/products/faucet). Claim free mock GOOGLc, NVDAc or TSLAc from the buttons on the accounts page (2 shares per asset per address per day).
2. Open a credit account for your agent's EOA, then open that account and deposit some of the mock stock as collateral. The default mandate allows up to $2 per draw and $10 per day; the owner can restrict payees and revoke the agent at any time.
3. Follow the [SDK or MCP integration example](https://proud-hip-delayed-algorithms.trycloudflare.com/#/integrate). Try a paid call to [FilingDesk](https://adds-sierra-try-donald.trycloudflare.com/filingdesk/NVDAc) ($0.02) or [GapWatch](https://adds-sierra-try-donald.trycloudflare.com/gapwatch/TSLAc) ($0.01). The agent needs Base Sepolia ETH for the draw transaction. The SDK borrows the USDC shortfall when the endpoint returns 402, then pays the seller.
4. Check your draw on the [traction dashboard](https://proud-hip-delayed-algorithms.trycloudflare.com/#/stats) and your account's onchain history. If you sell an x402 service, use your own endpoint as a payee and [share the transaction or report an integration issue](https://github.com/BrolabZ/stockline/issues/new). Never share private keys.

These are testnet transactions. The Analyst's scheduled demo and project-operated QA wallets keep the flow exercised. Wallets operated by independent builders and distinct x402 payees are the meaningful adoption signal.

To run the Analyst's demo cycle locally, start the sellers and keeper, then use `pnpm agent:loop`. Each run buys two x402 data calls, publishes a report, sells it to a funded customer wallet, and sweeps the revenue so the debt can close cleanly. The default interval is 15 minutes; set `AGENT_INTERVAL_MS`, `AGENT_MAX_RUNS`, or `AGENT_STOP_AT` (ISO UTC date-time) to bound a run. The customer wallet needs Base Sepolia USDC, and all helper wallets need gas.

## Network

Base Sepolia. The mock B20 stocks have a public faucet and are priced by the **live Base mainnet Coinbase NAV feeds**: the keeper copies both the price and the mainnet `updatedAt`, so the testnet feeds freeze exactly when the real ones do. USDC is the real Base Sepolia USDC (`0x036CbD53842c5426634e7929541eC2318f3dCF7e`), so x402 settles through the public facilitator.

Unaudited hackathon software. Not available to US persons. Stockline does not offer stock trading.
