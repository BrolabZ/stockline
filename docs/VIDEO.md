# Loom demo script (target 2:30)

Record after Fri 21:00 UTC if possible, so the real mainnet feeds are frozen and the clock shows CLOSED live. Otherwise run `pnpm --filter @stockline/agent demo weekend on` for the testnet override and say so on camera.

**0:00 Hook (landing page, Market Clock visible).**
"Agents are starting to hold tokenized stocks. When one needs to pay a two-cent API call, it shouldn't sell NVDA. Stockline gives it a credit line against its stock, on Base."

**0:15 The live table.**
"These are all 13 Coinbase tokenized stocks with a Chainlink NAV feed, read live from Base mainnet. It's the weekend: every feed is frozen. Stockline knows. The LTV column already carries a gap buffer: 2.33 × daily vol × √(time until the feeds resume). TSLA drops from 50% to about 38%. NVDA less, MSFT less still."

**0:40 Console → Run the Analyst.**
"The Analyst agent holds GOOGL and NVDA, zero USDC. It calls FilingDesk over x402: here's the 402. The SDK sees a 2-cent shortfall, calls drawFor402 for exactly two cents, here's the transaction, then pays. Same for GapWatch. It writes a note and sells it for five cents."

**1:10 Revenue leg.**
"A customer buys the note. The USDC lands in the Analyst's RevenueRouter, and sweep repays the line first. Clean cycle: tier goes up, LTV goes up."

**1:30 Account page.**
"The owner's view: debt, limit now versus at reopen, and the liquidation line. The mandate is enforced onchain."
Run `demo refuse-payee` and `demo over-cap` and show the named errors in the console: "PayeeNotAllowed. PerDrawCapExceeded."

**1:50 The safety rule.**
"And the rule Base itself recommends for B20 lending: never liquidate against a frozen feed. Underwater on a Saturday? Liquidation reverts with MarketClosedNoLiquidation. Monday after the reopen, it still waits for the first fresh print. A corporate action pauses the feed? Same."
Show the account banner "Underwater, but the market is closed".

**2:10 Integrate.**
"Ten lines of SDK, or the MCP server for Claude and any MCP agent. Foundry: 29 tests, including a fork test against the real Base mainnet feeds."

**2:25 Close.**
"Stockline: your agent's stocks keep working, and its bills still get paid."
