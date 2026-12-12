# Build-in-public posts (X, tag @buildonbase)

Post them as the day goes; each one has its image in docs/thread/ (1920×1080, cut from the demo video).

**1. Kickoff (now)**
Image: [thread/1_kickoff.png](thread/1_kickoff.png)
Building Stockline for #StocksMaxxing: credit lines for AI agents, backed by their tokenized stocks on @base.
An agent shouldn't sell NVDA to pay a 2¢ API call. It should borrow 2¢ against it, just in time, and repay from revenue.
Track: Agentic Stock Finance. @buildonbase

**2. The weekend problem (screenshot: market clock + frozen feeds table)**
Image: [thread/2_weekend.png](thread/2_weekend.png)
The Coinbase NAV feeds on Base run 24/5 and freeze from Fri 20:00 to Sun 20:00 ET.
Stockline computes the US session onchain (DST + holidays) and shrinks borrowing power by
2.33 × daily vol × √(days until the feeds resume). On a Saturday TSLA goes from 50% to ~38% LTV.

**3. Never liquidate against a frozen feed (screenshot: test output)**
Image: [thread/3_no_liquidation.png](thread/3_no_liquidation.png)
Base's own B20 lending guidance, encoded in the contract:
no liquidation while the market is closed, while a feed is stale or paused for a corporate action,
or before the first fresh print after reopen. 29 Foundry tests, one forked from Base mainnet.

**4. x402 just-in-time draw (screenshot: console + tx link)**
Image: [thread/4_x402_draw.png](thread/4_x402_draw.png)
Our Analyst agent holds GOOGL + NVDA and zero USDC.
It hits a paid API → 402 → the SDK draws exactly the shortfall with drawFor402 → pays → gets the data.
Every draw is linked onchain to the API call it paid for.

**5. Revenue repays (tx link to sweep)**
Image: [thread/5_revenue.png](thread/5_revenue.png)
The agent sells its own research for 5¢ over x402. The money lands in its RevenueRouter;
sweep() repays the line first. Clean cycle → higher credit tier → more LTV.

**6. Try it**
Image: [thread/6_try_it.png](thread/6_try_it.png)
Stockline is live on Base Sepolia: https://proud-hip-delayed-algorithms.trycloudflare.com
Free mock stock faucet (priced by the real mainnet feeds),
open a credit account for your agent, wrap fetch with 10 lines or use the MCP server.
If your agent sells anything over x402, I'd love to wire it in as a payee. @buildonbase
