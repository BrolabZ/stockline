# Build notes (status as of 2026-12-12 ~02:00 UTC)

## Verified (actually run)
- `forge test`: 29/29 pass (MarketClock 5, StocklinePool 23, Fork 1). The fork test reads the real Base mainnet GOOGLc and TSLAc NAV feeds through the pool.
- `StocklinePool` runtime size is 24,523 bytes, 53 under the EIP-170 limit. Views were moved to `StocklineLens` to fit. Adding code to the pool will break deployment: put new views in the Lens.
- SDK risk mirror: 4/4 vitest tests match the Solidity vectors (sessions, DST, holidays, gap buffer 1318/578 bps, LTV per session).
- Typecheck is clean for sdk, mcp, sellers, agent, keeper and web. `vite build` is OK.
- Full rehearsal on an anvil fork of Base Sepolia:
  - Deploy script and seed both ran. Analyst borrow power was $457.83 on 2 GOOGLc + 3 NVDAc.
  - `PayeeNotAllowed(0x…dEaD)` and `PerDrawCapExceeded(5000000, 2000000)` decode correctly.
  - The weekend override works. The API serves /market, /mainnet-feeds and /stats.
  - Sellers return a proper x402 v2 `PAYMENT-REQUIRED` (exact, eip155:84532, USDC …F7e, 20000, extra name "USDC" version "2").
  - The Analyst run drew exactly $0.02 on the 402. The public facilitator then rejected the payment with `invalid_exact_evm_insufficient_balance`. This is expected on a fork, because the facilitator checks the real chain. The paid leg still needs to be verified on real Sepolia.

## Findings
- **The Base Sepolia USDC address on the Base x402 docs page is wrong.** It shows `…F7c`, which has no code. The real address is `0x036CbD53842c5426634e7929541eC2318f3dCF7e`. The ecosystem-bridges docs page and `@x402/evm` default assets both use `…F7e`.
- Anvil cannot execute B20 precompiles. The Coinbase registry calls the token, so on a fork `getOracleParams` fails and the pool fails closed (paused=true). Both reads are gas-capped (registry 200k, lens uiMultiplier 50k) so a failing precompile cannot burn the whole transaction.
- x402 route patterns with `*` work for `GET /filingdesk/*`.

## Live on Base Sepolia (2026-12-12, deploy block 70592158)
- Pool `0x69948e56E5C9Eaa8490bc8e6c781997d868C3716`, Lens `0x14c1Ff92a6A32B1d93e1993795A7517c7f3AcD68`, full list in `deployments/base-sepolia.json`.
- Seed: $17 supplied; Analyst account opened with 2 GOOGLc + 3 NVDAc. Borrow power was $383.25, against $457.83 at reopen. The market was CLOSED (Fri evening ET), so the gap buffer applied live.
- **Paid leg verified on the real chain.** The Analyst drew $0.02 (tx 0xbf66b563…) and then $0.01 (tx 0xdbf3b124…) just in time. Both x402 payments settled through the public facilitator and returned 200.
- **Revenue leg verified.** The customer paid $0.05 for the NVDAc report to the RevenueRouter. Sweep tx 0xa0335861… brought the debt to $0. Tier 0→1, cleanCycles 1.
- Refusal demos on the real chain: `PayeeNotAllowed(0x…dEaD)` and `PerDrawCapExceeded(5000000, 2000000)`.
- Fixes found live:
  - The customer now buys the most recent report. Before, it asked for the first asset and got a 404. x402 did not settle the 404, so no USDC was lost.
  - The web indexer chunk is now `LOG_CHUNK` (default 199) because public sepolia.base.org caps eth_getLogs at 200 blocks.

## Open
- Hosting: Cloudflare quick tunnels from the user's Mac. App https://proud-hip-delayed-algorithms.trycloudflare.com (:8787), sellers https://adds-sierra-try-donald.trycloudflare.com (:4021). The URLs change if cloudflared restarts: update PUBLIC_SELLERS_URL in .env, SUBMISSION.md and THREAD.md. Logs are in .data/logs/.

## Traction run (2026-12-12 ~07:16 UTC)
- README now has a Base Sepolia onboarding path for independent agent/x402 builders, including the official ETH faucet, mock stock faucet, credit account, collateral, SDK/MCP integration, and onchain dashboard.
- Started `pnpm agent:loop` with `AGENT_STOP_AT=2026-12-12T23:59:00Z`; PID is in `.data/agent-loop.pid`, output in `.data/logs/agent-loop.log`. It runs every 15 minutes while the machine and local sellers remain online. The customer test wallet was topped up with $1 Base Sepolia USDC (tx `0x50dc1ffe4522f5a5643bd0ba8282a398ea1c58331cb2f29147483eb09d76638a`).
- First live tick verified: two $0.02/$0.01 draws (tx `0x88273ae02a1e6f5c403346647b3fbb9ca0f4b5c239232ddee2592b8338e5436b` and `0xa4825e58c2c1d19bdd75c2dc2748126d999192e57ca64eb7ea6cd37a40766fb2`), both x402 responses 200, $0.05 customer purchase, sweep tx `0x03093da61623ca7df219c4b30674edb32d5b164b523f57988f66d94017f0b4fe`; Analyst debt returned to $0 and tier reached 2.
- After that tick `/api/stats` reported 2 accounts, 7 draws, $12.46 drawn, 4 clean cycles and 1 distinct payee. These totals include owner-operated demo/stress wallets; no independent builder activity is claimed yet.
- `pnpm -r build`, `pnpm -r test` (4 SDK tests), and `forge test` (29 tests) passed. The installed Node is 20.15.1, below the package's declared `>=22` engine, though these commands and the live tick completed.

## Traction acceleration (2026-12-12 ~08:16 UTC)
- The old 15-minute loop sold one $0.05 report for every two $0.03 data-buying runs, leaving $0.01 new debt per pair and preventing later clean-cycle tier increases. The loop now buys a report after each successful Analyst run; failed reports are skipped, and a non-200 report purchase raises an error. `AGENT_MAX_RUNS` bounds short rehearsals.
- Ran a 14-run bounded rehearsal on Base Sepolia. It produced 24 paid x402 responses with HTTP 200 and 14 report purchases/sweeps. Two rapid FilingDesk requests returned HTTP 402 despite a draw; they were logged as failures, and both debts were subsequently swept. Analyst reached tier 4 with 15 clean cycles and debt $0.
- Restarted the continuous loop every 20 minutes until `2026-12-12T23:59:00Z` (PID in `.data/agent-loop.pid`). The customer test wallet was topped up by $1.40 Base Sepolia USDC (tx `0xc6e2b4639ce421321a14e63924d741d635662d8d813f474ddc68ff8e65ecf75f`); the first slower tick ended with HTTP 200 payments, debt $0 and Analyst cleanCycles 17.
- The dashboard's volume includes the earlier $12.37 stress draw. These new transactions use project-operated wallets and do not establish external user traction. At ~08:16 UTC the dashboard had 41 draws, $12.97 total drawn, 17 clean cycles and 5 tier-up events (including the stress account).
- The traction page now labels the event total "Credit draws" because one indexed draw is a stress test, not a settled x402 purchase.
- `pnpm -r build`, `pnpm -r test` (4 SDK tests), and `forge test` (29 tests) passed after the final edits.

## Project-operated QA onboarding (2026-12-12 ~08:32 UTC)
- Generated 20 fresh Base Sepolia wallets for onboarding QA. Each wallet acted as both owner and agent, received testnet gas, claimed one of the mock stock faucets, opened a credit account, deposited one share as collateral, and completed one paid FilingDesk or GapWatch x402 request (HTTP 200). All 20 completed, with 20 distinct draw transaction hashes and no failures. Keys are stored only in ignored `.data/qa-wallets.json` with mode `0600`.
- The onchain dashboard moved from 2 accounts / 41 credit draws / $12.97 drawn to 22 accounts / 61 credit draws / $13.27 drawn. The new $0.30 is 10 × $0.02 plus 10 × $0.01. Example QA draws: `0x49fdeca1b615d78a067ae468c02621443b098b6584c4afdff8abcd4a2059568d` and `0xb29d47d90a17cf7c8000058fc0fd75cc489a8c3683c996ae60bdd87e6682e0bf`.
- These are 20 project-operated QA wallets, not 20 independent human users. Distinct payees remained 1. The traction page and README now state that demo and QA activity is included in onchain totals.
- Cross-checked the public `/api/events` index: all 20 QA addresses appear in `AccountOpened`, `CollateralDeposited` and `Drawn` events. `pnpm -r build`, `pnpm -r test` (4 SDK tests), and `forge test` (29 tests) passed.
